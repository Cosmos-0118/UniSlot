import { useDeferredValue, useMemo, useState } from 'react'
import { DAY_NAMES, type ScheduleRow, type WorkspaceView } from '../types'
import { Badge, Empty, field, Page, SearchBox } from './ui'

const dayFill = (day: number) => ({ background: `var(--day-${day})` })

function LaneCard({ row }: { row: ScheduleRow }) {
  return (
    <article className="rounded-md border border-line bg-surface p-2.5" title={row.faculty}>
      <div className="flex items-center justify-between gap-2">
        <span className="font-semibold">
          {row.course_code}
          {row.split && <span className="text-muted"> · S{row.section_number}</span>}
        </span>
        <span className="text-xs text-muted tabular-nums">{row.students} students</span>
      </div>
      <div className="line-clamp-2 text-xs">{row.course_title}</div>
      <div className="mt-1 truncate text-xs text-muted">{row.programs}</div>
      {row.faculty && !row.faculty.startsWith('Planning:') && (
        <div className="truncate text-xs text-muted">{row.faculty}</div>
      )}
    </article>
  )
}

export function TimetableView({ view }: { view: WorkspaceView }) {
  const [query, setQuery] = useState('')
  const [program, setProgram] = useState('')
  const [onlyDay, setOnlyDay] = useState('')
  const deferred = useDeferredValue(query.trim().toLowerCase())

  const programs = useMemo(
    () => [...new Set(view.schedule.flatMap((r) => r.programs.split(', ').filter(Boolean)))].sort(),
    [view.schedule],
  )
  const rows = useMemo(
    () =>
      view.schedule.filter(
        (r) =>
          (!program || r.programs.split(', ').includes(program)) &&
          (!deferred || `${r.course_code} ${r.course_title} ${r.faculty} ${r.programs}`.toLowerCase().includes(deferred)),
      ),
    [view.schedule, program, deferred],
  )
  const days = DAY_NAMES.map((name, day) => ({ name, day })).filter(
    ({ day }) => (day < 5 || view.saturday_open) && (!onlyDay || day === Number(onlyDay)),
  )

  return (
    <Page title="Timetable" subtitle={`Evening session 5:00 – 7:00 PM · ${rows.length} of ${view.schedule.length} sections`}>
      <div className="flex h-full min-h-0 flex-col gap-3">
        <div className="flex flex-wrap gap-2">
          <SearchBox value={query} onChange={setQuery} placeholder="Search course, title or faculty" />
          <select className={field} value={program} onChange={(e) => setProgram(e.target.value)} aria-label="Program">
            <option value="">All programs</option>
            {programs.map((p) => (
              <option key={p}>{p}</option>
            ))}
          </select>
          <select className={field} value={onlyDay} onChange={(e) => setOnlyDay(e.target.value)} aria-label="Day">
            <option value="">All days</option>
            {DAY_NAMES.map((name, day) =>
              day < 5 || view.saturday_open ? (
                <option key={name} value={day}>
                  {name}
                </option>
              ) : null,
            )}
          </select>
        </div>
        {rows.length === 0 ? (
          <Empty title="No section matches these filters" />
        ) : (
          <div className="flex min-h-0 flex-1 gap-3 overflow-x-auto pb-1">
            {days.map(({ name, day }) => {
              const list = rows.filter((r) => r.day === day)
              return (
                <section
                  key={name}
                  className={`flex min-h-0 flex-col rounded-lg border border-line ${onlyDay ? 'flex-1' : 'min-w-52 flex-1'}`}
                  style={dayFill(day)}
                >
                  <header className="flex items-center justify-between px-3 py-2 font-semibold">
                    {name}
                    <Badge>{list.length}</Badge>
                  </header>
                  <div
                    className={`min-h-0 flex-1 overflow-y-auto px-2 pb-2 ${
                      onlyDay ? 'grid auto-rows-min grid-cols-[repeat(auto-fill,minmax(14rem,1fr))] gap-2' : 'space-y-2'
                    }`}
                  >
                    {list.map((r) => (
                      <LaneCard key={r.section_id} row={r} />
                    ))}
                  </div>
                </section>
              )
            })}
          </div>
        )}
      </div>
    </Page>
  )
}
