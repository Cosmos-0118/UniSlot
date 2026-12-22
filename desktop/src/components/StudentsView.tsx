import { ArrowRightLeft, Trash2, Undo2 } from 'lucide-react'
import { useState } from 'react'
import { api } from '../api'
import { DAY_NAMES, type Solved, type StudentView, type WorkspaceView } from '../types'
import { Badge, Banner, Button, Card, Empty, field, Modal, Page, SearchBox } from './ui'

const LIMIT = 200

type Edit = { kind: 'fix' | 'drop'; code: string }

function EditDialog({ view, student, edit, busy, onClose, onApply }: {
  view: WorkspaceView
  student: StudentView
  edit: Edit
  busy: boolean
  onClose: () => void
  onApply: (action: () => Promise<Solved>) => void
}) {
  const [to, setTo] = useState('')
  const [title, setTitle] = useState('')
  const [faculty, setFaculty] = useState('')
  const code = to.replace(/\s+/g, '').toUpperCase()
  const target = view.courses.find((c) => c.code === code)
  const register = student.register_number

  if (edit.kind === 'drop') {
    return (
      <Modal title={`Drop ${edit.code}`} onClose={onClose}>
        <p className="mt-0">
          Remove <strong>{edit.code}</strong> from {student.name} ({register})? No other student is affected. You can undo
          this.
        </p>
        <div className="flex justify-end gap-2">
          <Button onClick={onClose}>Cancel</Button>
          <Button variant="danger" disabled={busy} onClick={() => onApply(() => api.dropCourse(register, edit.code))}>
            Drop course
          </Button>
        </div>
      </Modal>
    )
  }
  return (
    <Modal title={`Fix course for ${student.name}`} onClose={onClose}>
      <form
        className="space-y-3"
        onSubmit={(e) => {
          e.preventDefault()
          onApply(() =>
            api.fixCourse({ register, from: edit.code, to: code, toTitle: title || undefined, toFaculty: faculty || undefined }),
          )
        }}
      >
        <p className="m-0 text-muted">
          Replace the wrong course <strong className="text-ink">{edit.code}</strong> with the correct one. Published
          weekdays do not change.
        </p>
        <label className="block">
          <span className="font-semibold">Correct course code</span>
          <input className={`mt-1 w-full ${field}`} list="course-codes" value={to} onChange={(e) => setTo(e.target.value)} autoFocus required />
          <datalist id="course-codes">
            {view.courses.map((c) => (
              <option key={c.code} value={c.code}>
                {c.title}
              </option>
            ))}
          </datalist>
        </label>
        {code && target && <Banner tone="accent">{target.title} · {target.students} students</Banner>}
        {code && !target && (
          <>
            <Banner tone="warn">{code} is not on this timetable. It will be added and given a weekday.</Banner>
            <label className="block">
              <span className="font-semibold">Course title</span>
              <input className={`mt-1 w-full ${field}`} value={title} onChange={(e) => setTitle(e.target.value)} required />
            </label>
            <label className="block">
              <span className="font-semibold">Faculty</span> <span className="text-muted">(optional)</span>
              <input className={`mt-1 w-full ${field}`} value={faculty} onChange={(e) => setFaculty(e.target.value)} />
            </label>
          </>
        )}
        <div className="flex justify-end gap-2">
          <Button onClick={onClose}>Cancel</Button>
          <Button type="submit" variant="primary" disabled={busy || !code}>
            Apply fix
          </Button>
        </div>
      </form>
    </Modal>
  )
}

