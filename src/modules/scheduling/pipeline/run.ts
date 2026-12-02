import { loadAndValidate, parseExcelRows } from '../parse/parser'
import {
  applyDistinctFacultyPerSection,
  assignStudentsToSections,
  buildConflictGraph,
  computeSectionSplits,
  extractFacultyConstraints,
} from '../preprocess/preprocessing'
import { computeSchedulingStats, type SchedulingStats } from '../solver/metrics'
import { sumConflictGraphWeights } from '../solver/conflictGraph'
import { OBJECTIVE_POLICY } from '../solver/cpsatInstance'
import { activeWeekdayCount, normalizeSaturdayExtraCodes, saturdaySlotOpen } from '../solver/timeModel'
import type { ClashReport, CourseEmailGroup, EnrollmentRow, Schedule, ValidationResult } from '../types'
import {
  cloneStudents,
  deepCloneCourseSections,
  WEEKDAY_SLOT_MODEL,
  type SchedulingSnapshot,
  SNAPSHOT_SCHEMA_VERSION,
  sha256Hex,
} from '../merge/snapshot'
import { throwIfAborted } from './cancellation'
import {
  buildClashXlsxBuffer,
  buildCourseEmailsXlsxBuffer,
  buildScheduleXlsxBuffer,
  type PipelineExportKind,
} from './exports'

import DEFAULT_PROGRAM_NOMENCLATURE_MAP from '../io/programNomenclatureMap.json'

export function computeCourseEmailGroups(rows: EnrollmentRow[]): CourseEmailGroup[] {
  const courseMap = new Map<string, { title: string; student_count: number; emails: Set<string> }>()

  for (const row of rows) {
    if (!row.course_code) continue
    const em = row.email_id?.trim().toLowerCase()

    let g = courseMap.get(row.course_code)
    if (!g) {
      g = { title: row.course_title || '', student_count: 0, emails: new Set() }
      courseMap.set(row.course_code, g)
    }
    g.title = g.title || row.course_title || ''
    g.student_count++
    if (em) g.emails.add(em)
  }

  const result: CourseEmailGroup[] = []
  for (const [code, info] of courseMap.entries()) {
    result.push({
      course_code: code,
      course_title: info.title,
      student_count: info.student_count,
      emails: Array.from(info.emails),
    })
  }
  return result.sort((a, b) => a.course_code.localeCompare(b.course_code))
}

export type PipelineStage =
  | 'queued'
  | 'read'
  | 'parse'
  | 'preprocess'
  | 'schedule'
  | 'export'
  | 'done'

export interface PipelineProgressEvent {
  stage: PipelineStage | string
  message: string
  fraction?: number
  etaSeconds?: number | null
  /** Structured CP-SAT progress (CLI uses this for live updates). */
  cpsat?: import('../solver/cpsatInstance').CpsatProgressEvent
}

const READ_END = 0.08
const PARSE_END = 0.14
const PRE_END = 0.18
const SCHEDULE_LO = 0.18
const SCHEDULE_HI = 0.88

function mapSolverFraction(solverFraction: number | undefined): number | undefined {
  if (solverFraction === undefined) return undefined
  return SCHEDULE_LO + solverFraction * (SCHEDULE_HI - SCHEDULE_LO)
}

export type RunPipelineOptions = {
  /** Optional CP-SAT wall-clock limit (seconds). Omit for unbounded prove-to-optimal. */
  cpsatTimeLimitSeconds?: number
  /** CP-SAT search workers (0 / omit = all CPUs). */
  cpsatWorkers?: number
  /** Portfolio race size (default 0). Pass k>0 for a multi-seed clash race (non-reproducible). */
  cpsatPortfolio?: number
  /** Seconds per portfolio race member (default 45). */
  cpsatPortfolioRaceSeconds?: number
  /** Stop primary RED prove when incumbent−bound ≤ this. */
  cpsatAbsoluteGap?: number
  /** Stop primary RED prove when incumbent and bound are flat for N seconds. */
  cpsatProvePlateauSeconds?: number
  /** Disable plateau/gap escapes; chase a primary RED certificate. */
  cpsatFullProve?: boolean
  /** Primary RED-prove CP-SAT portfolio (stock | core | core_linear). */
  cpsatProveStrategy?: 'core' | 'stock' | 'core_linear'
  /**
   * When false, Saturday is blocked for maths courses.
   * Default true (Constraints.md Saturday maths-only).
   */
  allowSaturdayForMath?: boolean
  /** Input file name, recorded in the snapshot together with the file's SHA-256. */
  sourceFileName?: string
  /** Extra course codes independently allowed on Saturday. */
  saturdayExtraCourseCodes?: string[]
  /**
   * When true, build .xlsx buffers during the run.
   * Default false: caller builds exports later if needed.
   */
  eagerExports?: boolean
  /**
   * Optional `Nomenclature.xlsx` (first sheet) used to map long program labels
   * to short nomenclature abbreviations in schedule exports.
   */
  programNomenclatureXlsx?: ArrayBuffer
  /** Which workbooks to build when {@link eagerExports} is true. */
  eagerExportKinds?: Partial<Record<PipelineExportKind, boolean>>
  /**
   * Random seed for warm-start polish and CP-SAT. When set, CP-SAT uses
   * interleaved deterministic search; export metadata is seed-derived.
   * Portfolio race (if enabled) still uses wall-clock and breaks reproducibility.
   */
  seed?: number
  signal?: AbortSignal
}

