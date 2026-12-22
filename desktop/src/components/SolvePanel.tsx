import { CheckCircle2, Loader2, Play, ShieldCheck, Square } from 'lucide-react'
import { DAY_NAMES, type DataReport, type Progress, type Settings, type SolveReport, type WorkspaceView } from '../types'
import { Badge, Banner, Button, Card, Empty, field, Page, Stat } from './ui'

interface PhaseState {
  component: number
  components: number
  done: number
  total: number
  objective: number | null
  bound: number | null
  optimal: boolean
}

/** Folds the event stream into one row per phase, summing independent components. */
function summarise(events: Progress[]) {
  const phases = new Map<1 | 2, PhaseState>()
  let stage = ''
  let kernel: Extract<Progress, { kind: 'kernel' }>['stats'] | null = null
  const current = new Map<1 | 2, { objective: number | null; bound: number | null }>()
  for (const e of events) {
    if (e.kind === 'stage') stage = e.message
    else if (e.kind === 'kernel') kernel = e.stats
    else if (e.kind === 'phase') {
      const p = phases.get(e.phase)
      phases.set(e.phase, {
        component: e.component,
        components: e.components,
        done: p?.done ?? 0,
        total: p?.total ?? 0,
        objective: p?.objective ?? null,
        bound: p?.bound ?? null,
        optimal: p?.optimal ?? true,
      })
      current.set(e.phase, { objective: null, bound: null })
    } else {
      const p = phases.get(e.phase)
      if (!p) continue
      const now = current.get(e.phase)!
      if (e.kind === 'incumbent') {
        now.objective = e.objective ?? now.objective
        now.bound = e.bound
      } else {
        p.done += 1
        p.total += e.objective
        p.optimal &&= e.optimal
        now.objective = null
        now.bound = null
      }
      p.objective = now.objective === null ? (p.done ? p.total : null) : p.total + now.objective
      p.bound = now.bound === null ? p.bound : p.total + now.bound
    }
  }
  return { stage, kernel, phases }
}

function PhaseRow({ title, state, running, complete = false, offset = 0 }: {
  title: string
  /** Added to the searched total: clashes that are certain before any search. */
  offset?: number
  state?: PhaseState
  running: boolean
  complete?: boolean
}) {
  const finished = state ? state.done === state.components : complete
  return (
    <div className="flex items-center gap-3 border-b border-line py-3 last:border-0">
      {finished ? (
        <CheckCircle2 size={20} className="text-good" />
      ) : state && running ? (
        <Loader2 size={20} className="animate-spin text-accent" />
      ) : (
        <span className="inline-block size-5 rounded-full border-2 border-line" />
      )}
      <div className="flex-1">
        <div className="font-medium">{title}</div>
        {state && !finished && state.objective !== null && (
          <div className="text-xs text-muted tabular-nums">
            Best so far {offset + Math.round(state.objective)} · proven at least{' '}
            {offset + Math.max(0, Math.ceil(state.bound ?? 0))}
          </div>
        )}
      </div>
      {finished && state && (
        <Badge tone={state.optimal ? 'good' : 'warn'}>
          {offset + state.total} {state.optimal ? '· proven minimum' : '· best found'}
        </Badge>
      )}
    </div>
  )
}

export function ResultSummary({ view, report }: { view: WorkspaceView; report: SolveReport | null }) {
  const m = view.metrics
  // A run with locked days proves its result relative to them; that bound is not saved with the timetable.
  const proof = report && report.locked_courses > 0 ? report.proof : view.has_proof ? view.proof : null
  const optimal = proof?.red_proven && proof.clash_proven
  return (
    <Card>
      <div className="mb-4 flex flex-wrap items-center gap-3">
        {optimal ? (
          <span className="inline-flex items-center gap-2 rounded-md bg-good-soft px-3 py-1.5 text-base font-bold text-good">
            <ShieldCheck size={20} /> PROVEN OPTIMAL
          </span>
        ) : (
          <Badge tone="neutral">{proof ? 'Best timetable found' : 'No proof for this version'}</Badge>
        )}
        <span className="text-muted">
          {report && `Solved in ${report.seconds.toFixed(1)} s. `}
          {report && report.locked_courses > 0 && `${report.locked_courses} course day(s) were kept as they were.`}
        </span>
      </div>
      {report?.warning && (
        <div className="mb-4">
          <Banner tone="warn">The exact prover could not finish, so this timetable is not proven. {report.warning}</Banner>
        </div>
      )}
      <div className="grid grid-cols-2 gap-3 md:grid-cols-4">
        <Stat
          label="Students with a clash"
          value={m.red_students}
          tone={m.red_students ? 'bad' : 'good'}
          hint={`${m.unavoidable_red} unavoidable`}
        />
        <Stat label="Clash-free students" value={m.students - m.red_students} tone="good" hint={`of ${m.students}`} />
        <Stat label="Clash weight" value={m.clash_weight} hint="course pairs sharing a day" />
        <Stat label="Sections" value={m.sections} hint={`${m.courses} courses`} />
      </div>
      <div className="mt-4 flex flex-wrap gap-2">
        {m.day_loads.map((load, day) =>
          day < 5 || view.saturday_open ? (
            <Badge key={day}>
              {DAY_NAMES[day].slice(0, 3)} {load}
            </Badge>
          ) : null,
        )}
      </div>
      {view.hard_violations.length > 0 && (
        <div className="mt-4">
          <Banner tone="bad">
            <strong>{view.hard_violations.length} rule violation(s):</strong> {view.hard_violations.slice(0, 3).join(' ')}
          </Banner>
        </div>
      )}
    </Card>
  )
}

