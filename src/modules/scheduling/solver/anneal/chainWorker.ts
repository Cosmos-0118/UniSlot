/**
 * worker_threads entry: runs the annealing chains assigned to this worker and posts each outcome back.
 * Chain results depend only on (problem, seed, moves), so the thread layout never changes the answer.
 */
import { parentPort, workerData } from 'node:worker_threads'
import { runChain, type AnnealSchedule } from './chain'
import type { AnnealProblem } from './problem'
import { chainSeed } from './rng'

export type ChainWorkerData = {
  problem: AnnealProblem
  chains: number[]
  seed: number
  moves: number
  schedule?: AnnealSchedule
  verifyEvery?: number
}

const data = workerData as ChainWorkerData
for (const index of data.chains) {
  const outcome = runChain(data.problem, {
    seed: chainSeed(data.seed, index),
    moves: data.moves,
    schedule: data.schedule,
    verifyEvery: data.verifyEvery,
  })
  parentPort?.postMessage({ index, outcome })
}
