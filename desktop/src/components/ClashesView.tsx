import { useState } from 'react'
import { DAY_NAMES, type ClashStudent, type WorkspaceView } from '../types'
import { Badge, DataTable, Empty, Page, SearchBox, Stat, Tabs } from './ui'

type Tab = 'students' | 'program' | 'day' | 'course'

function StudentTable({ list }: { list: ClashStudent[] }) {
  return (
    <DataTable
      headers={['Register No.', 'Student', 'Program', 'Courses', 'Clash']}
      rows={list.map((c) => ({
        key: c.register_number,
        cells: [
          <span className="tabular-nums">{c.register_number}</span>,
          c.name,
          c.program,
          c.courses.length,
          <div className="flex flex-col gap-1">
            {c.clashes.map((d) => (
              <span key={d.day}>
                <Badge tone="bad">{DAY_NAMES[d.day]}</Badge> {d.courses.join(' + ')}
              </span>
            ))}
          </div>,
        ],
      }))}
    />
  )
}

function Group({ title, note, list }: { title: string; note: string; list: ClashStudent[] }) {
  if (!list.length) return null
  return (
    <section className="space-y-2">
      <h2 className="m-0 flex items-center gap-2 text-base font-semibold">
        {title} <Badge>{list.length}</Badge>
      </h2>
      <p className="m-0 text-muted">{note}</p>
      <StudentTable list={list} />
    </section>
  )
}

export function ClashesView({ view }: { view: WorkspaceView }) {
  const [tab, setTab] = useState<Tab>('students')
  const [query, setQuery] = useState('')
  const q = query.trim().toLowerCase()
  const clashes = view.clashes.filter(
    (c) => !q || `${c.register_number} ${c.name} ${c.program} ${c.courses.join(' ')}`.toLowerCase().includes(q),
  )
  const unavoidable = view.metrics.unavoidable_red
  const days = view.saturday_open ? 6 : 5

  const programs = new Map<string, ClashStudent[]>()
  for (const c of clashes) programs.set(c.program, [...(programs.get(c.program) ?? []), c])

  return (
    <Page title="Clashes" subtitle="Students with two or more courses on the same weekday.">
      <div className="space-y-4">
        <div className="grid grid-cols-3 gap-3">
          <Stat label="Students with a clash" value={view.metrics.red_students} tone={view.metrics.red_students ? 'bad' : 'good'} />
          <Stat
            label="Mathematically unavoidable"
            value={unavoidable}
            tone={unavoidable ? 'warn' : 'good'}
            hint={`Cannot fit on separate days (more than ${days} courses, or restricted days)`}
          />
          <Stat
            label="Minimised clashes"
            value={view.metrics.red_students - unavoidable}
            hint="Forced by other students' course combinations"
          />
        </div>
        {view.metrics.red_students === 0 ? (
          <Empty title="Every student has a clash-free timetable" />
        ) : (
          <>
            <div className="flex flex-wrap gap-2">
              <Tabs
                value={tab}
                onChange={setTab}
                options={[
                  { id: 'students', label: 'Students' },
                  { id: 'program', label: 'By program' },
                  { id: 'day', label: 'By day' },
                  { id: 'course', label: 'By course' },
                ]}
              />
              <SearchBox value={query} onChange={setQuery} placeholder="Search student, program or course" />
            </div>
            {tab === 'students' && (
              <div className="space-y-6">
                <Group
                  title="Minimised clashes"
                  note="These students could be clash-free alone, but moving their courses would affect more students."
                  list={clashes.filter((c) => !c.unavoidable)}
                />
                <Group
                  title="Mathematically unavoidable"
                  note={`Their courses cannot all be on different weekdays. Dropping a course or using Saturday are the only remedies.`}
                  list={clashes.filter((c) => c.unavoidable)}
                />
              </div>
            )}
            {tab === 'program' &&
              [...programs.entries()]
                .sort((a, b) => b[1].length - a[1].length)
                .map(([program, list]) => <Group key={program} title={program} note="" list={list} />)}
            {tab === 'day' &&
              DAY_NAMES.map((name, day) => (
                <Group
                  key={name}
                  title={name}
                  note=""
                  list={clashes
                    .filter((c) => c.clashes.some((d) => d.day === day))
                    .map((c) => ({ ...c, clashes: c.clashes.filter((d) => d.day === day) }))}
                />
              ))}
            {tab === 'course' && (
              <DataTable
                headers={['Course A', 'Course B', 'Day', 'Students affected']}
                rows={view.course_pairs
                  .filter((p) => !q || `${p.a} ${p.b}`.toLowerCase().includes(q))
                  .map((p) => ({ key: `${p.a}-${p.b}`, cells: [p.a, p.b, DAY_NAMES[p.day], p.students] }))}
              />
            )}
          </>
        )}
      </div>
    </Page>
  )
}