export interface PipelineResult {
  validation: ValidationResult
  schedule: Schedule | null
  clashReport: ClashReport | null
  scheduleXlsx: ArrayBuffer | null
  clashXlsx: ArrayBuffer | null
  courseEmailsXlsx: ArrayBuffer | null
  courseEmailsData: import('../types').CourseEmailGroup[] | null
  stats: {
    studentCount: number
    courseCount: number
    sectionCount: number
    scheduling: SchedulingStats | null
  } | null
  schedule_export_blocked?: boolean
  schedule_export_block_reason?: string | null
  schedulingSnapshot: SchedulingSnapshot | null
  /** True when the affected-student count is proven minimal under this run's constraints. */
  proven_optimal?: boolean
  proven_levels?: string[]
  red_bound?: number | null
  red_gap?: number | null
  clash_bound?: number | null
  clash_gap?: number | null
  solver_status?: string
  solver_message?: string
  ortools_version?: string
  python_version?: string
  timings?: Record<string, number>
}

/** Builds the requested workbooks concurrently; output bytes are identical to building them one by one. */
async function buildEagerExports(
  kinds: Partial<Record<PipelineExportKind, boolean>>,
  artifacts: {
    schedule: Schedule | null
    clashReport: ClashReport | null
    enrollmentRows: EnrollmentRow[]
    allowScheduleXlsx: boolean
    snapshot?: import('../merge/snapshot').SchedulingSnapshot | null
    seed?: number
  },
): Promise<{
  scheduleXlsx: ArrayBuffer | null
  clashXlsx: ArrayBuffer | null
  courseEmailsXlsx: ArrayBuffer | null
}> {
  const exportOpts = artifacts.seed !== undefined ? { seed: artifacts.seed } : undefined
  const none = Promise.resolve(null)

  const [scheduleXlsx, clashXlsx, courseEmailsXlsx] = await Promise.all([
    kinds.schedule && artifacts.allowScheduleXlsx && artifacts.schedule
      ? buildScheduleXlsxBuffer(
          artifacts.schedule,
          artifacts.snapshot ? { snapshot: artifacts.snapshot, ...exportOpts } : exportOpts,
        )
      : none,
    kinds.clash && artifacts.clashReport ? buildClashXlsxBuffer(artifacts.clashReport, exportOpts) : none,
    kinds.courseEmails && artifacts.enrollmentRows.length > 0
      ? buildCourseEmailsXlsxBuffer(artifacts.enrollmentRows, exportOpts)
      : none,
  ])

  return { scheduleXlsx, clashXlsx, courseEmailsXlsx }
}