export function StudentsView({ view, busy, onApply, onUndo }: {
  view: WorkspaceView
  busy: boolean
  onApply: (action: () => Promise<Solved>) => Promise<boolean>
  onUndo: () => void
}) {
  const [query, setQuery] = useState('')
  const [selected, setSelected] = useState('')
  const [edit, setEdit] = useState<Edit | null>(null)
  const q = query.trim().toLowerCase()
  const matches = view.students.filter(
    (s) => !q || `${s.register_number} ${s.name} ${s.program}`.toLowerCase().includes(q),
  )
  const student = view.students.find((s) => s.register_number === selected)

  return (
    <Page
      title="Students"
      subtitle="Look up a student, or correct one registration without re-solving."
      actions={
        <Button disabled={busy || view.undo_depth === 0} onClick={onUndo}>
          <Undo2 size={16} /> Undo
        </Button>
      }
    >
      <div className="grid h-full min-h-0 grid-cols-[minmax(16rem,22rem)_1fr] gap-4">
        <div className="flex min-h-0 flex-col gap-2">
          <div className="flex">
            <SearchBox value={query} onChange={setQuery} placeholder="Register number or name" />
          </div>
          <ul className="m-0 min-h-0 flex-1 list-none overflow-auto rounded-lg border border-line bg-surface p-0">
            {matches.slice(0, LIMIT).map((s) => (
              <li key={s.register_number}>
                <button
                  type="button"
                  className={`flex w-full items-center justify-between gap-2 border-b border-line px-3 py-2 text-left hover:bg-raised ${
                    s.register_number === selected ? 'bg-accent-soft' : ''
                  }`}
                  onClick={() => setSelected(s.register_number)}
                >
                  <span className="min-w-0">
                    <span className="block truncate font-medium">{s.name}</span>
                    <span className="block text-xs text-muted tabular-nums">{s.register_number}</span>
                  </span>
                  {s.red && <Badge tone="bad">Clash</Badge>}
                </button>
              </li>
            ))}
            {matches.length > LIMIT && (
              <li className="px-3 py-2 text-muted">{matches.length - LIMIT} more. Type to narrow the list.</li>
            )}
            {matches.length === 0 && <li className="px-3 py-2 text-muted">No student matches.</li>}
          </ul>
        </div>
        <div className="min-h-0 overflow-auto">
          {!student ? (
            <Empty title="Choose a student" />
          ) : (
            <Card>
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div>
                  <h2 className="m-0 text-lg font-semibold">{student.name}</h2>
                  <div className="text-muted">
                    {student.register_number} · {student.program}
                    {student.email && ` · ${student.email}`}
                  </div>
                </div>
                <Badge tone={student.red ? 'bad' : 'good'}>{student.red ? 'Has a clash' : 'Clash-free'}</Badge>
              </div>
              <ul className="mt-4 list-none space-y-2 p-0">
                {[...student.courses]
                  .sort((a, b) => (a.day ?? 9) - (b.day ?? 9))
                  .map((c) => (
                    <li key={c.code} className={`flex flex-wrap items-center gap-3 rounded-md border border-line p-3 ${c.clash ? 'bg-bad-soft' : ''}`}>
                      <span className="w-24 font-semibold">{c.day === null ? '—' : DAY_NAMES[c.day]}</span>
                      <span className="min-w-48 flex-1">
                        <span className="font-semibold">{c.code}</span> {c.title}
                        <span className="block text-xs text-muted">{c.section_id || 'No seat assigned'}</span>
                      </span>
                      <Button disabled={busy} onClick={() => setEdit({ kind: 'fix', code: c.code })}>
                        <ArrowRightLeft size={14} /> Fix course
                      </Button>
                      <Button variant="danger" disabled={busy} onClick={() => setEdit({ kind: 'drop', code: c.code })}>
                        <Trash2 size={14} /> Drop
                      </Button>
                    </li>
                  ))}
              </ul>
            </Card>
          )}
        </div>
      </div>
      {edit && student && (
        <EditDialog
          view={view}
          student={student}
          edit={edit}
          busy={busy}
          onClose={() => setEdit(null)}
          onApply={async (action) => {
            if (await onApply(action)) setEdit(null)
          }}
        />
      )}
    </Page>
  )
}
