import { describe, expect, it } from 'vitest'
import { buildConflictGraph } from '../../src/modules/scheduling/preprocess/preprocessing'
import { keepBetterWarmStart } from '../../src/modules/scheduling/solver/cpsatBridge'
import { buildGreedyHint } from '../../src/modules/scheduling/solver/greedyHint'
import { evaluateAssignment, runChain } from '../../src/modules/scheduling/solver/anneal/chain'
import { annealSearch } from '../../src/modules/scheduling/solver/anneal/engine'
import { buildAnnealedHint } from '../../src/modules/scheduling/solver/anneal/hint'
import { buildAnnealProblem } from '../../src/modules/scheduling/solver/anneal/problem'
import { expNeg, ln, Xoshiro128 } from '../../src/modules/scheduling/solver/anneal/rng'
import type { Section, Student } from '../../src/modules/scheduling/types'

type Fixture = {
  courseSections: Record<string, Section[]>
  students: Record<string, Student>
  facultyConstraints: Record<string, string[]>
}

/** Deterministic synthetic roster: `courses` single-section courses, each student takes 3–5 of them. */
function fixture(courses: number, students: number, seed = 1, groups = 0): Fixture {
  const rng = new Xoshiro128(seed)
  const codes = Array.from({ length: courses }, (_, i) => `C${String(i).padStart(3, '0')}`)
  const enrolled = new Map<string, string[]>(codes.map((c) => [c, []]))
  const studentMap: Record<string, Student> = {}
  for (let s = 0; s < students; s++) {
    const id = `S${s}`
    const take = new Set<string>()
    const k = 3 + rng.below(3)
    while (take.size < k) take.add(codes[rng.below(courses)]!)
    for (const c of take) enrolled.get(c)!.push(id)
    studentMap[id] = {
      register_number: id,
      name: id,
      program: 'CS',
      email: null,
      mobile: null,
      enrolled_courses: [...take],
    }
  }
  const courseSections: Record<string, Section[]> = {}
  for (const code of codes) {
    courseSections[code] = [
      {
        section_id: `${code}-1`,
        course_code: code,
        course_title: code,
        section_number: 1,
        faculty: null,
        capacity: 1000,
        enrolled_students: enrolled.get(code)!,
        programs: ['CS'],
      },
    ]
  }
  const facultyConstraints: Record<string, string[]> = {}
  for (let g = 0; g < groups; g++) {
    facultyConstraints[`F${g}`] = [`${codes[g * 3]}-1`, `${codes[g * 3 + 1]}-1`, `${codes[g * 3 + 2]}-1`]
  }
  return { courseSections, students: studentMap, facultyConstraints }
}

