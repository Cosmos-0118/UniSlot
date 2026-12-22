import { ArrowRight, FileSpreadsheet, History, Undo2 } from 'lucide-react'
import { useState } from 'react'
import type { ChangePreview, LatePreview, OnFull, Preview, RunLogEntry, WorkspaceView } from '../types'
import { Dropdown } from './Dropdown'
import { IssueBrowser } from './IssueBrowser'
import { Popup } from './Popup'
import { Banner, Button } from './ui'

export type ChangeMode = 'late' | 'rectify'

export type Pending =
  | { mode: 'late'; preview: Preview<LatePreview> }
  | { mode: 'rectify'; preview: Preview<ChangePreview> }

const MODES: { id: ChangeMode; label: string; title: string; text: string }[] = [
  { id: 'late', label: 'Late enrollment', title: 'Add late registrations to your timetable', text: 'Drop an Excel file with just the new rows.' },
  { id: 'rectify', label: 'Rectification', title: 'Apply corrections to your timetable', text: 'Drop the complete corrected workbook.' },
]

const STRATEGIES: { value: OnFull; label: string; tip: string }[] = [
  { value: 'new_section', label: 'Open a new section', tip: 'Adds a section on the same weekday. Recommended.' },
  { value: 'fit', label: 'Seat over capacity', tip: 'Keeps the existing sections and records a capacity waiver.' },
  { value: 'park', label: 'Leave unseated', tip: 'Records the registration for staff to resolve later.' },
]

const ACTIONS: Record<string, string> = {
  solve: 'Timetable created',
  late: 'Late enrollment',
  rectify: 'Rectification',
  'fix-course': 'Course changed',
  'drop-course': 'Course dropped',
}

/** A total as it is now and as the file would leave it. */
function Change({ label, now, after }: { label: string; now: number; after: number }) {
  return (
    <div className="flex-1">
      <div className="flex items-baseline justify-center gap-2 tabular-nums">
        {after !== now && (
          <>
            <span className="text-xl text-muted">{now}</span>
            <ArrowRight size={14} className="self-center text-muted" />
          </>
        )}
        <span className={`text-4xl font-semibold ${after > now ? 'text-good' : after < now ? 'text-bad' : ''}`}>{after}</span>
      </div>
      <div className="mt-1 text-xs text-muted">{label}</div>
    </div>
  )
}

const list = (codes: string[]) => codes.slice(0, 6).join(', ') + (codes.length > 6 ? ` and ${codes.length - 6} more` : '')

function HistoryPopup({ log, onClose }: { log: RunLogEntry[]; onClose: () => void }) {
  return (
    <Popup title="History" facts={`${log.length} change${log.length === 1 ? '' : 's'}, newest first`} onClose={onClose}>
      <ul className="m-0 list-none divide-y divide-line p-0">
        {[...log].reverse().map((e) => (
          <li key={e.seq} className="py-3">
            <div className="flex items-baseline justify-between gap-3">
              <span className="font-semibold">{ACTIONS[e.mode] ?? e.mode}</span>
              <span className="text-xs text-muted tabular-nums">
                {new Date(e.at).toLocaleString(undefined, { dateStyle: 'medium', timeStyle: 'short' })}
              </span>
            </div>
            <div className="mt-0.5 text-xs text-muted">
              {e.red_after} student{e.red_after === 1 ? '' : 's'} with a clash
              {e.notes.length > 0 && ` \u00b7 ${e.notes.join(' ')}`}
            </div>
          </li>
        ))}
      </ul>
    </Popup>
  )
}