export async function runPipeline(
  arrayBuffer: ArrayBuffer,
  onProgress: (event: PipelineProgressEvent) => void,
  options?: RunPipelineOptions,
): Promise<PipelineResult> {
  const emit = onProgress
  const signal = options?.signal
  const runT0 = performance.now()

  emit({ stage: 'read', message: 'Reading first worksheet from workbook…', fraction: 0.02 })
  throwIfAborted(signal)
  const { readFirstSheetAsAoA } = await import('../io/excelIo')
  const readT0 = performance.now()
  const aoa = await readFirstSheetAsAoA(arrayBuffer)
  const readSeconds = (performance.now() - readT0) / 1000
  if (!aoa) {
    emit({
      stage: 'read',
      message: 'No worksheets found or workbook could not be read.',
      fraction: READ_END,
    })
    return {
      validation: {
        is_valid: false,
        errors: [{ field: 'file', message: 'No sheets in workbook' }],
        warnings: [],
        total_rows: 0,
        valid_rows: 0,
      },
      schedule: null,
      clashReport: null,
      scheduleXlsx: null,
      clashXlsx: null,
      courseEmailsXlsx: null,
      courseEmailsData: null,
      stats: null,
      schedulingSnapshot: null,
    }
  }

  emit({
    stage: 'read',
    message: `First worksheet: ${aoa.length.toLocaleString()} rows (row 1 is treated as header)`,
    fraction: READ_END,
  })

  emit({ stage: 'parse', message: 'Parsing cells into enrollment rows…', fraction: 0.09 })
  throwIfAborted(signal)
  const parseT0 = performance.now()
  const { rows, validation: parseValidation } = parseExcelRows(aoa)
  const { students, courses, enrollmentRows, validation } = loadAndValidate(rows, parseValidation)
  const parseSeconds = (performance.now() - parseT0) / 1000

  if (!validation.is_valid || Object.keys(students).length === 0) {
    emit({
      stage: 'parse',
      message: `Validation stopped: ${validation.errors.length} error(s), ${validation.warnings.length} warning(s).`,
      fraction: PARSE_END,
    })
    return {
      validation,
      schedule: null,
      clashReport: null,
      scheduleXlsx: null,
      clashXlsx: null,
      courseEmailsXlsx: null,
      courseEmailsData: null,
      stats: null,
      schedulingSnapshot: null,
    }
  }

  const studentCount = Object.keys(students).length
  const courseCount = Object.keys(courses).length
  emit({
    stage: 'parse',
    message: `${validation.valid_rows.toLocaleString()}/${validation.total_rows.toLocaleString()} valid rows · ${studentCount.toLocaleString()} students · ${courseCount.toLocaleString()} courses`,
    fraction: PARSE_END,
  })

  emit({
    stage: 'preprocess',
    message: 'Splitting sections, assigning enrollments, extracting faculty labels…',
    fraction: 0.15,
  })
  throwIfAborted(signal)
  const preprocessT0 = performance.now()
  let courseSections = computeSectionSplits(courses)
  applyDistinctFacultyPerSection(courses, courseSections)
  const sectioningT0 = performance.now()
  courseSections = assignStudentsToSections(students, courseSections, enrollmentRows)
  const sectioningSeconds = (performance.now() - sectioningT0) / 1000
  const graphT0 = performance.now()
  const conflictGraph = buildConflictGraph(students, courseSections)
  const conflictGraphSeconds = (performance.now() - graphT0) / 1000
  const facultyConstraints = extractFacultyConstraints(courseSections)
  const preprocessSeconds = (performance.now() - preprocessT0) / 1000

  const sectionCount = Object.values(courseSections).reduce((n, s) => n + s.length, 0)
  const edgeWeight = sumConflictGraphWeights(conflictGraph)
  emit({
    stage: 'preprocess',
    message: `${sectionCount.toLocaleString()} sections · ${conflictGraph.edges.length.toLocaleString()} conflict edges (weighted sum ${edgeWeight.toLocaleString()})`,
    fraction: PRE_END,
  })

  const { buildSchedule, computeClashReport, auditScheduleHardConstraints, parallelHardCap } =
    await import('../solver/scheduler')
  const { runCpsatScheduler } = await import('../solver/cpsatBridge')
  const { buildAnnealedHint } = await import('../solver/anneal/hint')
  const { computeSchedulingLowerBounds } = await import('../solver/lowerBounds')
  const { cpus } = await import('node:os')
  throwIfAborted(signal)

  const workers =
    options?.cpsatWorkers && options.cpsatWorkers > 0 ? options.cpsatWorkers : cpus().length
  const allowSaturdayForMath = options?.allowSaturdayForMath !== false
  const saturdayExtraCourseCodes = normalizeSaturdayExtraCodes(options?.saturdayExtraCourseCodes)
  const saturdayOpen = saturdaySlotOpen(allowSaturdayForMath, saturdayExtraCourseCodes)
  const weekdays = activeWeekdayCount(allowSaturdayForMath, saturdayExtraCourseCodes)

  emit({
    stage: 'schedule',
    message: 'Building warm-start hint (multi-chain annealing)…',
    fraction: SCHEDULE_LO,
    etaSeconds: null,
  })
  const solverSeed = options?.seed
  const warm = await buildAnnealedHint({
    courseSections,
    facultyConstraints,
    students,
    allowSaturdayForMath,
    saturdayExtraCourseCodes,
    seed: solverSeed ?? 42,
    maxThreads: options?.cpsatWorkers,
    signal,
  })
  emit({
    stage: 'schedule',
    message: `Warm start · RED ${warm.red_students} · clash ${warm.clash_weight} · ${warm.chains} chains · ${warm.timings.anneal_seconds.toFixed(2)}s · anneal ${warm.repro}`,
    fraction: SCHEDULE_LO + 0.01,
    etaSeconds: null,
  })

  const boundsT0 = performance.now()
  const structuralLb = computeSchedulingLowerBounds(courseSections, conflictGraph, students, {
    allowSaturdayForMath,
    saturdayExtraCourseCodes,
  })
  const boundsSeconds = (performance.now() - boundsT0) / 1000
  const portfolio =
    options?.cpsatPortfolio === undefined ? undefined : options.cpsatPortfolio
  emit({
    stage: 'schedule',
    message: `CP-SAT (OR-Tools): minimizing affected students · ${workers} CPU workers · LB RED ≥ ${structuralLb.min_red_students_lower_bound} · clash ≥ ${structuralLb.min_clash_weight_lower_bound} · ${weekdays} weekday sessions/week${saturdayOpen ? '' : ' · Saturday blocked'}`,
    fraction: SCHEDULE_LO + 0.02,
    etaSeconds: null,
  })

  const cpsat = await runCpsatScheduler(
    courseSections,
    conflictGraph,
    facultyConstraints,
    students,
    {
      timeLimitSeconds: options?.cpsatTimeLimitSeconds,
      workers: options?.cpsatWorkers,
      hint: warm.hint,
      minClashWeightLowerBound: structuralLb.min_clash_weight_lower_bound,
      minRedStudentsLowerBound: structuralLb.min_red_students_lower_bound,
      boundsPrecomputed: true,
      cliqueCuts: structuralLb.clique_cuts,
      proveStrategy: options?.cpsatProveStrategy,
      portfolio,
      portfolioRaceSeconds: options?.cpsatPortfolioRaceSeconds,
      absoluteGap: options?.cpsatAbsoluteGap,
      provePlateauSeconds: options?.cpsatProvePlateauSeconds,
      fullProve: options?.cpsatFullProve,
      allowSaturdayForMath,
      saturdayExtraCourseCodes,
      seed: solverSeed,
      signal,
      onProgress: (evt) => {
        if (evt.type === 'progress' || evt.type === 'heartbeat') {
          const label = evt.phase_label ?? evt.phase
          const clash = evt.best_clash == null ? '—' : String(evt.best_clash)
          const red = evt.best_red == null ? '—' : String(evt.best_red)
          const activity =
            evt.activity === 'proving'
              ? 'proving bound'
              : evt.activity === 'improving'
                ? 'improving'
                : 'searching'
          const boundPart =
            evt.bound == null
              ? ''
              : evt.incumbent === evt.bound
                ? ` · gap 0`
                : ` · bound ${evt.bound}`
          emit({
            stage: 'schedule',
            message: `${label}: clash ${clash} · RED ${red}${boundPart} · ${activity} · ${evt.elapsed.toFixed(1)}s · ${evt.workers} workers`,
            fraction: mapSolverFraction(Math.min(0.99, 0.15 + Math.min(0.7, evt.elapsed / 120))),
            etaSeconds: null,
            cpsat: evt,
          })
        } else if (evt.type === 'phase') {
          emit({
            stage: 'schedule',
            message: evt.phase_label ?? `CP-SAT phase: ${evt.phase}`,
            fraction: SCHEDULE_LO + 0.05,
            etaSeconds: null,
            cpsat: evt,
          })
        } else if (evt.type === 'start') {
          const port = evt.portfolio
          const msg = port
            ? `Seed ${port.index}/${port.size} (seed ${port.seed}) · building model · ${port.member_workers}w`
            : `Building CP-SAT model · ${evt.courses} courses · ${evt.edges ?? '?'} edges · ${evt.workers} workers`
          emit({
            stage: 'schedule',
            message: msg,
            fraction: SCHEDULE_LO,
            etaSeconds: null,
            cpsat: evt,
          })
        } else if (evt.type === 'model_ready') {
          emit({
            stage: 'schedule',
            message: `Model ready · starting search`,
            fraction: SCHEDULE_LO + 0.02,
            etaSeconds: null,
            cpsat: evt,
          })
        }
      },
    },
  )
  throwIfAborted(signal)

  const slotAssignments = cpsat.slot_assignments
  const audit = auditScheduleHardConstraints(
    courseSections,
    slotAssignments,
    parallelHardCap(sectionCount),
    facultyConstraints,
    { allowSaturdayForMath, saturdayExtraCourseCodes },
  )
  // Student same-day overlaps are the soft objective, not a fence — gate on structural rules only.
  const feasible = audit.structuralFeasible
  const hardViolations = audit.structuralViolations
  const primaryZero = cpsat.total_clash_weight === 0 && cpsat.red_students === 0
  const provenOptimal = cpsat.proven_optimal
  const provenLevels = cpsat.proven_levels
  const solverStatus = cpsat.status
  const solverMessage = cpsat.message
  const solverUsed = cpsat.solver_used
  const solverTimeSeconds = cpsat.solver_time_seconds
  const ortoolsVersion = cpsat.ortools_version
  const pythonVersion = cpsat.python_version

  const flatSectionsEarly = Object.values(courseSections).flat()
  const schedulingStatsPreview = computeSchedulingStats(
    flatSectionsEarly,
    slotAssignments,
    conflictGraph,
    { courseSections, students, lower_bounds: structuralLb, allowSaturdayForMath, saturdayExtraCourseCodes },
  )
  const lb = schedulingStatsPreview.lower_bounds
  let programNomenclatureMap: Record<string, string> | undefined = DEFAULT_PROGRAM_NOMENCLATURE_MAP as Record<
    string,
    string
  >

  if (options?.programNomenclatureXlsx) {
    const { nomenclatureToProgramAbbrevMap } = await import('../io/excelNomenclature')
    programNomenclatureMap = await nomenclatureToProgramAbbrevMap(options.programNomenclatureXlsx)
  }

  let schedule = buildSchedule(courseSections, slotAssignments, {
    solver_used: solverUsed,
    solver_time_seconds: solverTimeSeconds,
    hard_constraints_feasible: feasible,
    hard_constraint_violations: hardViolations,
    solver_primary_metrics_zero: primaryZero,
    min_red_students_lower_bound: lb?.min_red_students_lower_bound,
    min_clash_weight_lower_bound: lb?.min_clash_weight_lower_bound,
    zero_clash_structurally_impossible: lb?.zero_clash_structurally_impossible,
    lower_bound_notes: lb?.notes,
  }, { programNomenclature: programNomenclatureMap })
  const clashReport = computeClashReport(students, courseSections, slotAssignments)
  schedule = { ...schedule, total_clashes: clashReport.students_with_clashes }

  const { createRunLogEntry, appendRunLog } = await import('../merge/runLog')
  const { updateClashProvenance } = await import('../merge/clashProvenance')
  const { diffClashReports } = await import('../merge/rectifyDiff')
  const emptyDiff = diffClashReports(
    {
      total_students: 0,
      students_with_clashes: 0,
      clash_free_students: 0,
      clash_percentage: 0,
      reports: [],
    },
    clashReport,
  )
  const runAt = new Date().toISOString()
  const runEntry = createRunLogEntry({
    seq: 1,
    at: runAt,
    mode: 'solve',
    inputs: {},
    seed: solverSeed,
    solver_status: solverStatus,
    students_before: 0,
    students_after: Object.keys(students).length,
    students_added: Object.keys(students).length,
    registrations_added: enrollmentRows.length,
    courses_added: Object.keys(courses).length,
    sections_created: [],
    students_moved_between_sections: 0,
    capacity_waivers: [],
    parked: [],
    red_before: 0,
    red_after: clashReport.students_with_clashes,
    clashes_introduced: emptyDiff.introduced.length,
    clashes_resolved: 0,
    decisions: [],
    notes: provenOptimal ? ['Affected-student count proven optimal under course→weekday model'] : [],
  })
  const runLog = appendRunLog([], runEntry)
  const clashProvenance = updateClashProvenance({}, emptyDiff, {
    seq: 1,
    at: runAt,
    operation: 'solve',
    provenMinimal: provenOptimal,
  })

  const schedulingSnapshot: SchedulingSnapshot = {
    objective_policy: OBJECTIVE_POLICY,
    schema_version: SNAPSHOT_SCHEMA_VERSION,
    ...(options?.sourceFileName
      ? {
          source: {
            file_name: options.sourceFileName,
            sha256: await sha256Hex(arrayBuffer),
            bytes: arrayBuffer.byteLength,
          },
        }
      : {}),
    slot_model: WEEKDAY_SLOT_MODEL,
    slot_assignments: { ...slotAssignments },
    courseSections: deepCloneCourseSections(courseSections),
    students: cloneStudents(students),
    enrollmentRows: enrollmentRows.map((r) => ({ ...r })),
    allowSaturdayForMath,
    ...(saturdayExtraCourseCodes.length ? { saturdayExtraCourseCodes } : {}),
    ...(solverSeed !== undefined ? { seed: solverSeed } : {}),
    workers,
    ...(portfolio !== undefined ? { portfolio } : {}),
    ...(ortoolsVersion ? { ortools_version: ortoolsVersion } : {}),
    ...(pythonVersion ? { python_version: pythonVersion } : {}),
    section_lanes: Object.fromEntries(schedule.entries.map((e) => [e.section_id, e.slot_band])),
    run_log: runLog,
    clash_provenance: clashProvenance,
  }

  const eagerKinds = options?.eagerExportKinds ?? {
    schedule: true,
    clash: true,
    courseEmails: false,
  }
  let scheduleXlsx: ArrayBuffer | null = null
  let clashXlsx: ArrayBuffer | null = null
  let courseEmailsXlsx: ArrayBuffer | null = null
  let exportSeconds = 0

  if (options?.eagerExports) {
    emit({
      stage: 'export',
      message: 'Serialising requested workbooks…',
      fraction: 0.9,
      etaSeconds: null,
    })
    throwIfAborted(signal)
    const exportT0 = performance.now()
    const built = await buildEagerExports(eagerKinds, {
      schedule,
      clashReport,
      enrollmentRows,
      allowScheduleXlsx: true,
      snapshot: schedulingSnapshot,
      seed: solverSeed,
    })
    scheduleXlsx = built.scheduleXlsx
    clashXlsx = built.clashXlsx
    courseEmailsXlsx = built.courseEmailsXlsx
    exportSeconds = (performance.now() - exportT0) / 1000
  }

  const sectionCountForStats = Object.values(courseSections).reduce((n, s) => n + s.length, 0)
  const provenNote = provenOptimal
    ? ' · affected-student count proven optimal'
    : ' · best feasible (not fully proven)'
  emit({
    stage: 'done',
    message: `Run complete · ${solverUsed} ${solverTimeSeconds.toFixed(2)}s · ${sectionCountForStats} sections · hard-constraint audit ${feasible ? 'passed' : 'failed'}${provenNote}`,
    fraction: 1,
    etaSeconds: null,
  })
  return {
    validation,
    schedule,
    clashReport,
    scheduleXlsx,
    clashXlsx,
    courseEmailsXlsx,
    courseEmailsData: computeCourseEmailGroups(enrollmentRows),
    stats: {
      studentCount: Object.keys(students).length,
      courseCount: Object.keys(courses).length,
      sectionCount: sectionCountForStats,
      scheduling: schedulingStatsPreview,
    },
    schedule_export_blocked: false,
    schedule_export_block_reason: null,
    schedulingSnapshot,
    proven_optimal: provenOptimal,
    proven_levels: provenLevels,
    red_bound: cpsat.red_bound,
    red_gap: cpsat.red_gap,
    clash_bound: cpsat.clash_bound,
    clash_gap: cpsat.clash_gap,
    solver_status: solverStatus,
    solver_message: solverMessage,
    ortools_version: ortoolsVersion,
    python_version: pythonVersion,
    timings: {
      read_seconds: readSeconds,
      parse_seconds: parseSeconds,
      export_seconds: exportSeconds,
      total_seconds: (performance.now() - runT0) / 1000,
      preprocess_seconds: preprocessSeconds,
      sectioning_seconds: sectioningSeconds,
      conflict_graph_seconds: conflictGraphSeconds,
      bounds_seconds: boundsSeconds,
      anneal_build_seconds: warm.timings.anneal_build_seconds,
      anneal_seconds: warm.timings.anneal_seconds,
      ...cpsat.timings,
    },
  }
}
