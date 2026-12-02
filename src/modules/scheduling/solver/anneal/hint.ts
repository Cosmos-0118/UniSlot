import type { Section, Student } from '../../types'
import { annealReproToken, annealSearch, defaultMoveBudget, DEFAULT_CHAINS } from './engine'
import { buildAnnealProblem } from './problem'

export type AnnealHintInput = {
  courseSections: Record<string, Section[]>
  students: Record<string, Student>
  facultyConstraints: Record<string, string[]>
  allowSaturdayForMath?: boolean
  saturdayExtraCourseCodes?: string[]
  /** Hard-pinned course→weekday; the hint always honours them. */
  fixedDays?: Record<string, number>
  seed?: number
  chains?: number
  moves?: number
  /** Worker threads (default: logical cores). */
  maxThreads?: number
  signal?: AbortSignal
}

export type AnnealHintResult = {
  hint: Record<string, number>
  red_students: number
  clash_weight: number
  weekday_balance_l1_scaled: number
  parallel_excess: number
  /** True when the hint satisfies every hard rule (range, pins, faculty). */
  feasible: boolean
  /** `seed/chains/moves` — rerun token for the annealing stage. */
  repro: string
  chains: number
  moves: number
  threads: number
  timings: { anneal_seconds: number; anneal_build_seconds: number }
}

/**
 * Fast local-search warm start for CP-SAT: multi-chain annealing over course→weekday.
 * The result is deterministic for a given (seed, chains, moves) regardless of thread count.
 */
export async function buildAnnealedHint(input: AnnealHintInput): Promise<AnnealHintResult> {
  const buildT0 = performance.now()
  const problem = buildAnnealProblem(input)
  const buildSeconds = (performance.now() - buildT0) / 1000
  const seed = input.seed ?? 42
  const chains = input.chains ?? DEFAULT_CHAINS
  const moves = input.moves ?? defaultMoveBudget(problem)
  const result = await annealSearch(problem, {
    seed,
    chains,
    moves,
    maxThreads: input.maxThreads,
    signal: input.signal,
  })
  const hint: Record<string, number> = {}
  problem.codes.forEach((code, i) => {
    hint[code] = result.day[i]!
  })
  const ev = result.evaluation
  return {
    hint,
    red_students: result.score.red,
    clash_weight: result.score.clash,
    weekday_balance_l1_scaled: result.score.balance,
    parallel_excess: result.score.excess,
    feasible: ev.rangeViolations === 0 && ev.pinnedViolations === 0 && ev.facultyViolations === 0,
    repro: annealReproToken(seed, chains, moves),
    chains: result.chains,
    moves,
    threads: result.threads,
    timings: { anneal_seconds: result.seconds, anneal_build_seconds: buildSeconds },
  }
}