export function LateRectifyView({ view, mode, pending, busy, dragging, onMode, onChoose, onCancel, onApplyLate, onApplyRectify, onUndo, onShowTimetable }: {
  view: WorkspaceView
  mode: ChangeMode
  pending: Pending | null
  busy: boolean
  dragging: boolean
  onMode: (m: ChangeMode) => void
  onChoose: () => void
  onCancel: () => void
  onApplyLate: (strategy: OnFull) => void
  onApplyRectify: () => void
  onUndo: () => void
  onShowTimetable: () => void
}) {
  const [strategy, setStrategy] = useState<OnFull>('new_section')
  const [showHistory, setShowHistory] = useState(false)
  const current = pending?.mode === mode ? pending : null
  const info = MODES.find((m) => m.id === mode)!
  const data = current?.preview.data

  let body
  if (data && !data.ok) {
    body = (
      <>
        <div className="px-5 pt-1">
          <Banner tone="bad">
            <strong>{data.file_name} cannot be used yet.</strong> Fix these in Excel, save, and choose the file again.
          </Banner>
        </div>
        <IssueBrowser
          report={data}
          className="flex-1 px-5 pt-3 pb-4"
          action={
            <Button variant="primary" size="sm" disabled={busy} onClick={onChoose}>
              Choose another file
            </Button>
          }
        />
      </>
    )
  } else if (current?.preview.changes) {
    const late = current.mode === 'late' ? current.preview.changes : null
    const fix = current.mode === 'rectify' ? current.preview.changes : null
    const nothing = late?.additions === 0
    const students = view.students.length
    const registrations = view.students.reduce((sum, s) => sum + s.courses.length, 0)
    const courses = view.courses.length
    const added = late?.new_courses ?? fix!.new_courses

    body = (
      <div className="flex min-h-0 flex-1 overflow-auto px-5 py-4">
        <div className="m-auto w-full max-w-xl text-center">
          <h1 className="m-0 text-xl font-semibold">{nothing ? 'Nothing new to add' : 'Your timetable after this file'}</h1>
          <p className="m-0 mt-1 truncate text-muted">{data!.file_name}</p>

          <div className="mt-10 flex">
            <Change label="Students" now={students} after={students + (late ? late.new_students : fix!.new_students - fix!.removed_students)} />
            <Change label="Courses" now={courses} after={courses + added.length - (fix?.removed_courses.length ?? 0)} />
            <Change
              label="Registrations"
              now={registrations}
              after={registrations + (late ? late.additions : fix!.added_registrations - fix!.dropped_registrations)}
            />
          </div>

          <div className="mt-8 space-y-1 text-muted">
            {added.length > 0 && <p className="m-0">New: {list(added)}</p>}
            {fix && fix.removed_courses.length > 0 && <p className="m-0">Removed: {list(fix.removed_courses)}</p>}
            {fix && (
              <p className="m-0">
                {fix.added_registrations} added, {fix.dropped_registrations} dropped. Published courses keep their day.
              </p>
            )}
            {late && late.ignored_removals > 0 && (
              <p className="m-0 text-warn">
                {late.ignored_removals} registration(s) missing from this file are kept. Use Rectification to remove them.
              </p>
            )}
          </div>

          {late && late.full_courses.length > 0 && (
            <div className="mt-6 flex flex-col items-center gap-2">
              <p
                className="m-0 text-warn"
                title={late.full_courses.map((c) => `${c.course_code}: ${c.incoming} new, ${c.free_seats} free`).join('\n')}
              >
                Not enough seats in {list(late.full_courses.map((c) => c.course_code))}
              </p>
              <div className="text-left">
                <Dropdown<OnFull> label="When a course is full" value={strategy} onChange={setStrategy} options={STRATEGIES} />
              </div>
            </div>
          )}

          <div className="mt-10 flex justify-center gap-2">
            <Button onClick={onCancel}>Cancel</Button>
            <Button variant="primary" disabled={busy || nothing} onClick={() => (late ? onApplyLate(strategy) : onApplyRectify())}>
              {busy ? 'Working\u2026' : 'Apply to timetable'}
            </Button>
          </div>
        </div>
      </div>
    )
  } else {
    const last = view.run_log.at(-1)
    const change = last && (last.mode === 'late' || last.mode === 'rectify') ? last : null
    body = (
      <div className="flex min-h-0 flex-1 px-5 pt-1 pb-5">
        <div
          className={`flex flex-1 flex-col items-center justify-center gap-5 rounded-xl border-2 border-dashed px-6 text-center ${
            dragging ? 'border-accent bg-accent-soft' : 'border-line'
          }`}
        >
          <FileSpreadsheet size={48} className="text-accent" />
          <div>
            <h1 className="m-0 text-xl font-semibold">{info.title}</h1>
            <p className="m-0 mt-1 text-muted">{info.text}</p>
          </div>
          <Button variant="primary" disabled={busy} onClick={onChoose}>
            <FileSpreadsheet size={16} /> {busy ? 'Working\u2026' : 'Choose Excel file'}
          </Button>
          <p className="m-0 mt-4 text-xs text-muted">
            {change
              ? `${ACTIONS[change.mode]} applied: ${change.registrations_added} added, students with a clash ${change.red_before} \u2192 ${change.red_after}`
              : `Current timetable: ${view.students.length} students, ${view.courses.length} courses`}
            {' \u00b7 '}
            <button type="button" onClick={onShowTimetable} className="font-semibold text-accent hover:underline">
              View timetable
            </button>
          </p>
        </div>
      </div>
    )
  }

  return (
    <div className="flex h-full min-h-0 flex-col">
      <div className="flex flex-wrap items-center gap-2 px-5 py-3">
        <div className="flex rounded-lg border border-line bg-surface p-0.5" role="group" aria-label="Kind of change">
          {MODES.map((m) => (
            <button
              key={m.id}
              type="button"
              aria-pressed={mode === m.id}
              onClick={() => onMode(m.id)}
              className={`rounded-md px-3 py-1 text-[13px] font-semibold ${mode === m.id ? 'bg-accent-soft text-accent' : 'text-muted hover:text-ink'}`}
            >
              {m.label}
            </button>
          ))}
        </div>
        <div className="ml-auto flex gap-2">
          <Button size="sm" disabled={view.run_log.length === 0} onClick={() => setShowHistory(true)}>
            <History size={14} /> History
          </Button>
          <Button size="sm" disabled={busy || view.undo_depth === 0} onClick={onUndo}>
            <Undo2 size={14} /> Undo
          </Button>
        </div>
      </div>
      {body}
      {showHistory && <HistoryPopup log={view.run_log} onClose={() => setShowHistory(false)} />}
    </div>
  )
}
