import { CalendarDays, Check, ChevronDown, ChevronUp } from 'lucide-react'
import { Fragment, useDeferredValue, useEffect, useMemo, useRef, useState } from 'react'
import { DAY_NAMES, type ScheduleRow, type WorkspaceView } from '../types'
import { DisciplineIcon, hue } from './discipline'
import { SectionPopup } from './SectionPopup'
import { Empty, SearchBox } from './ui'

type Sort = { by: 'students' | 'course'; asc: boolean }

const programsOf = (row: ScheduleRow) => row.programs.split(', ').filter(Boolean)

// Hues for the `.hue` class in styles.css, one per day.
const DAY_HUES = [255, 150, 310, 70, 205, 15]

function ProgramMenu({ value, options, onChange }: {
  value: string
  options: string[]
  onChange: (v: string) => void
}) {
  const [open, setOpen] = useState(false)
  const root = useRef<HTMLDivElement>(null)

  useEffect(() => {
    if (!open) return
    const outside = (e: PointerEvent) => {
      if (!root.current?.contains(e.target as Node)) setOpen(false)
    }
    const escape = (e: KeyboardEvent) => e.key === 'Escape' && setOpen(false)
    document.addEventListener('pointerdown', outside)
    document.addEventListener('keydown', escape)
    return () => {
      document.removeEventListener('pointerdown', outside)
      document.removeEventListener('keydown', escape)
    }
  }, [open])

  return (
    <div ref={root} className="relative">
      <button
        type="button"
        aria-expanded={open}
        onClick={() => setOpen(!open)}
        className={`flex w-56 items-center justify-between gap-2 rounded-lg border bg-surface py-1 pr-2.5 pl-3 text-[13px] transition-colors ${value ? 'border-accent text-accent' : 'border-line text-ink hover:border-muted'}`}
      >
        <span className="truncate leading-5">{value || 'All programs'}</span>
        <ChevronDown size={14} className="shrink-0 text-muted" />
      </button>
      {open && (
        <ul className="absolute top-full left-0 z-20 m-0 mt-1.5 max-h-80 w-64 list-none overflow-y-auto rounded-xl border border-line bg-surface p-1.5 shadow-2xl">
          {['', ...options].map((option) => (
            <li key={option}>
              <button
                type="button"
                onClick={() => {
                  onChange(option)
                  setOpen(false)
                }}
                className="flex w-full items-center justify-between gap-2 rounded-lg px-2.5 py-1.5 text-left hover:bg-raised"
              >
                <span className="truncate">{option || 'All programs'}</span>
                {option === value && <Check size={15} className="shrink-0 text-accent" />}
              </button>
            </li>
          ))}
        </ul>
      )}
    </div>
  )
}

export function TimetableView({ view }: { view: WorkspaceView }) {
  const [query, setQuery] = useState('')
  const [program, setProgram] = useState('')
  const [chosenDay, setDay] = useState<number | null>(0)
  const [sort, setSort] = useState<Sort>({ by: 'students', asc: false })
  const [openId, setOpenId] = useState<string | null>(null)
  const opened = view.schedule.find((r) => r.section_id === openId)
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

  const tabs = [
    ...days.map(({ name, day }) => ({ name, value: day as number | null, count: matches.filter((r) => r.day === day).length })),
    { name: 'All week', value: null, count: matches.length },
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
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex flex-wrap items-center gap-2">
          <div className="flex w-80">
            <SearchBox value={query} onChange={setQuery} placeholder="Search course, title or faculty" />
          </div>
          <ProgramMenu value={program} options={programs} onChange={setProgram} />
        </div>
        <span className="text-xs text-muted tabular-nums">
          {rows.length.toLocaleString()} section{rows.length === 1 ? '' : 's'}
        </span>
      </div>

      <div className="mt-2.5 flex gap-1 px-4">
        {tabs.map((tab) => (
          <button
            key={tab.name}
            type="button"
            aria-pressed={day === tab.value}
            onClick={() => setDay(tab.value)}
            style={hue(tab.value === null ? 0 : DAY_HUES[tab.value])}
            className={`day-tab hue relative flex min-w-0 flex-1 items-center justify-center gap-2 rounded-t-xl px-3 py-2.5 transition-colors ${day === tab.value ? 'bg-surface text-ink' : 'text-muted hover:bg-raised hover:text-ink'}`}
          >
            {day === tab.value && (
              <span className={`absolute inset-x-4 top-0 h-[3px] rounded-b-full ${tab.value === null ? 'bg-accent' : 'bg-(--tone)'}`} />
            )}
            <span className="truncate font-semibold">{tab.name}</span>
            <span className={`text-xs font-semibold tabular-nums ${tab.value === null ? '' : 'text-(--tone-ink)'}`}>{tab.count}</span>
          </button>
        ))}
      </div>

      <section className="flex min-h-0 flex-1 flex-col overflow-hidden rounded-2xl bg-surface">
        {rows.length === 0 ? (
          <div className="p-6">
            <Empty title="No section matches">
              {matches.length > 0 ? 'There are matches on other days.' : 'Try a different search or program.'}
            </Empty>
          </div>
        ) : (
          <>
            <div className={`grid gap-4 border-b border-line px-5 py-2.5 text-xs font-semibold text-muted ${columns}`}>
              {heading('course', 'Course')}
              <span>Title</span>
              <span>Program</span>
              {heading('students', 'Students', 'justify-end')}
            </div>
            <ul key={day ?? 'week'} className="m-0 min-h-0 flex-1 list-none overflow-y-auto px-2 pb-2">
              {rows.map((r, index) => {
                const names = programsOf(r)
                const shown = program || names[0]
                const faculty = r.faculty.startsWith('Planning:') ? '' : r.faculty
                const note = [r.split && `Section ${r.section_number}`, faculty].filter(Boolean).join(' · ')
                return (
                  <Fragment key={r.section_id}>
                    {day === null && r.day !== rows[index - 1]?.day && (
                      <li style={hue(DAY_HUES[r.day])} className="hue sticky top-0 z-10 bg-surface pt-2">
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
      {opened && <SectionPopup section={opened} students={view.students} onClose={() => setOpenId(null)} />}
    </div>
  )
}
