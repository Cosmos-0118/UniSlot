import { ArrowRight, CalendarDays, CheckCircle2, Download, FileInput, Loader2, Play, ShieldCheck, Square, TriangleAlert, type LucideIcon } from 'lucide-react'
import { useState, type ReactNode } from 'react'
import { DAY_NAMES, type DataReport, type Progress, type Settings, type SolveReport, type WorkspaceView } from '../types'
import { SearchNetwork, type SearchGraph } from './SearchNetwork'
import { Banner, Button, field } from './ui'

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
    else if (e.kind === 'graph') continue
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

/** One column of the stepper under the network. */
function PhaseRow({ title, state, running, offset = 0 }: {
  title: string
  /** Added to the searched total: clashes that are certain before any search. */
  offset?: number
  state?: PhaseState
  running: boolean
}) {
  const finished = state ? state.done === state.components : false
  return (
    // The pseudo-element is the connector back to the previous step; it lights up once this step starts.
    <li
      className={`relative flex flex-col items-center gap-1.5 px-2 text-center before:absolute before:top-2.5 before:right-[calc(50%+1.25rem)] before:left-[calc(-50%+1.25rem)] before:h-px first:before:hidden ${
        state ? 'before:bg-accent' : 'before:bg-line'
      }`}
    >
      {finished ? (
        <CheckCircle2 size={20} className="shrink-0 text-good" />
      ) : state && running ? (
        <Loader2 size={20} className="shrink-0 animate-spin text-accent" />
      ) : (
        <span className="size-5 shrink-0 rounded-full border-2 border-line" />
      )}
      <span className={state ? 'font-medium' : 'text-muted'}>{title}</span>
      {/* Always present, so the columns do not jump when a number arrives. */}
      <span className="h-4 text-xs text-muted tabular-nums">
        {state &&
          state.objective !== null &&
          (finished
            ? `${offset + state.total} · ${state.optimal ? 'proven minimum' : 'best found'}`
            : `${offset + Math.round(state.objective)} so far`)}
      </span>
    </li>
  )
}

/** Share of students in each outcome, drawn as a ring with the clash-free share in the middle. */
function Ring({ parts, percent }: { parts: { value: number; stroke: string }[]; percent: string }) {
  const total = Math.max(1, parts.reduce((sum, p) => sum + p.value, 0))
  let start = 0
  return (
    <div className="relative size-48 shrink-0">
      <svg viewBox="0 0 120 120" aria-hidden className="size-full -rotate-90">
        <circle cx="60" cy="60" r="52" fill="none" strokeWidth="11" className="stroke-raised" />
        {parts.map((p) => {
          const length = (p.value / total) * 100
          const offset = -start
          start += length
          return p.value ? (
            <circle key={p.stroke} cx="60" cy="60" r="52" fill="none" strokeWidth="11" pathLength={100}
              strokeDasharray={`${length} ${100 - length}`} strokeDashoffset={offset} className={`ring-arc ${p.stroke}`} />
          ) : null
        })}
      </svg>
      <div className="absolute inset-0 flex flex-col items-center justify-center">
        <span className="text-3xl font-semibold tabular-nums">{percent}%</span>
        <span className="text-xs text-muted">clash-free</span>
      </div>
    </div>
  )
}

function NextStep({ icon: Icon, title, hint, onClick }: { icon: LucideIcon; title: string; hint: string; onClick: () => void }) {
  return (
    <button type="button" onClick={onClick} className="group flex items-center gap-3 rounded-lg px-3 py-3 text-left hover:bg-raised">
      <Icon size={22} className="shrink-0 text-accent" />
      <span className="min-w-0 flex-1">
        <span className="block font-semibold">{title}</span>
        <span className="block truncate text-xs text-muted">{hint}</span>
      </span>
      <ArrowRight size={16} className="shrink-0 text-muted transition-transform group-hover:translate-x-1 group-hover:text-ink" />
    </button>
  )
}

