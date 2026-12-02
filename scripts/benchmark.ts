/**
 * Backend benchmark: per-phase timings plus RED / clash for the solver stages that run before CP-SAT.
 *
 *   npm run benchmark -- --xlsx "path/to/enrollment.xlsx"      real workbook
 *   npm run benchmark -- --synthetic 150x4000,300x9000         generated rosters (courses x students)
 *   npm run benchmark -- ... --cpsat 60                        also run the full CP-SAT pipeline (needs `npm run setup:cpsat`)
 *   npm run benchmark -- ... --out results.json                write the numbers as JSON
 *
 * Phases: read, parse, preprocess, instance build, greedy hint (old baseline), anneal (new warm start),
 * structural bounds, export (sequential vs parallel) and, with --cpsat, the whole pipeline.
 */
import { readFile, writeFile } from 'node:fs/promises'
import { cpus } from 'node:os'
import ExcelJS from 'exceljs'
import { Command } from 'commander'
import { readFirstSheetAsAoA } from '../src/modules/scheduling/io/excelIo'
import { loadAndValidate, parseExcelRows } from '../src/modules/scheduling/parse/parser'
import {
  applyDistinctFacultyPerSection,
  assignStudentsToSections,
  buildConflictGraph,
  computeSectionSplits,
  extractFacultyConstraints,
} from '../src/modules/scheduling/preprocess/preprocessing'
import { buildCpsatInstance, sectionSlotsFromCourseSlots } from '../src/modules/scheduling/solver/cpsatInstance'
import { buildGreedyHint } from '../src/modules/scheduling/solver/greedyHint'
import { buildAnnealedHint } from '../src/modules/scheduling/solver/anneal/hint'
import { computeSchedulingLowerBounds } from '../src/modules/scheduling/solver/lowerBounds'
import { buildSchedule, computeClashReport } from '../src/modules/scheduling/solver/scheduler'
import {
  buildClashXlsxBuffer,
  buildCourseEmailsXlsxBuffer,
  buildScheduleXlsxBuffer,
} from '../src/modules/scheduling/pipeline/exports'
import { runPipeline } from '../src/modules/scheduling/pipeline/run'

type PhaseRow = Record<string, number | string | null>

const sec = (t0: number): number => Math.round(((performance.now() - t0) / 1000) * 1000) / 1000

/** Deterministic xorshift so synthetic rosters are identical between runs. */
function rng(seed: number): () => number {
  let s = seed >>> 0 || 1
  return () => {
    s ^= s << 13
    s >>>= 0
    s ^= s >>> 17
    s ^= s << 5
    s >>>= 0
    return s / 4294967296
  }
}

async function syntheticWorkbook(courses: number, students: number): Promise<ArrayBuffer> {
  const rand = rng(courses * 1000 + students)
  const wb = new ExcelJS.Workbook()
  const ws = wb.addWorksheet('Enrollment')
  ws.addRow(['Program', 'Register Number', 'Student Name', 'Mobile Number', 'Email ID', 'Course Code', 'Course Title', 'Faculty'])
  const faculty = Math.max(4, Math.floor(courses / 2))
  for (let s = 0; s < students; s++) {
    const picked = new Set<number>()
    const k = 3 + Math.floor(rand() * 4)
    while (picked.size < k) picked.add(Math.floor(rand() ** 1.6 * courses))
    for (const c of picked) {
      ws.addRow([
        'B.Tech CSE',
        `RA${String(s).padStart(7, '0')}`,
        `Student ${s}`,
        `9${String(s).padStart(9, '0')}`,
        `s${s}@example.edu`,
        `${c % 9 === 0 ? '21MA' : '21CS'}${String(c).padStart(3, '0')}T`,
        `Course ${c}`,
        `Faculty ${c % faculty}`,
      ])
    }
  }
  return (await wb.xlsx.writeBuffer()) as ArrayBuffer
}