describe('annealing stage', () => {
  it('deterministic exp/ln track libm closely', () => {
    for (const x of [0, 0.01, 0.5, 1, 3.7, 12, 39.9]) {
      expect(Math.abs(expNeg(x) - Math.exp(-x))).toBeLessThanOrEqual(Math.exp(-x) * 1e-12 + 1e-300)
    }
    for (const x of [0.2, 1, 1.5, 8, 123.4]) expect(Math.abs(ln(x) - Math.log(x))).toBeLessThan(1e-12)
  })

  it('keeps incremental scores equal to a full recomputation and never accepts worse RED once frozen', () => {
    const f = fixture(40, 300, 3, 4)
    const p = buildAnnealProblem({ ...f })
    const out = runChain(p, { seed: 9, moves: 60_000, verifyEvery: 97 })
    expect(out.verifyChecks).toBeGreaterThan(100)
    expect(out.verifyMismatches).toBe(0)
    expect(out.worseRedFrozen).toBe(0)
  })

  it('respects every hard rule: weekday range, pins and faculty groups', () => {
    const f = fixture(60, 400, 5, 6)
    const fixedDays = { C000: 2, C010: 4, C020: 0 }
    const p = buildAnnealProblem({ ...f, fixedDays, allowSaturdayForMath: false })
    return annealSearch(p, { seed: 7, chains: 4, moves: 80_000, maxThreads: 1 }).then((r) => {
      const ev = evaluateAssignment(p, r.day)
      expect(ev.rangeViolations).toBe(0)
      expect(ev.pinnedViolations).toBe(0)
      expect(ev.facultyViolations).toBe(0)
      expect(r.day[p.codes.indexOf('C000')]).toBe(2)
      expect(Math.max(...r.day)).toBeLessThanOrEqual(4) // Saturday closed
    })
  })

  it('same seed reproduces the same timetable; another seed does not', async () => {
    const f = fixture(50, 350, 11)
    const run = (seed: number, maxThreads = 1) =>
      buildAnnealedHint({ ...f, seed, chains: 4, moves: 50_000, maxThreads })
    const a = await run(21)
    const b = await run(21)
    const c = await run(22)
    expect(b.hint).toEqual(a.hint)
    expect(b.repro).toBe(a.repro)
    expect(c.hint).not.toEqual(a.hint)
    // The result never depends on how many threads execute the chains.
    const many = await run(21, 4)
    expect(many.hint).toEqual(a.hint)
  })

  it('reports scores identical to a from-scratch evaluation of the returned hint', async () => {
    const f = fixture(12, 60, 2)
    const r = await buildAnnealedHint({ ...f, seed: 1, chains: 4, moves: 200_000, maxThreads: 1 })
    const ev = evaluateAssignment(
      buildAnnealProblem({ ...f }),
      Object.keys(f.courseSections).sort().map((c) => r.hint[c]!),
    )
    expect(r.red_students).toBe(ev.score.red)
    expect(r.clash_weight).toBe(ev.score.clash)
    expect(r.feasible).toBe(true)
  })

  it('RED is never worse than the DSATUR greedy hint', async () => {
    for (const [courses, students, seed] of [
      [30, 250, 1],
      [60, 500, 2],
      [90, 900, 3],
    ] as const) {
      const f = fixture(courses, students, seed, 3)
      const graph = buildConflictGraph(f.students, f.courseSections)
      const greedy = buildGreedyHint({ ...f, conflictGraph: graph, seed: 42 })
      const annealed = await buildAnnealedHint({ ...f, seed: 42, chains: 6, moves: 300_000, maxThreads: 1 })
      expect(annealed.feasible).toBe(true)
      expect(annealed.red_students).toBeLessThanOrEqual(greedy.red_students)
      if (annealed.red_students === greedy.red_students) {
        expect(annealed.clash_weight).toBeLessThanOrEqual(greedy.clash_weight)
      }
    }
  }, 30_000)

  it('keeps the warm start when the solver returns something worse, and never overrides a better answer', async () => {
    const f = fixture(30, 200, 6)
    const hint = (await buildAnnealedHint({ ...f, seed: 3, chains: 2, moves: 80_000, maxThreads: 1 })).hint
    const problem = buildAnnealProblem({ ...f })
    const score = evaluateAssignment(problem, problem.codes.map((c) => hint[c]!)).score
    const base = {
      status: 'FEASIBLE',
      proven_optimal: true,
      proven_levels: ['red_students'],
      slot_by_course: Object.fromEntries(problem.codes.map((c) => [c, 0])),
      clash_weight: score.clash + 50,
      red_students: score.red + 5,
      solver_time_seconds: 0,
      num_workers: 1,
    }
    const worse = keepBetterWarmStart(base, hint, { ...f })
    expect(worse.slot_by_course).toEqual(hint)
    expect(worse.red_students).toBe(score.red)
    expect(worse.proven_optimal).toBe(false)

    const better = { ...base, red_students: Math.max(0, score.red - 1) }
    expect(keepBetterWarmStart(better, hint, { ...f })).toBe(better)
    // An equal score is a tie: the solver's answer (and its proof) stands.
    const tie = { ...base, red_students: score.red, clash_weight: score.clash }
    expect(keepBetterWarmStart(tie, hint, { ...f })).toBe(tie)
  })

  it('a fully pinned problem returns the pins without searching', async () => {
    const f = fixture(10, 40, 4)
    const fixedDays = Object.fromEntries(Object.keys(f.courseSections).map((c, i) => [c, i % 5]))
    const r = await buildAnnealedHint({ ...f, fixedDays, seed: 1, maxThreads: 1 })
    expect(r.hint).toEqual(fixedDays)
    expect(r.feasible).toBe(true)
  })
})