export function ResultSummary({ view, report, onTimetable, onClashes, onExport }: {
  view: WorkspaceView
  report: SolveReport | null
  onTimetable: () => void
  onClashes: () => void
  onExport: () => void
}) {
  const m = view.metrics
  // A run with locked days proves its result relative to them; that bound is not saved with the timetable.
  const proof = report && report.locked_courses > 0 ? report.proof : view.has_proof ? view.proof : null
  const optimal = proof?.red_proven && proof.clash_proven
  const days = m.day_loads.slice(0, view.saturday_open ? 6 : 5)
  const busiest = Math.max(1, ...days)
  const clean = m.students - m.red_students
  // Rounded down, so 100% only ever means nobody has a clash.
  const percent = (Math.floor((clean / Math.max(1, m.students)) * 1000) / 10).toString()
  const outcomes = [
    { label: 'No clash', hint: 'Every course on a different day', value: clean, dot: 'bg-good', stroke: 'stroke-good' },
    { label: 'Too many courses', hint: 'More courses than days, so unavoidable', value: m.unavoidable_red, dot: 'bg-warn', stroke: 'stroke-warn' },
    { label: 'Other clashes', hint: 'Some of their courses share a day', value: m.red_students - m.unavoidable_red, dot: 'bg-bad', stroke: 'stroke-bad' },
  ]
  return (
    <section className="result space-y-7">
      {report?.warning && <Banner tone="warn">The exact prover could not finish. {report.warning}</Banner>}
      {view.hard_violations.length > 0 && (
        <Banner tone="bad">
          <strong>{view.hard_violations.length} rule violation(s):</strong> {view.hard_violations.slice(0, 3).join(' ')}
        </Banner>
      )}

      <div className="flex flex-wrap items-center gap-x-12 gap-y-6">
        <Ring parts={outcomes} percent={percent} />
        <div className="min-w-80 flex-1">
          <div className="flex items-center gap-2.5">
            <ShieldCheck size={24} className={`shrink-0 ${optimal ? 'text-good' : 'text-muted'}`} />
            <h2 className="m-0 text-2xl font-semibold">
              {optimal ? 'Best possible timetable' : proof ? 'Best timetable found' : 'Timetable loaded'}
            </h2>
          </div>
          <p className="m-0 mt-1 text-muted">
            {optimal ? 'Proven: no other arrangement has fewer clashes.' : 'There is no proof that this is the best arrangement.'}
            {report && ` Solved in ${report.seconds.toFixed(1)} s.`}
            {report && report.locked_courses > 0 && ` ${report.locked_courses} course day(s) were kept as they were.`}
          </p>
          <ul className="m-0 mt-4 list-none divide-y divide-line p-0">
            {outcomes.map((o) => (
              <li key={o.label} className="flex items-center gap-3 py-2">
                <span className={`size-2.5 shrink-0 rounded-full ${o.dot}`} />
                <span className="flex-1">
                  <span className="font-medium">{o.label}</span>
                  <span className="ml-2 text-xs text-muted">{o.hint}</span>
                </span>
                <span className="text-lg font-semibold tabular-nums">{o.value.toLocaleString()}</span>
              </li>
            ))}
          </ul>
        </div>
      </div>

      <div className="border-t border-line pt-5">
        <div className="mb-3 flex flex-wrap items-baseline justify-between gap-2">
          <h3 className="m-0 text-base font-semibold">Your week</h3>
          <span className="text-xs text-muted tabular-nums">
            {m.sections} sections · {m.courses} courses · {m.clash_weight} course pairs share a day
          </span>
        </div>
        <ul className="m-0 grid list-none grid-flow-col auto-cols-fr gap-4 p-0">
          {days.map((load, day) => (
            <li key={day} className="flex flex-col items-center gap-1.5">
              <span className="font-semibold tabular-nums">{load}</span>
              <span className="flex h-28 w-full max-w-16 items-end overflow-hidden rounded-md bg-raised">
                <span className="day-bar block w-full rounded-md bg-accent" style={{ height: `${(load / busiest) * 100}%` }} />
              </span>
              <span className="text-muted">{DAY_NAMES[day]}</span>
            </li>
          ))}
        </ul>
      </div>

      <div className="grid gap-2 border-t border-line pt-4 md:grid-cols-3">
        <NextStep icon={CalendarDays} title="View timetable" hint="See every section by day" onClick={onTimetable} />
        <NextStep icon={TriangleAlert} title="Review clashes" hint={`${m.red_students} students affected`} onClick={onClashes} />
        <NextStep icon={Download} title="Export" hint="Save the files to share" onClick={onExport} />
      </div>
    </section>
  )
}
function Setting({ title, hint, children }: { title: ReactNode; hint: string; children: ReactNode }) {
  return (
    <div className="flex flex-wrap items-center gap-x-8 gap-y-2 py-4">
      <div className="min-w-60 flex-1">
        <div className="font-medium">{title}</div>
        <div className="text-muted">{hint}</div>
      </div>
      {children}
    </div>
  )
}