async function benchOne(label: string, bytes: ArrayBuffer, cpsatSeconds: number | undefined): Promise<PhaseRow> {
  const row: PhaseRow = { label }
  let t = performance.now()
  const aoa = await readFirstSheetAsAoA(bytes)
  row.read_s = sec(t)
  if (!aoa) throw new Error(`${label}: no worksheet`)

  t = performance.now()
  const { rows, validation: pv } = parseExcelRows(aoa)
  const { students, courses, enrollmentRows, validation } = loadAndValidate(rows, pv)
  row.parse_s = sec(t)
  if (!validation.is_valid) throw new Error(`${label}: ${validation.errors.map((e) => e.message).join('; ')}`)
  row.students = Object.keys(students).length
  row.courses = Object.keys(courses).length

  t = performance.now()
  let courseSections = computeSectionSplits(courses)
  applyDistinctFacultyPerSection(courses, courseSections)
  courseSections = assignStudentsToSections(students, courseSections, enrollmentRows)
  const conflictGraph = buildConflictGraph(students, courseSections)
  const facultyConstraints = extractFacultyConstraints(courseSections)
  row.preprocess_s = sec(t)
  row.sections = Object.values(courseSections).reduce((n, s) => n + s.length, 0)

  t = performance.now()
  buildCpsatInstance(courseSections, conflictGraph, facultyConstraints, students)
  row.instance_build_s = sec(t)

  t = performance.now()
  const lb = computeSchedulingLowerBounds(courseSections, conflictGraph, students)
  row.bounds_s = sec(t)
  row.red_lower_bound = lb.min_red_students_lower_bound

  t = performance.now()
  const greedy = buildGreedyHint({ courseSections, conflictGraph, facultyConstraints, students, seed: 42 })
  row.greedy_s = sec(t)
  row.greedy_red = greedy.red_students
  row.greedy_clash = greedy.clash_weight

  t = performance.now()
  const annealed = await buildAnnealedHint({ courseSections, facultyConstraints, students, seed: 42 })
  row.anneal_s = sec(t)
  row.anneal_red = annealed.red_students
  row.anneal_clash = annealed.clash_weight
  row.anneal_feasible = annealed.feasible ? 'yes' : 'NO'
  row.anneal_repro = annealed.repro
  row.anneal_threads = annealed.threads

  // Exports from the annealed assignment: sequential vs parallel.
  const slotAssignments = sectionSlotsFromCourseSlots(courseSections, annealed.hint)
  const schedule = buildSchedule(courseSections, slotAssignments, {
    solver_used: 'benchmark',
    solver_time_seconds: 0,
    hard_constraints_feasible: true,
    hard_constraint_violations: [],
    solver_primary_metrics_zero: false,
  })
  const clashReport = computeClashReport(students, courseSections, slotAssignments)
  const build = {
    schedule: () => buildScheduleXlsxBuffer(schedule, { seed: 42 }),
    clash: () => buildClashXlsxBuffer(clashReport, { seed: 42 }),
    emails: () => buildCourseEmailsXlsxBuffer(enrollmentRows, { seed: 42 }),
  }
  t = performance.now()
  const seq = [await build.schedule(), await build.clash(), await build.emails()]
  row.export_sequential_s = sec(t)
  t = performance.now()
  const par = await Promise.all([build.schedule(), build.clash(), build.emails()])
  row.export_parallel_s = sec(t)
  row.export_bytes = seq.reduce((n, b) => n + b.byteLength, 0)
  row.export_identical = seq.every((b, i) => Buffer.compare(Buffer.from(b), Buffer.from(par[i]!)) === 0) ? 'yes' : 'NO'

  if (cpsatSeconds !== undefined) {
    t = performance.now()
    const result = await runPipeline(bytes, () => undefined, {
      cpsatTimeLimitSeconds: cpsatSeconds,
      seed: 42,
      eagerExports: true,
    })
    row.pipeline_total_s = sec(t)
    row.pipeline_red = result.clashReport?.students_with_clashes ?? null
    row.pipeline_status = result.solver_status ?? null
    row.pipeline_proven = result.proven_optimal ? 'yes' : 'no'
    row.pipeline_red_bound = result.red_bound ?? null
    for (const [k, v] of Object.entries(result.timings ?? {})) {
      if (typeof v === 'number') row[`pipeline_${k}`] = Math.round(v * 1000) / 1000
    }
  }
  return row
}

async function main(): Promise<void> {
  const program = new Command()
    .option('--xlsx <path>', 'real enrollment workbook')
    .option('--synthetic <list>', 'comma-separated COURSESxSTUDENTS, e.g. 150x4000,300x9000')
    .option('--cpsat <seconds>', 'also run the full CP-SAT pipeline with this time limit')
    .option('--out <file>', 'write results as JSON')
    .parse()
  const opts = program.opts<{ xlsx?: string; synthetic?: string; cpsat?: string; out?: string }>()
  const cpsat = opts.cpsat === undefined ? undefined : Number(opts.cpsat)
  if (cpsat !== undefined && !(cpsat > 0)) throw new Error('--cpsat needs a positive number of seconds')

  const results: PhaseRow[] = []
  if (opts.xlsx) {
    const buf = await readFile(opts.xlsx)
    results.push(await benchOne(opts.xlsx, buf.buffer.slice(buf.byteOffset, buf.byteOffset + buf.byteLength) as ArrayBuffer, cpsat))
  }
  const sizes = (opts.synthetic ?? (opts.xlsx ? '' : '60x1500,150x4000'))
    .split(',')
    .map((s) => s.trim())
    .filter(Boolean)
  for (const size of sizes) {
    const m = /^(\d+)x(\d+)$/.exec(size)
    if (!m) throw new Error(`Bad --synthetic entry "${size}" (expected COURSESxSTUDENTS)`)
    results.push(await benchOne(`synthetic ${size}`, await syntheticWorkbook(Number(m[1]), Number(m[2])), cpsat))
  }

  const report = { at: new Date().toISOString(), node: process.version, cpus: cpus().length, results }
  for (const r of results) {
    console.log(`\n== ${String(r.label)}`)
    for (const [k, v] of Object.entries(r)) if (k !== 'label') console.log(`  ${k.padEnd(24)} ${String(v)}`)
  }
  if (opts.out) {
    await writeFile(opts.out, JSON.stringify(report, null, 2), 'utf8')
    console.log(`\nWrote ${opts.out}`)
  }
}

main().catch((err: unknown) => {
  console.error(err instanceof Error ? err.message : err)
  process.exitCode = 1
})
