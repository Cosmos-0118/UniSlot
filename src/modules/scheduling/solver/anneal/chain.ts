import type { AnnealProblem } from './problem'
import { Xoshiro128, expNeg, geometric } from './rng'

/** Lexicographic objective, lower is better at every level: RED, clash weight, balance, parallel excess. */
export type AnnealScore = { red: number; clash: number; balance: number; excess: number }

export function compareScores(a: AnnealScore, b: AnnealScore): number {
  return a.red - b.red || a.clash - b.clash || a.balance - b.balance || a.excess - b.excess
}

/** Temperatures and stage boundaries of the three-stage lexicographic schedule. */
export type AnnealSchedule = {
  /** Fraction of the budget spent in stage A (RED first). */
  stageA: number
  /** Fraction at which stage C (balance / parallel excess, RED and clash frozen) starts. */
  stageB: number
  redStart: number
  redEnd: number
  clashStart: number
  clashEnd: number
  clashStageBStart: number
  clashStageBEnd: number
  balanceStart: number
  balanceEnd: number
  excessStart: number
  excessEnd: number
}

export const DEFAULT_SCHEDULE: AnnealSchedule = {
  stageA: 0.75,
  stageB: 0.9,
  redStart: 0.5,
  redEnd: 0.06,
  clashStart: 8,
  clashEnd: 0.4,
  clashStageBStart: 1.5,
  clashStageBEnd: 0.2,
  balanceStart: 6,
  balanceEnd: 0.5,
  excessStart: 1,
  excessEnd: 0.2,
}

export type Evaluation = {
  score: AnnealScore
  loads: number[]
  rangeViolations: number
  pinnedViolations: number
  facultyViolations: number
}

/** Ground-truth evaluation of a complete assignment, recomputed from scratch (no incremental state). */
export function evaluateAssignment(p: AnnealProblem, day: ArrayLike<number>): Evaluation {
  const n = p.codes.length
  const wd = p.weekdays
  const loads = new Array<number>(wd).fill(0)
  let range = 0
  let pinned = 0
  for (let c = 0; c < n; c++) {
    const d = day[c]!
    if (d >= p.allowed[c]!) {
      range++
      continue
    }
    loads[d]! += p.sections[c]!
    if (p.fixed[c]! >= 0 && d !== p.fixed[c]) pinned++
  }

  const perDay = new Uint8Array(wd * Math.max(1, p.studentCount))
  const isRed = new Uint8Array(Math.max(1, p.studentCount))
  for (let c = 0; c < n; c++) {
    const d = day[c]!
    if (d >= wd) continue
    for (let i = p.courseStudentStart[c]!; i < p.courseStudentStart[c + 1]!; i++) {
      const s = p.courseStudentList[i]!
      if (++perDay[s * wd + d]! >= 2) isRed[s] = 1
    }
  }
  let red = 0
  for (let s = 0; s < p.studentCount; s++) red += isRed[s]!

  let clash = 0
  for (let a = 0; a < n; a++) {
    for (let i = p.adjStart[a]!; i < p.adjStart[a + 1]!; i++) {
      const b = p.adjNeighbor[i]!
      if (b > a && day[a] === day[b]) clash += p.adjWeight[i]!
    }
  }

  let balance = 0
  let excess = 0
  for (let d = 0; d < wd; d++) {
    balance += Math.abs(wd * loads[d]! - p.totalSections)
    excess += Math.max(0, loads[d]! - p.preferredParallel)
  }

  let faculty = 0
  if (p.groupCount > 0) {
    const seen = new Uint8Array(p.groupCount * wd)
    for (let c = 0; c < n; c++) {
      const d = day[c]!
      if (d >= wd) continue
      for (let i = p.courseGroupStart[c]!; i < p.courseGroupStart[c + 1]!; i++) {
        if (++seen[p.courseGroupList[i]! * wd + d]! > 1) faculty++
      }
    }
  }

  return {
    score: { red, clash, balance, excess },
    loads,
    rangeViolations: range,
    pinnedViolations: pinned,
    facultyViolations: faculty,
  }
}