export function SolvePanel({
  data, view, report, events, solving, settings, extrasText, onExtrasText, onSettings, onSolve, onCancel, onImport, onShowTimetable, onShowClashes, onExport,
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
  onShowClashes: () => void
  onExport: () => void
}) {
  const { stage, kernel, phases } = summarise(events)
  const [editing, setEditing] = useState(false)
  const ready = data?.ok ? data : null

  if (!ready && !view) {
    return (
      <div className="flex h-full flex-col items-center justify-center gap-4 text-center">
        <FileInput size={48} className="text-muted" />
        <div>
          <h1 className="m-0 text-xl font-semibold">Import a file first</h1>
          <p className="m-0 mt-1 text-muted">The timetable is built from your enrollment workbook.</p>
        </div>
        <Button variant="primary" onClick={onImport}>
          Go to Import
        </Button>
      </div>
    )
  }

  const graph = events.find((e): e is SearchGraph => e.kind === 'graph') ?? null
  const showOptions = ready !== null && !solving && (!view || editing)
  const best = phases.get(1)?.objective ?? null
  const create = () => {
    setEditing(false)
    onSolve()
  }

  return (
    <div className="flex h-full min-h-0 flex-col">
      {solving ? (
        <section className="relative flex min-h-0 flex-1 flex-col px-5 py-4">
          <div className="absolute right-5 top-4">
            <Button size="sm" onClick={onCancel}>
              <Square size={13} /> Stop
            </Button>
          </div>
          <div aria-live="polite" className="text-center">
            <h2 className="m-0 text-lg font-semibold">Building your timetable</h2>
            <p className="m-0 text-muted">{stage || 'Starting'}…</p>
          </div>
          <div className="min-h-0 flex-1">
            <SearchNetwork graph={graph} best={best === null ? null : (kernel?.guaranteed_red ?? 0) + best} />
          </div>
          <p className="m-0 h-4 text-center text-xs text-muted">
            {graph && 'Dots are your busiest courses, lines are shared students. Red lines clash in the starting timetable.'}
          </p>
          <ol className="m-0 mx-auto mt-4 grid w-full max-w-3xl list-none grid-cols-3 border-t border-line p-0 pt-4">
            <PhaseRow title="Fewest students with a clash" state={phases.get(1)} running offset={kernel?.guaranteed_red} />
            <PhaseRow title="Fewest clashing course pairs" state={phases.get(2)} running />
            <PhaseRow title="Even out the weekdays" running />
          </ol>
        </section>
      ) : (
        <div className="flex min-h-0 flex-1 flex-col overflow-auto px-5 py-5">
          {/* Auto margins centre short content without clipping tall content. */}
          <div className={`mx-auto w-full ${showOptions ? 'max-w-2xl' : 'my-auto max-w-4xl'}`}>
            {showOptions && ready ? (
              <section>
                <h2 className="m-0 border-b border-line pb-2 text-base font-semibold">Saturday options</h2>
                <div className="divide-y divide-line">
                  <Setting title="Mathematics on Saturday" hint={`Usually means fewer clashes. This file has ${ready.stats.math_courses} mathematics courses.`}>
                    <button
                      type="button"
                      role="switch"
                      aria-label="Mathematics on Saturday"
                      aria-checked={settings.allow_saturday_for_math}
                      onClick={() => onSettings({ ...settings, allow_saturday_for_math: !settings.allow_saturday_for_math })}
                      className={`flex h-6 w-11 shrink-0 items-center rounded-full border p-0.5 transition-colors ${
                        settings.allow_saturday_for_math ? 'border-accent bg-accent' : 'border-muted bg-raised'
                      }`}
                    >
                      <span
                        className={`size-4.5 rounded-full transition-transform ${
                          settings.allow_saturday_for_math ? 'translate-x-5 bg-accent-ink' : 'bg-muted'
                        }`}
                      />
                    </button>
                  </Setting>
                  <Setting title="Other courses on Saturday" hint="Optional. Course codes, separated by commas.">
                    <input
                      aria-label="Other courses on Saturday"
                      className={`w-64 ${field}`}
                      placeholder="e.g. 21CSC305P, 21CYB101J"
                      value={extrasText}
                      onChange={(e) => onExtrasText(e.target.value)}
                    />
                  </Setting>
                </div>
                <div className="mt-5 flex items-center justify-end gap-2">
                  {view && (
                    <Button variant="ghost" onClick={() => setEditing(false)}>
                      Back to result
                    </Button>
                  )}
                  <Button variant="primary" onClick={create}>
                    <Play size={15} /> {view ? 'Create again' : 'Create timetable'}
                  </Button>
                </div>
              </section>
            ) : (
              view && (
                <div className="space-y-4">
                  {ready && (
                    <div className="flex items-center justify-end gap-2">
                      <Button variant="ghost" size="sm" onClick={() => setEditing(true)}>
                        Change options
                      </Button>
                      <Button variant="secondary" size="sm" onClick={create}>
                        <Play size={13} /> Create again
                      </Button>
                    </div>
                  )}
                  <ResultSummary view={view} report={report} onTimetable={onShowTimetable} onClashes={onShowClashes} onExport={onExport} />
                </div>
              )
            )}
          </div>
        </div>
      )}
    </div>
  )
}
