import { cpus } from 'node:os'
import { Worker } from 'node:worker_threads'
import { PipelineCancelledError } from '../../pipeline/cancellation'
import {
  DEFAULT_SCHEDULE,
  compareScores,
  evaluateAssignment,
  runChain,
  type AnnealSchedule,
  type AnnealScore,
  type ChainOutcome,
  type Evaluation,
} from './chain'
import type { ChainWorkerData } from './chainWorker'
import type { AnnealProblem } from './problem'
import { chainSeed } from './rng'

/** Logical chain count: part of the repro token, so it never depends on the machine's core count. */
export const DEFAULT_CHAINS = 8

/** Total moves (chains × budget) under which the search runs in-thread instead of spawning workers. */
const INLINE_BELOW_MOVES = 2_000_000

export type AnnealOptions = {
  /** Master seed. With `chains` and `moves` it fully determines the result. */
  seed: number
  chains?: number
  /** Move budget per chain (default scales with the number of movable courses). */
  moves?: number
  /** Worker threads to use (default: logical cores, capped at the chain count). 1 runs in-thread. */
  maxThreads?: number
  schedule?: AnnealSchedule
  verifyEvery?: number
  signal?: AbortSignal
}

export type AnnealResult = {
  /** Weekday per course index. */
  day: Uint8Array
  score: AnnealScore
  evaluation: Evaluation
  chains: number
  moves: number
  totalMoves: number
  threads: number
  chainScores: AnnealScore[]
  chainMoves: number[]
  chainWorseRedFrozen: number[]
  verifyMismatches: number
  seconds: number
}

/** Move budget per chain: grows with the number of movable courses, bounded so a run stays a few seconds. */
export function defaultMoveBudget(p: AnnealProblem): number {
  return Math.min(6_000_000, Math.max(50_000, p.movable.length * 4_000))
}

/** `seed/chains/moves` — everything needed to rerun the annealing stage exactly. */
export function annealReproToken(seed: number, chains: number, moves: number): string {
  return `${seed >>> 0}/${chains}/${moves}`
}

const tick = (): Promise<void> => new Promise((resolve) => setImmediate(resolve))

async function runInline(
  p: AnnealProblem,
  indices: number[],
  o: { seed: number; moves: number; schedule?: AnnealSchedule; verifyEvery?: number; signal?: AbortSignal },
  outcomes: Array<ChainOutcome | undefined>,
): Promise<void> {
  for (const index of indices) {
    if (o.signal?.aborted) throw new PipelineCancelledError()
    outcomes[index] = runChain(p, {
      seed: chainSeed(o.seed, index),
      moves: o.moves,
      schedule: o.schedule,
      verifyEvery: o.verifyEvery,
    })
    await tick()
  }
}

function runInWorker(
  p: AnnealProblem,
  indices: number[],
  o: { seed: number; moves: number; schedule?: AnnealSchedule; verifyEvery?: number },
  outcomes: Array<ChainOutcome | undefined>,
  register: (w: Worker) => void,
): Promise<void> {
  return new Promise((resolve, reject) => {
    const data: ChainWorkerData = {
      problem: p,
      chains: indices,
      seed: o.seed,
      moves: o.moves,
      schedule: o.schedule,
      verifyEvery: o.verifyEvery,
    }
    const worker = new Worker(new URL('./chainWorker.ts', import.meta.url), { workerData: data })
    register(worker)
    worker.on('message', (m: { index: number; outcome: ChainOutcome }) => {
      outcomes[m.index] = m.outcome
    })
    worker.once('error', reject)
    worker.once('exit', (code) => {
      if (indices.every((i) => outcomes[i])) resolve()
      else reject(new Error(`annealing worker exited early (code ${code})`))
    })
  })
}

/**
 * Multi-chain lexicographic simulated annealing. Chains are independent and seeded from the master
 * seed, so the winner depends only on (seed, chains, moves): the merge picks the lexicographically
 * best score and breaks ties by the lowest chain index.
 */
export async function annealSearch(p: AnnealProblem, options: AnnealOptions): Promise<AnnealResult> {
  const t0 = performance.now()
  const chains = Math.max(1, Math.floor(options.chains ?? DEFAULT_CHAINS))
  const moves = Math.max(1, Math.floor(options.moves ?? defaultMoveBudget(p)))
  const seed = options.seed >>> 0
  const schedule = options.schedule ?? DEFAULT_SCHEDULE
  const cores = Math.max(1, cpus().length)
  const requested = options.maxThreads && options.maxThreads > 0 ? Math.floor(options.maxThreads) : cores
  // Worker start-up costs more than a small search, so tiny budgets (edit flows) stay in-thread.
  const threads = chains * moves < INLINE_BELOW_MOVES ? 1 : Math.max(1, Math.min(requested, chains))
  if (options.signal?.aborted) throw new PipelineCancelledError()

  const outcomes: Array<ChainOutcome | undefined> = new Array<ChainOutcome | undefined>(chains).fill(undefined)
  const common = { seed, moves, schedule, verifyEvery: options.verifyEvery }
  // Nothing to search: every course is pinned or has a single allowed day.
  const trivial = p.movable.length === 0

  if (trivial || threads === 1) {
    await runInline(p, trivial ? [0] : Array.from({ length: chains }, (_, i) => i), { ...common, signal: options.signal }, outcomes)
  } else {
    const live = new Set<Worker>()
    const onAbort = (): void => {
      for (const w of live) void w.terminate()
    }
    options.signal?.addEventListener('abort', onAbort, { once: true })
    try {
      // Static round-robin: chain i runs on worker i % threads.
      const jobs = Array.from({ length: threads }, (_, t) => {
        const indices: number[] = []
        for (let i = t; i < chains; i += threads) indices.push(i)
        return indices
      })
      await Promise.allSettled(
        jobs.map((indices) => runInWorker(p, indices, common, outcomes, (w) => live.add(w))),
      )
      if (options.signal?.aborted) throw new PipelineCancelledError()
      // A worker that cannot start (e.g. no TypeScript loader in the worker) falls back to in-thread chains.
      const missing: number[] = []
      for (let i = 0; i < chains; i++) if (!outcomes[i]) missing.push(i)
      if (missing.length) await runInline(p, missing, { ...common, signal: options.signal }, outcomes)
    } finally {
      options.signal?.removeEventListener('abort', onAbort)
      for (const w of live) void w.terminate()
    }
  }

  const done = outcomes.filter((o): o is ChainOutcome => o !== undefined)
  let best = 0
  for (let i = 1; i < outcomes.length; i++) {
    const cur = outcomes[i]
    const top = outcomes[best]
    if (cur && top && compareScores(cur.score, top.score) < 0) best = i
  }
  const winner = outcomes[best]!
  return {
    day: winner.day,
    score: winner.score,
    evaluation: evaluateAssignment(p, winner.day),
    chains: done.length,
    moves,
    totalMoves: done.reduce((n, o) => n + o.moves, 0),
    threads: trivial ? 1 : threads,
    chainScores: done.map((o) => o.score),
    chainMoves: done.map((o) => o.moves),
    chainWorseRedFrozen: done.map((o) => o.worseRedFrozen),
    verifyMismatches: done.reduce((n, o) => n + o.verifyMismatches, 0),
    seconds: (performance.now() - t0) / 1000,
  }
}