export function SolvePanel({
  data, view, report, events, solving, settings, extrasText, onExtrasText, onSettings, onSolve, onCancel, onImport, onShowTimetable,
}: {
  data: DataReport | null
  view: WorkspaceView | null
  report: SolveReport | null
  events: Progress[]
  solving: boolean
  settings: Settings
  extrasText: string
  onExtrasText: (v: string) => void
  onSettings: (s: Settings) => void
  onSolve: () => void
  onCancel: () => void
  onImport: () => void
  onShowTimetable: () => void
}) {
  const { stage, kernel, phases } = summarise(events)
  const solved = !solving && report !== null
  return (
    <Page
      title="Solve"
      subtitle="Give every course a weekday so that as many students as possible have no clash."
      actions={view && !solving && <Button onClick={onShowTimetable}>View timetable</Button>}
    >
      <div className="space-y-4">
        {data?.ok ? (
          <Card className="space-y-4">
            <label className="flex items-start gap-3">
              <input
                type="checkbox"
                className="mt-1 size-4 accent-(--accent)"
                checked={settings.allow_saturday_for_math}
                disabled={solving}
                onChange={(e) => onSettings({ ...settings, allow_saturday_for_math: e.target.checked })}
              />
              <span>
                <span className="font-semibold">Mathematics courses may use Saturday</span>
                <span className="block text-muted">
                  Usually reduces clashes. {data.stats.math_courses} mathematics course(s) in this file.
                </span>
              </span>
            </label>
            <div>
              <label className="mb-1 block font-semibold" htmlFor="extras">
                Other courses allowed on Saturday <span className="font-normal text-muted">(optional)</span>
              </label>
              <input
                id="extras"
                className={`w-full max-w-lg ${field}`}
                placeholder="Course codes, separated by commas"
                value={extrasText}
                disabled={solving}
                onChange={(e) => onExtrasText(e.target.value)}
              />
            </div>
            <div className="flex gap-2">
              <Button variant="primary" className="px-6 py-2.5 text-base" disabled={solving} onClick={onSolve}>
                {solving ? <Loader2 size={18} className="animate-spin" /> : <Play size={18} />}
                {solving ? 'Solving…' : `Create timetable for ${data.file_name}`}
              </Button>
              {solving && (
                <Button onClick={onCancel}>
                  <Square size={14} /> Stop
                </Button>
              )}
            </div>
          </Card>
        ) : (
          !view && (
            <Empty title="No workbook imported yet">
              <Button variant="primary" onClick={onImport}>Go to Import</Button>
            </Empty>
          )
        )}

        {(solving || events.length > 0) && (
          <Card>
            {solving && <div className="mb-2 font-semibold text-accent">{stage || 'Starting'}…</div>}
            {kernel && (
              <p className="mt-0 mb-2 text-muted">
                {kernel.courses} courses reduced to <strong className="text-ink">{kernel.clash_core}</strong> that need
                exact search ({kernel.red_core} for the clash-free proof). {kernel.guaranteed_red} student(s) take more
                courses than there are days.
              </p>
            )}
            <PhaseRow title="1 · Fewest students with a clash" state={phases.get(1)} running={solving} complete={solved} offset={kernel?.guaranteed_red} />
            <PhaseRow title="2 · Fewest clashing course pairs" state={phases.get(2)} running={solving} complete={solved} />
            <PhaseRow title="3 · Even weekday loads, then verification" running={solving} complete={solved} />
          </Card>
        )}

        {view && !solving && <ResultSummary view={view} report={report} />}
      </div>
    </Page>
  )
}
