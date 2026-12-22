import { FileSpreadsheet, Undo2 } from 'lucide-react'
import { useState } from 'react'
import type { ChangePreview, LatePreview, OnFull, Preview, WorkspaceView } from '../types'
import { DataAudit } from './ImportView'
import { Banner, Button, Card, Stat, Tabs } from './ui'

export type ChangeMode = 'late' | 'rectify'

export type Pending =
  | { mode: 'late'; preview: Preview<LatePreview> }
  | { mode: 'rectify'; preview: Preview<ChangePreview> }

const STRATEGIES: { id: OnFull; label: string; text: string }[] = [
  { id: 'new_section', label: 'Open a new section', text: 'Adds a section on the same weekday. Recommended.' },
  { id: 'fit', label: 'Seat over capacity', text: 'Keeps the existing sections and records a capacity waiver.' },
  { id: 'park', label: 'Leave unseated', text: 'Records the registration for staff to resolve later.' },
]

export function LateRectifyView({ view, mode, pending, busy, onMode, onChoose, onApplyLate, onApplyRectify, onUndo }: {
  view: WorkspaceView
  mode: ChangeMode
  pending: Pending | null
  busy: boolean
  onMode: (m: ChangeMode) => void
  onChoose: () => void
  onApplyLate: (strategy: OnFull) => void
  onApplyRectify: () => void
  onUndo: () => void
}) {
  const [strategy, setStrategy] = useState<OnFull>('new_section')
  const current = pending?.mode === mode ? pending : null

  return (
    <div className="h-full min-h-0 overflow-auto px-5 py-4">
      <div className="space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <Tabs
            value={mode}
            onChange={onMode}
            options={[
              { id: 'late', label: 'Late enrollment' },
              { id: 'rectify', label: 'Rectification' },
            ]}
          />
          <Button size="sm" disabled={busy || view.undo_depth === 0} onClick={onUndo}>
            <Undo2 size={14} /> Undo
          </Button>
        </div>
        <Card className="flex flex-col items-start gap-3">
          <p className="m-0">
            {mode === 'late'
              ? 'Add students who registered late. Only the new rows are needed; a full updated workbook also works. No course changes day.'
              : 'Apply a corrected, complete workbook. Courses already published keep their weekday; only new courses are scheduled.'}
          </p>
          <Button variant="primary" disabled={busy} onClick={onChoose}>
            <FileSpreadsheet size={16} /> {busy ? 'Working…' : '1 · Choose workbook'}
          </Button>
        </Card>

        {current && !current.preview.data.ok && <DataAudit report={current.preview.data} />}

        {current?.mode === 'late' && current.preview.changes && (
          <Card className="flex flex-col items-stretch gap-4 [&>button]:self-start">
            <h2 className="m-0 text-base font-semibold">2 · Review {current.preview.data.file_name}</h2>
            <div className="grid grid-cols-3 gap-3">
              <Stat label="New registrations" value={current.preview.changes.additions} />
              <Stat label="New students" value={current.preview.changes.new_students} />
              <Stat label="New courses" value={current.preview.changes.new_courses.length} />
            </div>
            {current.preview.changes.ignored_removals > 0 && (
              <Banner tone="warn">
                {current.preview.changes.ignored_removals} registration(s) are missing from this file. Late enrollment never
                removes anyone; use Rectification for that.
              </Banner>
            )}
            {current.preview.changes.new_courses.length > 0 && (
              <p className="m-0">New courses that will be given a day: {current.preview.changes.new_courses.join(', ')}</p>
            )}
            {current.preview.changes.full_courses.length > 0 && (
              <fieldset className="m-0 space-y-2 rounded-md border border-line p-3">
                <legend className="px-1 font-semibold">
                  Not enough seats in{' '}
                  {current.preview.changes.full_courses.map((c) => `${c.course_code} (${c.incoming} new, ${c.free_seats} free)`).join(', ')}
                </legend>
                {STRATEGIES.map((s) => (
                  <label key={s.id} className="flex items-start gap-2">
                    <input type="radio" name="strategy" className="mt-1" checked={strategy === s.id} onChange={() => setStrategy(s.id)} />
                    <span>
                      <span className="font-medium">{s.label}</span>
                      <span className="block text-muted">{s.text}</span>
                    </span>
                  </label>
                ))}
              </fieldset>
            )}
            <Button variant="primary" disabled={busy || current.preview.changes.additions === 0} onClick={() => onApplyLate(strategy)}>
              3 · Add {current.preview.changes.additions} registration(s)
            </Button>
          </Card>
        )}

        {current?.mode === 'rectify' && current.preview.changes && (
          <Card className="flex flex-col items-stretch gap-4 [&>button]:self-start">
            <h2 className="m-0 text-base font-semibold">2 · Review {current.preview.data.file_name}</h2>
            <div className="grid grid-cols-3 gap-3">
              <Stat label="Registrations added" value={current.preview.changes.added_registrations} />
              <Stat label="Registrations dropped" value={current.preview.changes.dropped_registrations} />
              <Stat label="Students affected" value={current.preview.changes.changed_students} />
            </div>
            <p className="m-0">
              {current.preview.changes.locked_courses} course(s) keep their weekday.
              {current.preview.changes.new_courses.length > 0 && ` New: ${current.preview.changes.new_courses.join(', ')}.`}
              {current.preview.changes.removed_courses.length > 0 && ` Removed: ${current.preview.changes.removed_courses.join(', ')}.`}
            </p>
            <Button variant="primary" disabled={busy} onClick={onApplyRectify}>
              3 · Apply rectification
            </Button>
          </Card>
        )}

        {view.run_log.length > 0 && (
          <Card>
            <h2 className="mt-0 mb-2 text-base font-semibold">History</h2>
            <ul className="m-0 list-none space-y-1 p-0">
              {[...view.run_log].reverse().map((e) => (
                <li key={e.seq} className="flex flex-wrap gap-x-3">
                  <span className="w-40 text-muted">{new Date(e.at).toLocaleString()}</span>
                  <span className="w-28 font-medium">{e.mode}</span>
                  <span className="text-muted">
                    {e.red_after} student(s) with a clash{e.notes.length > 0 && ` · ${e.notes.join(' ')}`}
                  </span>
                </li>
              ))}
            </ul>
          </Card>
        )}
      </div>
    </div>
  )
}