export type ChainOutcome = {
  day: Uint8Array
  score: AnnealScore
  moves: number
  accepted: number
  /** RED-worsening moves accepted after stage A (must stay 0). */
  worseRedFrozen: number
  verifyChecks: number
  verifyMismatches: number
}

export type ChainOptions = {
  seed: number
  moves: number
  schedule?: AnnealSchedule
  /** Every N moves compare the incremental state with a full recomputation (0 = off; tests and audits). */
  verifyEvery?: number
  /** Polled every 4096 moves; return true to stop early. */
  shouldStop?: () => boolean
}

function metropolis(x: number, u: number): boolean {
  if (x >= 40) return false
  return u < expNeg(x) * 4294967296
}

/**
 * One simulated-annealing chain over the course→weekday colouring.
 *
 * Stage A anneals RED students (clash weight only breaks RED ties). Stage B restores the best state,
 * freezes RED and anneals clash weight. Stage C freezes both and anneals weekday balance then parallel
 * excess. A move is O(students in the moved course + its clash neighbours), never O(all students).
 * The result depends only on (problem, seed, moves) — never on wall-clock time or thread layout.
 */
export function runChain(p: AnnealProblem, opts: ChainOptions): ChainOutcome {
  const sc = opts.schedule ?? DEFAULT_SCHEDULE
  const n = p.codes.length
  const wd = p.weekdays
  const ns = p.studentCount
  const ng = p.groupCount
  const total = p.totalSections
  const preferred = p.preferredParallel
  const { adjStart, adjNeighbor, adjWeight, allowed, fixed, sections, movable } = p
  const csStart = p.courseStudentStart
  const csList = p.courseStudentList
  const cgStart = p.courseGroupStart
  const cgList = p.courseGroupList
  const nm = movable.length
  const budget = Math.max(0, Math.floor(opts.moves))
  const verifyEvery = opts.verifyEvery ?? 0

  const rng = new Xoshiro128(opts.seed)
  const day = new Uint8Array(n)
  const cnt = new Uint8Array(Math.max(1, ns * wd))
  const multi = new Uint8Array(Math.max(1, ns))
  const gcnt = new Uint8Array(Math.max(1, ng * wd))
  const loads = new Int32Array(wd)
  const bestDay = new Uint8Array(n)

  // Constructive, faculty-aware random start. Pinned courses are placed first so free ones avoid them.
  const order: number[] = []
  for (let c = 0; c < n; c++) if (fixed[c]! >= 0) order.push(c)
  const free: number[] = []
  for (let c = 0; c < n; c++) if (fixed[c]! < 0) free.push(c)
  for (let i = free.length - 1; i > 0; i--) {
    const j = rng.below(i + 1)
    const t = free[i]!
    free[i] = free[j]!
    free[j] = t
  }
  for (const c of free) order.push(c)
  for (const c of order) {
    let d = fixed[c]!
    if (d < 0) {
      for (let tries = 0; tries < 20 && d < 0; tries++) {
        const cand = rng.below(allowed[c]!)
        let ok = true
        for (let i = cgStart[c]!; i < cgStart[c + 1]!; i++) {
          if (gcnt[cgList[i]! * wd + cand] !== 0) {
            ok = false
            break
          }
        }
        if (ok) d = cand
      }
      if (d < 0) d = rng.below(allowed[c]!)
    }
    day[c] = d
    for (let i = cgStart[c]!; i < cgStart[c + 1]!; i++) gcnt[cgList[i]! * wd + d]!++
  }

  const state = { red: 0, clash: 0, bal: 0, exc: 0 }
  const rebuild = (): void => {
    cnt.fill(0)
    multi.fill(0)
    gcnt.fill(0)
    loads.fill(0)
    for (let c = 0; c < n; c++) {
      const d = day[c]!
      loads[d]! += sections[c]!
      for (let i = cgStart[c]!; i < cgStart[c + 1]!; i++) gcnt[cgList[i]! * wd + d]!++
      for (let i = csStart[c]!; i < csStart[c + 1]!; i++) cnt[csList[i]! * wd + d]!++
    }
    let red = 0
    for (let s = 0; s < ns; s++) {
      let m = 0
      for (let d = 0; d < wd; d++) if (cnt[s * wd + d]! >= 2) m++
      multi[s] = m
      if (m > 0) red++
    }
    let clash = 0
    for (let a = 0; a < n; a++) {
      for (let i = adjStart[a]!; i < adjStart[a + 1]!; i++) {
        const b = adjNeighbor[i]!
        if (b > a && day[a] === day[b]) clash += adjWeight[i]!
      }
    }
    let bal = 0
    let exc = 0
    for (let d = 0; d < wd; d++) {
      bal += Math.abs(wd * loads[d]! - total)
      exc += Math.max(0, loads[d]! - preferred)
    }
    state.red = red
    state.clash = clash
    state.bal = bal
    state.exc = exc
  }

  rebuild()
  bestDay.set(day)
  let bestRed = state.red
  let bestClash = state.clash
  let bestBal = state.bal
  let bestExc = state.exc

  const finish = (moves: number, accepted: number, worseFrozen: number, checks: number, mismatches: number): ChainOutcome => ({
    day: Uint8Array.from(bestDay),
    score: evaluateAssignment(p, bestDay).score,
    moves,
    accepted,
    worseRedFrozen: worseFrozen,
    verifyChecks: checks,
    verifyMismatches: mismatches,
  })

  if (nm === 0 || budget === 0) return finish(0, 0, 0, 0, 0)

  let red = state.red
  let clash = state.clash
  let bal = state.bal
  let exc = state.exc
  let moves = 0
  let accepted = 0
  let worseFrozen = 0
  let checks = 0
  let mismatches = 0
  let sinceCheck = 0
  let stage = 0
  let tRed = sc.redStart
  let tClash = sc.clashStart
  let tBal = sc.balanceStart
  let tExc = sc.excessStart

  for (;;) {
    if ((moves & 4095) === 0) {
      if (opts.shouldStop?.()) break
      if (moves >= budget) break
      const f = moves / budget
      const nextStage = f < sc.stageA ? 0 : f < sc.stageB ? 1 : 2
      if (nextStage !== stage) {
        // Move on from the best state found so far, with the previous level frozen.
        stage = nextStage
        day.set(bestDay)
        rebuild()
        red = state.red
        clash = state.clash
        bal = state.bal
        exc = state.exc
        if (stage === 2) {
          bestBal = bal
          bestExc = exc
        }
      }
      if (stage === 0) {
        const g = f / sc.stageA
        tRed = geometric(sc.redStart, sc.redEnd, g)
        tClash = geometric(sc.clashStart, sc.clashEnd, g)
      } else if (stage === 1) {
        tClash = geometric(sc.clashStageBStart, sc.clashStageBEnd, (f - sc.stageA) / (sc.stageB - sc.stageA))
      } else {
        const g = (f - sc.stageB) / (1 - sc.stageB)
        tBal = geometric(sc.balanceStart, sc.balanceEnd, g)
        tExc = geometric(sc.excessStart, sc.excessEnd, g)
      }
    }

    moves++
    const r1 = rng.next32()
    const r2 = rng.next32()
    const r3 = rng.next32()
    const c0 = movable[Math.floor((r1 * nm) / 4294967296)]!
    const old = day[c0]!
    let nw = Math.floor((r2 * (allowed[c0]! - 1)) / 4294967296)
    if (nw >= old) nw++

    if (verifyEvery > 0 && ++sinceCheck === verifyEvery) {
      sinceCheck = 0
      const ev = evaluateAssignment(p, day).score
      checks++
      if (ev.red !== red || ev.clash !== clash || (stage === 2 && (ev.balance !== bal || ev.excess !== exc))) mismatches++
    }

    // Hard rule: faculty groups need distinct weekdays.
    let blocked = false
    for (let i = cgStart[c0]!, e = cgStart[c0 + 1]!; i < e; i++) {
      if (gcnt[cgList[i]! * wd + nw] !== 0) {
        blocked = true
        break
      }
    }
    if (blocked) continue

    let dclash = 0
    for (let i = adjStart[c0]!, e = adjStart[c0 + 1]!; i < e; i++) {
      const d = day[adjNeighbor[i]!]!
      if (d === nw) dclash += adjWeight[i]!
      else if (d === old) dclash -= adjWeight[i]!
    }

    let dred = 0
    for (let i = csStart[c0]!, e = csStart[c0 + 1]!; i < e; i++) {
      const s = csList[i]!
      const b = s * wd
      const co = cnt[b + old]!
      const cn = cnt[b + nw]!
      const m = multi[s]!
      const m2 = m + (co === 2 ? -1 : 0) + (cn === 1 ? 1 : 0)
      dred += (m2 > 0 ? 1 : 0) - (m > 0 ? 1 : 0)
    }

    let dbal = 0
    let dexc = 0
    let ok: boolean
    if (stage === 0) {
      if (dred < 0) ok = true
      else if (dred > 0) ok = metropolis(dred / tRed, r3)
      else if (dclash <= 0) ok = true
      else ok = metropolis(dclash / tClash, r3)
    } else if (stage === 1) {
      if (dred > 0) ok = false
      else if (dred < 0 || dclash <= 0) ok = true
      else ok = metropolis(dclash / tClash, r3)
    } else if (dred > 0) ok = false
    else if (dred < 0) ok = true
    else if (dclash > 0) ok = false
    else if (dclash < 0) ok = true
    else {
      const sc0 = sections[c0]!
      const lo = loads[old]! - sc0
      const ln = loads[nw]! + sc0
      dbal =
        Math.abs(wd * lo - total) + Math.abs(wd * ln - total) - Math.abs(wd * loads[old]! - total) - Math.abs(wd * loads[nw]! - total)
      dexc =
        Math.max(0, lo - preferred) + Math.max(0, ln - preferred) - Math.max(0, loads[old]! - preferred) - Math.max(0, loads[nw]! - preferred)
      if (dbal < 0) ok = true
      else if (dbal > 0) ok = metropolis(dbal / tBal, r3)
      else if (dexc <= 0) ok = true
      else ok = metropolis(dexc / tExc, r3)
    }
    if (!ok) continue

    accepted++
    if (dred > 0 && stage !== 0) worseFrozen++

    for (let i = csStart[c0]!, e = csStart[c0 + 1]!; i < e; i++) {
      const s = csList[i]!
      const b = s * wd
      const co = cnt[b + old]!
      const cn = cnt[b + nw]!
      cnt[b + old] = co - 1
      cnt[b + nw] = cn + 1
      if (co === 2) multi[s]!--
      if (cn === 1) multi[s]!++
    }
    for (let i = cgStart[c0]!, e = cgStart[c0 + 1]!; i < e; i++) {
      const b = cgList[i]! * wd
      gcnt[b + old]!--
      gcnt[b + nw]!++
    }
    const sc0 = sections[c0]!
    if (stage === 2) {
      // dbal/dexc were computed above only when RED and clash were unchanged; recompute for the strictly-better case.
      if (dred !== 0 || dclash !== 0) {
        const lo = loads[old]! - sc0
        const ln = loads[nw]! + sc0
        dbal =
          Math.abs(wd * lo - total) + Math.abs(wd * ln - total) - Math.abs(wd * loads[old]! - total) - Math.abs(wd * loads[nw]! - total)
        dexc =
          Math.max(0, lo - preferred) + Math.max(0, ln - preferred) - Math.max(0, loads[old]! - preferred) - Math.max(0, loads[nw]! - preferred)
      }
      bal += dbal
      exc += dexc
    }
    loads[old]! -= sc0
    loads[nw]! += sc0
    day[c0] = nw
    red += dred
    clash += dclash

    const primary = red < bestRed || (red === bestRed && clash < bestClash)
    if (primary || (stage === 2 && red === bestRed && clash === bestClash && (bal < bestBal || (bal === bestBal && exc < bestExc)))) {
      bestRed = red
      bestClash = clash
      bestBal = bal
      bestExc = exc
      bestDay.set(day)
    }
  }

  return finish(moves, accepted, worseFrozen, checks, mismatches)
}
