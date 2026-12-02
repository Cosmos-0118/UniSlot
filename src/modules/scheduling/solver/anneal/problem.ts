import type { Section, Student } from '../../types'
import {
  PREFERRED_PARALLEL_SECTIONS,
  activeWeekdayCount,
  maxSlotIndexForCourse,
  normalizeSaturdayExtraCodes,
} from '../timeModel'

/**
 * Integer-indexed course→weekday colouring problem in compressed-sparse-row form, so the hot
 * annealing loop never touches strings, maps or allocations. Plain typed arrays only: the object
 * can be structured-cloned to a worker thread unchanged.
 *
 * Only students with two or more distinct courses are stored (a single-course student can never
 * clash); identical course sets are kept as separate rows because RED counts students.
 */
export type AnnealProblem = {
  /** Course codes in index order (sorted, same order as the CP-SAT instance). */
  codes: string[]
  weekdays: number
  preferredParallel: number
  totalSections: number
  sections: Int32Array
  /** Number of usable weekdays per course (5 for non-Saturday courses, 6 otherwise). */
  allowed: Int32Array
  /** Pinned weekday, or -1. */
  fixed: Int32Array
  adjStart: Int32Array
  adjNeighbor: Int32Array
  adjWeight: Int32Array
  courseStudentStart: Int32Array
  courseStudentList: Int32Array
  courseGroupStart: Int32Array
  courseGroupList: Int32Array
  studentCount: number
  groupCount: number
  /** Courses the search may move (not pinned, more than one allowed day). */
  movable: Int32Array
}

export type AnnealProblemInput = {
  courseSections: Record<string, Section[]>
  students: Record<string, Student>
  facultyConstraints: Record<string, string[]>
  allowSaturdayForMath?: boolean
  saturdayExtraCourseCodes?: string[]
  /** Hard-pinned course→weekday (rectify / late / fix flows). */
  fixedDays?: Record<string, number>
}

function prefixSum(counts: Int32Array, n: number): Int32Array {
  const start = new Int32Array(n + 1)
  let running = 0
  for (let i = 0; i < n; i++) {
    start[i] = running
    running += counts[i]!
  }
  start[n] = running
  return start
}

export function buildAnnealProblem(input: AnnealProblemInput): AnnealProblem {
  const allowSaturdayForMath = input.allowSaturdayForMath !== false
  const extras = normalizeSaturdayExtraCodes(input.saturdayExtraCourseCodes)
  const codes = Object.keys(input.courseSections).sort((a, b) => a.localeCompare(b))
  const n = codes.length
  const index = new Map<string, number>()
  codes.forEach((code, i) => index.set(code, i))
  const weekdays = activeWeekdayCount(allowSaturdayForMath, extras)

  const sections = new Int32Array(n)
  const allowed = new Int32Array(n)
  const fixed = new Int32Array(n).fill(-1)
  const sectionToCourse = new Map<string, number>()
  let totalSections = 0
  for (let c = 0; c < n; c++) {
    const code = codes[c]!
    const secs = input.courseSections[code]!
    sections[c] = Math.max(1, secs.length)
    totalSections += sections[c]!
    for (const s of secs) sectionToCourse.set(s.section_id, c)
    const maxSlot = Math.min(weekdays - 1, maxSlotIndexForCourse(code, allowSaturdayForMath, extras))
    allowed[c] = maxSlot + 1
    const pin = input.fixedDays?.[code]
    if (pin !== undefined && Number.isInteger(pin) && pin >= 0 && pin < weekdays) {
      fixed[c] = pin
      if (pin >= allowed[c]!) allowed[c] = pin + 1
    }
  }

  // Students with ≥2 distinct enrolled courses (same filter as the CP-SAT instance).
  const studentOffsets: number[] = [0]
  const studentCourses: number[] = []
  const pairWeights = new Map<number, number>()
  for (const st of Object.values(input.students)) {
    const set = new Set<number>()
    for (const code of st.enrolled_courses ?? []) {
      const ci = index.get(code)
      if (ci !== undefined) set.add(ci)
    }
    if (set.size < 2) continue
    const list = [...set].sort((a, b) => a - b)
    for (const ci of list) studentCourses.push(ci)
    studentOffsets.push(studentCourses.length)
    for (let i = 0; i < list.length; i++) {
      for (let j = i + 1; j < list.length; j++) {
        const key = list[i]! * n + list[j]!
        pairWeights.set(key, (pairWeights.get(key) ?? 0) + 1)
      }
    }
  }
  const studentCount = studentOffsets.length - 1

  // Weighted clash edges → adjacency (CSR).
  const degree = new Int32Array(n)
  for (const key of pairWeights.keys()) {
    degree[Math.floor(key / n)]!++
    degree[key % n]!++
  }
  const adjStart = prefixSum(degree, n)
  const adjNeighbor = new Int32Array(adjStart[n]!)
  const adjWeight = new Int32Array(adjStart[n]!)
  const fill = Int32Array.from(adjStart)
  // Sorted keys keep adjacency order independent of Map insertion order.
  for (const key of [...pairWeights.keys()].sort((x, y) => x - y)) {
    const a = Math.floor(key / n)
    const b = key % n
    const w = pairWeights.get(key)!
    adjNeighbor[fill[a]!] = b
    adjWeight[fill[a]!++] = w
    adjNeighbor[fill[b]!] = a
    adjWeight[fill[b]!++] = w
  }

  // course → students
  const perCourse = new Int32Array(n)
  for (const c of studentCourses) perCourse[c]!++
  const courseStudentStart = prefixSum(perCourse, n)
  const courseStudentList = new Int32Array(courseStudentStart[n]!)
  const sf = Int32Array.from(courseStudentStart)
  for (let s = 0; s < studentCount; s++) {
    for (let i = studentOffsets[s]!; i < studentOffsets[s + 1]!; i++) {
      courseStudentList[sf[studentCourses[i]!]!++] = s
    }
  }

  // Faculty groups: courses taught by one person need distinct weekdays.
  const groups: number[][] = []
  for (const sectionIds of Object.values(input.facultyConstraints)) {
    const set = new Set<number>()
    for (const sid of sectionIds) {
      const ci = sectionToCourse.get(sid)
      if (ci !== undefined) set.add(ci)
    }
    if (set.size >= 2) groups.push([...set].sort((a, b) => a - b))
  }
  const perCourseGroups = new Int32Array(n)
  for (const g of groups) for (const c of g) perCourseGroups[c]!++
  const courseGroupStart = prefixSum(perCourseGroups, n)
  const courseGroupList = new Int32Array(courseGroupStart[n]!)
  const gf = Int32Array.from(courseGroupStart)
  groups.forEach((g, gi) => {
    for (const c of g) courseGroupList[gf[c]!++] = gi
  })

  const movable: number[] = []
  for (let c = 0; c < n; c++) if (fixed[c]! < 0 && allowed[c]! > 1) movable.push(c)

  return {
    codes,
    weekdays,
    preferredParallel: PREFERRED_PARALLEL_SECTIONS,
    totalSections,
    sections,
    allowed,
    fixed,
    adjStart,
    adjNeighbor,
    adjWeight,
    courseStudentStart,
    courseStudentList,
    courseGroupStart,
    courseGroupList,
    studentCount,
    groupCount: groups.length,
    movable: Int32Array.from(movable),
  }
}
