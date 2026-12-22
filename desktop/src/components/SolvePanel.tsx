import { CalendarDays, CheckCircle2, Download, FileInput, Loader2, Play, ShieldCheck, Square, TriangleAlert } from 'lucide-react'
import { useEffect, useState, type ReactNode } from 'react'
import { type DataReport, type Progress, type Settings, type SolveReport, type WorkspaceView } from '../types'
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
  // Students freed from a clash by better solutions. Only drops within one component count:
  // the running total also rises as further components report in.
  let saved = 0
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
        if (e.phase === 1 && e.objective !== null && now.objective !== null) {
          saved += Math.max(0, Math.round(now.objective - e.objective))
        }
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
  return { stage, kernel, phases, saved }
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

// Results already revealed, so revisiting the screen stays still.
const revealed = new WeakSet<WorkspaceView>()

const SWEEP_MS = 1400

/** The clash-free share. When first revealed it sweeps round with the number, then ripples once. */
function Ring({ percent, animate }: { percent: number; animate: boolean }) {
  const moving = animate && !matchMedia('(prefers-reduced-motion: reduce)').matches
  const [shown, setShown] = useState(moving ? 0 : percent)

  useEffect(() => {
    if (!moving) return setShown(percent)
    const started = performance.now()
    let frame = requestAnimationFrame(function step(now) {
      const t = Math.min(1, Math.max(0, now - started) / SWEEP_MS)
      // Eases in and out, so the sweep gathers pace and settles.
      setShown(percent * (t < 0.5 ? 4 * t ** 3 : 1 - (-2 * t + 2) ** 3 / 2))
      if (t < 1) frame = requestAnimationFrame(step)
    })
    return () => cancelAnimationFrame(frame)
  }, [percent, moving])

  const tip = (shown / 100) * Math.PI * 2

  return (
    <div className="relative size-60">
      {moving && [0, 0.22].map((delay) => (
        <span key={delay} aria-hidden style={{ animationDelay: `${SWEEP_MS / 1000 - 0.1 + delay}s` }}
          className="ripple absolute inset-2 rounded-full border-2 border-good" />
      ))}
      <span aria-hidden className="absolute inset-6 rounded-full bg-good opacity-[0.07] blur-2xl" />
      <svg viewBox="0 0 120 120" aria-hidden className="relative size-full overflow-visible">
        <g transform="rotate(-90 60 60)">
          <circle cx="60" cy="60" r="54" fill="none" strokeWidth="6" className="stroke-raised" />
          <circle cx="60" cy="60" r="54" fill="none" strokeWidth="6" strokeLinecap="round" pathLength={100}
            strokeDasharray={`${shown} ${100 - shown}`} className="ring-glow stroke-good" />
        </g>
        <circle cx={60 + 54 * Math.sin(tip)} cy={60 - 54 * Math.cos(tip)} r="2" className="ring-glow fill-ink" />
      </svg>
      <div className="absolute inset-0 flex flex-col items-center justify-center">
        <span className="text-5xl font-semibold tracking-tight tabular-nums">
          {/* Rounded down, so 100% only ever means nobody has a clash. */}
          {Math.floor(shown * 10) / 10}%
        </span>
        <span className="mt-1 text-muted">clash-free</span>
      </div>
    </div>
  )
}

