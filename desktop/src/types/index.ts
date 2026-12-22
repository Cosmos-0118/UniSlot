// IPC contracts. Field names match the Rust structs.

export const DAY_NAMES = ['Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'] as const

export interface Issue {
  row: number | null
  category: string
  subject: string
  detail: string
  message: string
}

export interface DataStats {
  total_rows: number
  students: number
  courses: number
  registrations: number
  split_courses: number
  sections: number
  over_limit_students: number
  math_courses: number
}

export interface DataReport {
  ok: boolean
  file_name: string
  errors: Issue[]
  warnings: Issue[]
  error_count: number
  warning_count: number
  stats: DataStats
}

export interface Settings {
  allow_saturday_for_math: boolean
  saturday_extra_course_codes: string[]
}

export interface Metrics {
  students: number
  courses: number
  sections: number
  registrations: number
  red_students: number
  unavoidable_red: number
  clash_weight: number
  day_loads: number[]
}

export interface Proof {
  red_proven: boolean
  clash_proven: boolean
  balance_proven: boolean
  red_bound: number
  clash_bound: number
}

export interface ScheduleRow {
  section_id: string
  course_code: string
  course_title: string
  section_number: number
  split: boolean
  day: number
  lane: number
  students: number
  faculty: string
  programs: string
}

export interface ClashStudent {
  register_number: string
  name: string
  program: string
  courses: string[]
  clashes: { day: number; courses: string[] }[]
  unavoidable: boolean
}

export interface CoursePair {
  a: string
  b: string
  day: number
  students: number
}

export interface StudentView {
  register_number: string
  name: string
  program: string
  email: string | null
  courses: { code: string; title: string; section_id: string; day: number | null; clash: boolean }[]
  red: boolean
}

export interface RunLogEntry {
  seq: number
  at: string
  mode: string
  name?: string
  red_before: number
  red_after: number
  registrations_added: number
  sections_created: string[]
  notes: string[]
}

export interface WorkspaceView {
  source_name: string
  allow_saturday: boolean
  saturday_extras: string[]
  saturday_open: boolean
  metrics: Metrics
  proof: Proof
  has_proof: boolean
  schedule: ScheduleRow[]
  clashes: ClashStudent[]
  course_pairs: CoursePair[]
  students: StudentView[]
  courses: { code: string; title: string; students: number }[]
  hard_violations: string[]
  run_log: RunLogEntry[]
  undo_depth: number
  /** The History version on screen. */
  active_history_id: string | null
  active_version: number | null
  active_name: string | null
}

export interface KernelStats {
  courses: number
  student_groups: number
  guaranteed_red: number
  red_core: number
  red_components: number
  clash_core: number
  clash_components: number
  milliseconds: number
}

export interface SolveReport {
  engine: string
  warning: string | null
  proof: Proof
  stats: KernelStats
  seconds: number
  red_students: number
  clash_weight: number
  locked_courses: number
}

export type Progress =
  | { kind: 'stage'; message: string }
  | { kind: 'kernel'; stats: KernelStats }
  | { kind: 'graph'; courses: string[]; days: (number | null)[]; edges: [number, number, number][] }
  | { kind: 'phase'; phase: 1 | 2; component: number; components: number; size: number }
  | { kind: 'incumbent'; phase: 1 | 2; component: number; objective: number | null; bound: number; seconds: number }
  | {
      kind: 'component_done'
      phase: 1 | 2
      component: number
      objective: number
      bound: number
      optimal: boolean
      seconds: number
    }

export interface Solved {
  view: WorkspaceView
  report: SolveReport | null
}

export type OnFull = 'new_section' | 'equalize' | 'buffer' | 'fit' | 'park'

export interface LatePreview {
  full_workbook: boolean
  additions: number
  new_students: number
  new_courses: string[]
  full_courses: { course_code: string; incoming: number; free_seats: number; sections: { students: number; capacity: number }[] }[]
  clashes: LateClash[]
  ignored_removals: number
}

export interface ChangePreview {
  added_registrations: number
  dropped_registrations: number
  changed_students: number
  new_students: number
  removed_students: number
  new_courses: string[]
  removed_courses: string[]
  locked_courses: number
}

export interface Preview<T> {
  data: DataReport
  changes: T | null
  /** The version the file was compared with. */
  base: BaseSummary
}

export interface HistoryMetrics {
  students: number
  courses: number
  sections: number
  registrations: number
  red_students: number
  unavoidable_red: number
  clash_weight: number
}

export interface HistoryChangeDetails {
  students_added: number
  students_removed: number
  registrations_added: number
  registrations_removed: number
  courses_added: string[]
  courses_removed: string[]
  sections_created: string[]
  students_moved_between_sections: number
  clashes_introduced: number
  clashes_resolved: number
  late_batch: number | null
  on_full: OnFull | null
  solver_status: string | null
  capacity_waivers: { section_id: string; enrollment: number; capacity: number }[]
  parked: { register_number: string; course_code: string; reason?: string }[]
  decisions: unknown[]
  notes: string[]
  edited_student: string | null
  edited_student_name: string | null
  course_from: string | null
  course_to: string | null
}

export interface HistoryEntry {
  id: string
  version: number
  name: string
  action: string
  created_at: string
  parent_id: string | null
  parent_version: number | null
  parent_name: string | null
  source_file: string | null
  allow_saturday: boolean
  saturday_extras: string[]
  metrics_before: HistoryMetrics | null
  metrics_after: HistoryMetrics
  changes: HistoryChangeDetails
}

export interface HistoryState {
  active_id: string | null
  /** Oldest first. */
  entries: HistoryEntry[]
}

export interface HistoryRef {
  id: string
  version: number
  name: string
  action: string
  created_at: string
}

export interface LateDetailRecord {
  student_name: string
  register_number: string
  course_code: string
  section_id: string | null
}

export interface ClashOrigin {
  register_number: string
  student_name: string
  day: string
  courses: string[]
  first_seen_seq: number
  first_seen_at: string
  operation: string
  batch?: number
  cause: string
  resolved_seq?: number
  resolved_at?: string
}

export interface HistoryDetail {
  entry: HistoryEntry
  day_loads: number[]
  saturday_open: boolean
  has_proof: boolean
  proof: Proof
  clashes_introduced: ClashOrigin[]
  clashes_resolved: ClashOrigin[]
  late_records_added: LateDetailRecord[]
  children: HistoryRef[]
  parent: HistoryRef | null
}

export interface BaseSummary {
  id: string | null
  version: number | null
  name: string | null
  students: number
  courses: number
  registrations: number
  red_students: number
}

export interface RestoreChange {
  id: string
  register_number: string
  name: string
  lost: string | null
  gained: string | null
}

export interface LateClash {
  register_number: string
  name: string
  day: number
  courses: string[]
  late_courses: string[]
  /** Everything the file adds for this student. */
  all_late: string[]
}

export interface LateChoices {
  on_full: OnFull
  full: Record<string, OnFull>
  clashes: Record<string, { choice: 'unseat'; courses: string[] } | { choice: 'park' }>
}

export interface UpdateCheck {
  current: string
  installed: boolean
  update: { version: string; notes: string; published_at: string | null; size: number } | null
}

export interface NomenclatureRow {
  program: string
  short: string
  source: 'built_in' | 'custom' | 'guessed'
  in_timetable: boolean
}
