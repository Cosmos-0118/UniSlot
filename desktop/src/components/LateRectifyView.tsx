import { ArrowRight, FileSpreadsheet, GitBranch, Undo2 } from 'lucide-react'
import { useEffect, useState } from 'react'
import type { ChangePreview, HistoryEntry, LatePreview, OnFull, Preview, WorkspaceView } from '../types'
import { Dropdown } from './Dropdown'
import { IssueBrowser } from './IssueBrowser'
import { Banner, Button, field } from './ui'
import { VersionPicker } from './VersionPicker'

export type ChangeMode = 'late' | 'rectify'

export type Pending =
  | { mode: 'late'; preview: Preview<LatePreview> }
  | { mode: 'rectify'; preview: Preview<ChangePreview> }

const MODES: { id: ChangeMode; label: string; title: string; text: string; example: string }[] = [
  { id: 'late', label: 'Late enrollment', title: 'Add late registrations to your timetable', text: 'Drop an Excel file with just the new rows.', example: 'e.g. Late enrollment batch 3' },
  { id: 'rectify', label: 'Rectification', title: 'Apply corrections to your timetable', text: 'Drop the complete corrected workbook.', example: 'e.g. Corrected course codes' },
]

const STRATEGIES: { value: OnFull; label: string; tip: string }[] = [
  { value: 'new_section', label: 'Open a new section', tip: 'Adds a section on the same weekday. Recommended.' },
  { value: 'fit', label: 'Seat over capacity', tip: 'Keeps the existing sections and records a capacity waiver.' },
  { value: 'park', label: 'Leave unseated', tip: 'Records the registration for staff to resolve later.' },
]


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

export function LateRectifyView({ view, entries, baseId, mode, pending, busy, dragging, onBase, onMode, onChoose, onCancel, onApplyLate, onApplyRectify, onUndo, onShowTimetable, onShowHistory }: {
  view: WorkspaceView
  entries: HistoryEntry[]
  /** The version the file is applied to. */
  baseId: string | null
  mode: ChangeMode
  pending: Pending | null
  busy: boolean
  dragging: boolean
  onBase: (id: string) => void
  onMode: (m: ChangeMode) => void
  onChoose: () => void
  onCancel: () => void
  onApplyLate: (strategy: OnFull, name: string) => void
  onApplyRectify: (name: string) => void
  onUndo: () => void
  onShowTimetable: () => void
  onShowHistory: () => void
}) {
  const [strategy, setStrategy] = useState<OnFull>('new_section')
  const [name, setName] = useState('')
  const current = pending?.mode === mode ? pending : null
  const info = MODES.find((m) => m.id === mode)!
  const data = current?.preview.data
  const base = entries.find((e) => e.id === baseId)
  const latest = entries.at(-1)

  // A name belongs to one previewed file; switching its base keeps it.
  useEffect(() => {
    if (!pending) setName('')
  }, [pending])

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
    const { students, courses, registrations, id } = current.preview.base
    const added = late?.new_courses ?? fix!.new_courses
    // Never apply to a base other than the one on screen.
    const ready = !busy && !nothing && name.trim() !== '' && id === baseId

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

          <form
            className="mt-8"
            onSubmit={(e) => {
              e.preventDefault()
              if (!ready) return
              if (late) onApplyLate(strategy, name.trim())
              else onApplyRectify(name.trim())
            }}
          >
            {!nothing && (
              <label className="block text-left">
                <span className="font-semibold">Name this change</span>
                <input className={`mt-1 w-full ${field}`} placeholder={info.example} value={name} onChange={(e) => setName(e.target.value)} required />
              </label>
            )}
            <div className="mt-4 flex justify-center gap-2">
              <Button onClick={onCancel}>Cancel</Button>
              <Button type="submit" variant="primary" disabled={!ready}>
                {busy ? 'Working\u2026' : 'Apply to timetable'}
              </Button>
            </div>
          </form>
        </div>
      </div>
    )
  } else {
    const elsewhere = baseId !== view.active_history_id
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
            {base
              ? `Base: #${base.version} \u00b7 ${base.name} (${base.metrics_after.students} students, ${base.metrics_after.courses} courses)`
              : `Current timetable: ${view.students.length} students, ${view.courses.length} courses`}
            {' \u00b7 '}
            {/* The timetable screen shows the active version, so another base is looked up in History. */}
            <button type="button" onClick={elsewhere ? onShowHistory : onShowTimetable} className="font-semibold text-accent hover:underline">
              {elsewhere ? 'View history' : 'View timetable'}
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
        <VersionPicker entries={entries} value={baseId} activeId={view.active_history_id} disabled={busy} onChange={onBase} />
        {base && latest && base.id !== latest.id && (
          <span className="flex items-center gap-1.5 text-xs text-accent">
            <GitBranch size={13} /> Branching from #{base.version}
          </span>
        )}
        <Button size="sm" className="ml-auto" disabled={busy || view.undo_depth === 0} onClick={onUndo}>
          <Undo2 size={14} /> Undo
        </Button>
      </div>
      {body}
    </div>
  )
}