export function ResultSummary({ view, report, onTimetable, onClashes, onExport, onAgain }: {
  view: WorkspaceView
  report: SolveReport | null
  onTimetable: () => void
  onClashes: () => void
  onExport: () => void
  /** Absent when there is no imported file to solve again. */
  onAgain?: () => void
}) {
  const m = view.metrics
  // A run with locked days proves its result relative to them; that bound is not saved with the timetable.
  const proof = report && report.locked_courses > 0 ? report.proof : view.has_proof ? view.proof : null
  const optimal = proof?.red_proven && proof.clash_proven
  const clean = m.students - m.red_students
  const percent = (clean / Math.max(1, m.students)) * 100
  const [fresh] = useState(() => !revealed.has(view))
  useEffect(() => void revealed.add(view), [view])
  const after = (seconds: number) => (fresh ? { animationDelay: `${seconds}s` } : undefined)
  const enter = fresh ? 'reveal' : ''

  return (
    <section className="flex flex-col items-center gap-8 text-center">
      {report?.warning && <Banner tone="warn">The exact prover could not finish. {report.warning}</Banner>}
      {view.hard_violations.length > 0 && (
        <Banner tone="bad">
          <strong>{view.hard_violations.length} rule violation(s):</strong> {view.hard_violations.slice(0, 3).join(' ')}
        </Banner>
      )}

      <Ring percent={percent} animate={fresh} />

      <div className={enter} style={after(0.9)}>
        <h2 className="m-0 flex items-center justify-center gap-2.5 text-3xl font-semibold">
          {optimal && <ShieldCheck size={28} className="shrink-0 text-good" />}
          {optimal ? 'Best possible timetable' : proof ? 'Best timetable found' : 'Timetable loaded'}
        </h2>
        <p className="m-0 mt-2 text-base text-muted">
          {clean.toLocaleString()} of {m.students.toLocaleString()} students have no clash.
        </p>
        {report && report.locked_courses > 0 && (
          <p className="m-0 mt-1 text-xs text-muted">{report.locked_courses} course day(s) were kept as they were.</p>
        )}
      </div>

      <div className={`flex flex-wrap justify-center gap-3 ${enter}`} style={after(1.1)}>
        <Button variant="primary" onClick={onTimetable}>
          <CalendarDays size={16} /> View timetable
        </Button>
        {m.red_students > 0 && (
          <Button onClick={onClashes}>
            <TriangleAlert size={16} /> Review {m.red_students.toLocaleString()} clashes
          </Button>
        )}
        <Button onClick={onExport}>
          <Download size={16} /> Export
        </Button>
      </div>

      {onAgain && (
        <div className={`flex gap-2 ${enter}`} style={after(1.25)}>
          <Button variant="ghost" size="sm" onClick={onAgain}>
            <Play size={13} /> Create again
          </Button>
        </div>
      )}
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
  onSolve: (name: string) => Promise<boolean>
  onCancel: () => void
  onImport: () => void
  onShowTimetable: () => void
  onShowClashes: () => void
  onExport: () => void
}) {
  const { stage, kernel, phases, saved } = summarise(events)
  const [editing, setEditing] = useState(false)
  const [name, setName] = useState('')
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
  const create = async () => {
    setEditing(false)
    if (await onSolve(name.trim())) setName('')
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
            <SearchNetwork
              graph={graph}
              saved={saved}
              clashing={(kernel?.guaranteed_red ?? 0) + (phases.get(1)?.objective ?? 0)}
            />
          </div>
          <p className="m-0 h-4 text-center text-xs text-muted">
            {graph && 'Dots are your busiest courses, lines are shared students. Red lines are clashes, clearing as the search improves.'}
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
              <form
                onSubmit={(e) => {
                  e.preventDefault()
                  if (name.trim()) void create()
                }}
              >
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
                <label className="block border-t border-line pt-4">
                  <span className="font-medium">Timetable name</span>
                  <input
                    className={`mt-1.5 w-full ${field}`}
                    placeholder="e.g. Odd semester, first draft"
                    value={name}
                    onChange={(e) => setName(e.target.value)}
                    required
                  />
                </label>
                <div className="mt-5 flex items-center justify-end gap-2">
                  {view && (
                    <Button variant="ghost" onClick={() => setEditing(false)}>
                      Back to result
                    </Button>
                  )}
                  <Button type="submit" variant="primary" disabled={!name.trim()}>
                    <Play size={15} /> {view ? 'Create again' : 'Create timetable'}
                  </Button>
                </div>
              </form>
            ) : (
              view && (
                <ResultSummary
                  view={view}
                  report={report}
                  onTimetable={onShowTimetable}
                  onClashes={onShowClashes}
                  onExport={onExport}
                  onAgain={ready ? () => setEditing(true) : undefined}
                />
              )
            )}
          </div>
        </div>
      )}
    </div>
  )
}
