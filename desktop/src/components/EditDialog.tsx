import { useState, type ReactNode } from 'react'
import { api } from '../api'
import type { Solved, StudentView, WorkspaceView } from '../types'
import { CourseSearch } from './CourseSearch'
import { Button, field, Modal } from './ui'

/** `code` is the course being changed or dropped; removing a student has none. */
export type Edit = { kind: 'fix' | 'drop'; code: string } | { kind: 'remove'; code?: undefined }

export function EditDialog({ view, student, edit, busy, onClose, onApply }: {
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
  const [changeName, setChangeName] = useState('')
  const code = to.replace(/\s+/g, '').toUpperCase()
  const target = view.courses.find((c) => c.code === code)
  const register = student.register_number

  const text = {
    fix: { heading: 'Change course', submit: 'Change course', fallback: `Course change for ${student.name}` },
    drop: { heading: `Drop ${edit.code}?`, submit: 'Drop course', fallback: `${edit.code} dropped for ${student.name}` },
    remove: {
      heading: 'Remove student?',
      submit: 'Remove student',
      fallback: `${student.name} removed`,
    },
  }[edit.kind]

  const submit = () => {
    const name = changeName.trim() || text.fallback
    onApply(() => {
      if (edit.kind === 'remove') return api.removeStudent(register, name)
      if (edit.kind === 'drop') return api.dropCourse(register, edit.code, name)
      return api.fixCourse({
        register,
        from: edit.code,
        to: code,
        toTitle: title || undefined,
        toFaculty: faculty || undefined,
        name,
      })
    })
  }

  // The courses this touches: the one being changed or dropped, or all of a removed student's.
  const affected = student.courses.filter((c) => edit.kind === 'remove' || c.code === edit.code)

  return (
    <Modal title={text.heading} facts={`${student.name} · ${register}`} popout={edit.kind === 'fix'} onClose={onClose}>
      <form
        className="space-y-4"
        onSubmit={(e) => {
          e.preventDefault()
          submit()
        }}
      >
        <Group label={edit.kind === 'fix' ? 'Current course' : affected.length === 1 ? 'Course' : 'Courses'}>
          <ul className="m-0 max-h-48 list-none overflow-y-auto rounded-lg bg-raised px-3 py-0.5">
            {affected.map((c) => (
              <li key={c.code} className="flex h-9 items-center gap-3">
                <span className="w-24 shrink-0 font-semibold tabular-nums">{c.code}</span>
                <span className="truncate text-muted" title={c.title}>{c.title}</span>
              </li>
            ))}
          </ul>
        </Group>

        {edit.kind === 'fix' && (
          <Group label="Correct course">
            <CourseSearch courses={view.courses} exclude={edit.code} value={to} onChange={setTo} />
            {target && <p className="m-0 mt-1 truncate text-xs text-muted" title={target.title}>{target.title}</p>}
            {code && !target && <p className="m-0 mt-1 text-xs text-warn">New course. It gets its own weekday.</p>}
          </Group>
        )}

        {edit.kind === 'fix' && code && !target && (
          <div className="grid grid-cols-2 gap-3">
            <Group label="Course title">
              <input aria-label="Course title" className={`w-full ${field}`} value={title} onChange={(e) => setTitle(e.target.value)} required />
            </Group>
            <Group label="Faculty (optional)">
              <input aria-label="Faculty" className={`w-full ${field}`} value={faculty} onChange={(e) => setFaculty(e.target.value)} />
            </Group>
          </div>
        )}

        <Group label="Name in History (optional)">
          <input aria-label="Name in History" className={`w-full ${field}`} placeholder={text.fallback} value={changeName} onChange={(e) => setChangeName(e.target.value)} autoFocus={edit.kind !== 'fix'} />
        </Group>

        <div className="flex justify-end gap-2">
          <Button onClick={onClose}>Cancel</Button>
          <Button type="submit" variant={edit.kind === 'fix' ? 'primary' : 'danger'} disabled={busy || (edit.kind === 'fix' && !code)}>
            {text.submit}
          </Button>
        </div>
      </form>
    </Modal>
  )
}

function Group({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div className="min-w-0">
      <div className="mb-1.5 text-xs font-semibold text-muted">{label}</div>
      {children}
    </div>
  )
}
