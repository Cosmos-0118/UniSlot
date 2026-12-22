import { ArrowRightLeft, CalendarDays, ChevronDown, ChevronUp, Trash2 } from 'lucide-react'
import { Fragment, useDeferredValue, useMemo, useState } from 'react'
import { DAY_NAMES, type ScheduleRow, type Solved, type WorkspaceView } from '../types'
import { Dropdown } from './Dropdown'
import { EditDialog, type Edit } from './EditDialog'
import { DAY_HUES, DisciplineIcon, hue } from './discipline'
import { SectionPopup } from './SectionPopup'
import { Button, Empty, SearchBox } from './ui'

type Sort = { by: 'students' | 'course'; asc: boolean }

const programsOf = (row: ScheduleRow) => row.programs.split(', ').filter(Boolean)

export function TimetableView({ view, busy, onApply }: {
  view: WorkspaceView
  busy: boolean
  onApply: (action: () => Promise<Solved>) => Promise<boolean>
}) {
  const [edit, setEdit] = useState<(Edit & { register: string }) | null>(null)
  const [query, setQuery] = useState('')
  const [program, setProgram] = useState('')
  const [chosenDay, setDay] = useState<number | null>(0)
  const [sort, setSort] = useState<Sort>({ by: 'students', asc: false })
  const [openId, setOpenId] = useState<string | null>(null)
  const opened = view.schedule.find((r) => r.section_id === openId)
  const editing = view.students.find((s) => s.register_number === edit?.register)
  const deferred = useDeferredValue(query.trim().toLowerCase())

  const days = DAY_NAMES.map((name, day) => ({ name, day })).filter(({ day }) => day < 5 || view.saturday_open)
  // A newly solved timetable may no longer have a Saturday.
  const day = chosenDay === 5 && !view.saturday_open ? 0 : chosenDay

  const programs = useMemo(() => [...new Set(view.schedule.flatMap(programsOf))].sort(), [view.schedule])
  const largest = useMemo(() => view.schedule.reduce((max, r) => Math.max(max, r.students), 1), [view.schedule])
  const matches = useMemo(
    () =>
      view.schedule.filter(
        (r) =>
          (!program || programsOf(r).includes(program)) &&
          (!deferred || `${r.course_code} ${r.course_title} ${r.faculty} ${r.programs}`.toLowerCase().includes(deferred)),
      ),
    [view.schedule, program, deferred],
  )
  const rows = useMemo(() => {
    const direction = sort.asc ? 1 : -1
    return matches
      .filter((r) => day === null || r.day === day)
      .sort((a, b) => {
        // The whole week is listed under day headings, so days stay together.
        if (a.day !== b.day) return a.day - b.day
        const byCourse = a.course_code.localeCompare(b.course_code) || a.section_number - b.section_number
        return sort.by === 'course' ? byCourse * direction : (a.students - b.students) * direction || byCourse
      })
  }, [matches, day, sort])

  const dayOptions = [
    ...days.map(({ name, day }) => ({ value: day as number | null, label: name, count: matches.filter((r) => r.day === day).length, tone: DAY_HUES[day] })),
    { value: null, label: 'All week', count: matches.length },
  ]
  const columns = 'grid-cols-[7.5rem_minmax(0,1fr)_minmax(0,16rem)_7rem]'

  const heading = (by: Sort['by'], label: string, align = '') => (
    <button
      type="button"
      onClick={() => setSort({ by, asc: sort.by === by ? !sort.asc : by === 'course' })}
      className={`flex items-center gap-1 rounded hover:text-ink ${sort.by === by ? 'text-ink' : ''} ${align}`}
    >
      {label}
      {sort.by === by && (sort.asc ? <ChevronUp size={13} /> : <ChevronDown size={13} />)}
    </button>
  )

  return (
    <div className="flex h-full min-h-0 flex-col px-5 pt-3 pb-4">
      <div className="flex flex-wrap items-center gap-2">
        <div className="flex w-80">
          <SearchBox value={query} onChange={setQuery} placeholder="Search course, title or faculty" />
        </div>
        <Dropdown label="Day" value={day} options={dayOptions} onChange={setDay} />
        <Dropdown label="Program" value={program} options={[{ value: '', label: 'All programs' }, ...programs.map((p) => ({ value: p, label: p }))]} onChange={setProgram} />
      </div>

      <div className="h-2" />

      <section className="flex min-h-0 flex-1 flex-col">
        {rows.length === 0 ? (
          <div className="p-6">
            <Empty title="No section matches">
              {matches.length > 0 ? 'There are matches on other days.' : 'Try a different search or program.'}
            </Empty>
          </div>
        ) : (
          <>
            <div className={`grid gap-4 border-b border-line px-3 py-2.5 text-xs font-semibold text-muted ${columns}`}>
              {heading('course', 'Course')}
              <span>Title</span>
              <span>Program</span>
              {heading('students', 'Students', 'justify-end')}
            </div>
            <ul key={day ?? 'week'} className="m-0 min-h-0 flex-1 list-none overflow-y-auto p-0">
              {rows.map((r, index) => {
                const names = programsOf(r)
                const shown = program || names[0]
                const faculty = r.faculty.startsWith('Planning:') ? '' : r.faculty
                const note = [r.split && `Section ${r.section_number}`, faculty].filter(Boolean).join(' · ')
                return (
                  <Fragment key={r.section_id}>
                    {day === null && r.day !== rows[index - 1]?.day && (
                      <li style={hue(DAY_HUES[r.day])} className="hue sticky top-0 z-10 bg-app pt-2">
                        <div className="flex h-9 items-center gap-2 rounded-lg bg-(--tone-soft) px-3 font-semibold text-(--tone-ink)">
                          <CalendarDays size={15} />
                          {DAY_NAMES[r.day]}
                        </div>
                      </li>
                    )}
                    <li>
                    <button
                      type="button"
                      onClick={() => setOpenId(r.section_id)}
                      className={`grid h-11 w-full items-center gap-4 rounded-lg px-3 text-left hover:bg-raised focus-visible:-outline-offset-2 ${columns}`}
                    >
                      <span className="truncate font-semibold tabular-nums">{r.course_code}</span>
                      <span className="flex min-w-0 items-baseline gap-3">
                        <span className="truncate" title={r.course_title}>
                          {r.course_title}
                        </span>
                        {note && <span className="shrink-0 text-xs text-muted">{note}</span>}
                      </span>
                      <span className="grid min-w-0 grid-cols-[1rem_minmax(0,1fr)_1.75rem] items-center gap-2" title={r.programs}>
                        {shown && (
                          <>
                            <DisciplineIcon program={shown} />
                            <span className="truncate">{shown}</span>
                            <span className="text-right text-xs text-muted tabular-nums">{names.length > 1 && `+${names.length - 1}`}</span>
                          </>
                        )}
                      </span>
                      <span style={hue(DAY_HUES[r.day])} className="hue flex items-center justify-end gap-2.5 tabular-nums">
                        <span className="h-1.5 w-14 overflow-hidden rounded-full bg-raised">
                          <span className="block h-full min-w-1.5 rounded-full bg-(--tone)" style={{ width: `${(r.students / largest) * 100}%` }} />
                        </span>
                        <span className="w-8 text-right">{r.students}</span>
                      </span>
                    </button>
                    </li>
                  </Fragment>
                )
              })}
            </ul>
          </>
        )}
      </section>
      {/* The edit dialog takes the popup's place, and the popup returns when it closes. */}
      {opened && !edit && (
        <SectionPopup
          section={opened}
          students={view.students}
          onClose={() => setOpenId(null)}
          actions={(register) => (
            <>
              <Button size="sm" variant="ghost" disabled={busy} aria-label="Change course" title="Change course" onClick={() => setEdit({ kind: 'fix', code: opened.course_code, register })}>
                <ArrowRightLeft size={13} />
              </Button>
              <Button size="sm" variant="ghost" disabled={busy} aria-label="Drop from this course" title="Drop from this course" onClick={() => setEdit({ kind: 'drop', code: opened.course_code, register })}>
                <Trash2 size={13} />
              </Button>
            </>
          )}
        />
      )}
      {edit && editing && (
        <EditDialog
          view={view}
          student={editing}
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
