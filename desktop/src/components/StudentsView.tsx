import { ArrowRightLeft, Trash2, Undo2, UserMinus } from 'lucide-react'
import { useDeferredValue, useMemo, useState } from 'react'
import { EditDialog, type Edit } from './EditDialog'
import { type Solved, type WorkspaceView } from '../types'
import { DisciplineIcon } from './discipline'
import { Dropdown } from './Dropdown'
import { head, row, Week } from './list'
import { StudentPopup } from './StudentPopup'
import { Button, Empty, SearchBox } from './ui'

const PAGE = 200
const columns = 'grid-cols-[minmax(0,1fr)_minmax(0,16rem)_10.5rem_minmax(0,1fr)]'

type Status = 'all' | 'clash' | 'free'

export function StudentsView({ view, busy, onApply, onUndo }: {
  view: WorkspaceView
  busy: boolean
  onApply: (action: () => Promise<Solved>) => Promise<boolean>
  onUndo: () => void
}) {
  const [query, setQuery] = useState('')
  const [program, setProgram] = useState('')
  const [status, setStatus] = useState<Status>('all')
  const [limit, setLimit] = useState(PAGE)
  const [selected, setSelected] = useState('')
  const [edit, setEdit] = useState<Edit | null>(null)
  const q = useDeferredValue(query.trim().toLowerCase())

  const weekLength = view.saturday_open ? 6 : 5
  const programs = useMemo(() => [...new Set(view.students.map((s) => s.program))].sort(), [view.students])
  // Search and programme narrow the list; the status buttons then count what is left.
  const found = useMemo(
    () =>
      view.students.filter(
        (s) =>
          (!program || s.program === program) &&
          (!q ||
            `${s.register_number} ${s.name} ${s.program} ${s.courses.map((c) => c.code).join(' ')}`.toLowerCase().includes(q)),
      ),
    [view.students, program, q],
  )
  const clashing = found.filter((s) => s.red).length
  const matches = found.filter((s) => status === 'all' || s.red === (status === 'clash'))
  const student = view.students.find((s) => s.register_number === selected)

  return (
    <div className="flex h-full min-h-0 flex-col px-5 pt-3 pb-4">
      <div className="flex flex-wrap items-center gap-2">
        <div className="flex w-80">
          <SearchBox value={query} onChange={setQuery} placeholder="Search name, register number or course" />
        </div>
        <Dropdown
          label="Clash status"
          value={status}
          onChange={setStatus}
          options={[
            { value: 'all', label: 'All students', count: found.length },
            { value: 'clash', label: 'With a clash', count: clashing, tone: 15 },
            { value: 'free', label: 'Clash-free', count: found.length - clashing, tone: 150 },
          ]}
        />
        <Dropdown label="Program" value={program} options={[{ value: '', label: 'All programs' }, ...programs.map((p) => ({ value: p, label: p }))]} onChange={setProgram} />
        <Button size="sm" className="ml-auto" disabled={busy || view.undo_depth === 0} onClick={onUndo} title="Undo last change">
          <Undo2 size={14} /> Undo
        </Button>
      </div>

      <div className="h-2" />

      {matches.length === 0 ? (
        <div className="pt-4">
          <Empty title="No student matches">Try a different search or filter.</Empty>
        </div>
      ) : (
        <>
          <div className={`${head} ${columns}`}>
            <span>Student</span>
            <span>Program</span>
            <span>Week</span>
            <span>Courses</span>
          </div>
          <ul className="m-0 min-h-0 flex-1 list-none overflow-y-auto p-0">
            {matches.slice(0, limit).map((s) => (
              <li key={s.register_number}>
                <button type="button" onClick={() => setSelected(s.register_number)} className={`${row} ${columns}`}>
                  <span className="flex min-w-0 items-baseline gap-3">
                    <span className="truncate font-semibold">{s.name}</span>
                    <span className="shrink-0 text-xs text-muted tabular-nums">{s.register_number}</span>
                  </span>
                  <span className="flex min-w-0 items-center gap-2" title={s.program}>
                    <DisciplineIcon program={s.program} />
                    <span className="truncate">{s.program}</span>
                  </span>
                  <Week
                    length={weekLength}
                    clash={new Set(s.courses.flatMap((c) => (c.clash ? (c.day ?? []) : [])))}
                    busy={new Set(s.courses.flatMap((c) => c.day ?? []))}
                  />
                  <span className="truncate text-xs tabular-nums">
                    {s.courses.map((c) => (
                      <span key={c.code} className={`mr-3 ${c.clash ? 'font-semibold text-bad' : 'text-muted'}`}>
                        {c.code}
                      </span>
                    ))}
                  </span>
                </button>
              </li>
            ))}
            {matches.length > limit && (
              <li className="flex justify-center py-3">
                <Button size="sm" onClick={() => setLimit(limit + PAGE)}>
                  Show more ({matches.length - limit} left)
                </Button>
              </li>
            )}
          </ul>
        </>
      )}

      {/* The edit dialog takes the popup's place, and the popup returns when it closes. */}
      {student && !edit && (
        <StudentPopup
          student={student}
          courses={student.courses}
          onClose={() => setSelected('')}
          footer={
            <Button size="sm" variant="danger" className="ml-auto" disabled={busy} onClick={() => setEdit({ kind: 'remove' })}>
              <UserMinus size={14} /> Remove student
            </Button>
          }
          actions={(c) => (
            <span className="flex shrink-0 gap-1">
              <Button size="sm" variant="ghost" disabled={busy} onClick={() => setEdit({ kind: 'fix', code: c.code })}>
                <ArrowRightLeft size={13} /> Change
              </Button>
              <Button size="sm" variant="ghost" disabled={busy} onClick={() => setEdit({ kind: 'drop', code: c.code })}>
                <Trash2 size={13} /> Drop
              </Button>
            </span>
          )}
        />
      )}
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
    </div>
  )
}
