import { useDeferredValue, useMemo, useState } from 'react'
import { DAY_NAMES, type CoursePair, type WorkspaceView } from '../types'
import { PairPopup } from './ClashPopups'
import { DAY_HUES, DisciplineIcon, hue } from './discipline'
import { Dropdown } from './Dropdown'
import { head, row, Week } from './list'
import { StudentPopup } from './StudentPopup'
import { Empty, SearchBox } from './ui'

type Mode = 'students' | 'pairs'
type Kind = 'all' | 'other' | 'unavoidable'

const studentColumns = 'grid-cols-[minmax(0,1fr)_minmax(0,14rem)_10.5rem_minmax(0,1fr)]'
const pairColumns = 'grid-cols-[minmax(0,1fr)_minmax(0,1fr)_6.5rem_7rem]'

const pairKey = (p: CoursePair) => `${p.a}|${p.b}|${p.day}`

export function ClashesView({ view }: { view: WorkspaceView }) {
  const [mode, setMode] = useState<Mode>('students')
  const [kind, setKind] = useState<Kind>('all')
  const [day, setDay] = useState<number | null>(null)
  const [program, setProgram] = useState('')
  const [query, setQuery] = useState('')
  const [openStudent, setOpenStudent] = useState<string | null>(null)
  const [openPair, setOpenPair] = useState<string | null>(null)
  const q = useDeferredValue(query.trim().toLowerCase())

  const weekLength = view.saturday_open ? 6 : 5
  const weeks = useMemo(() => new Map(view.students.map((s) => [s.register_number, s.courses])), [view.students])
  const titles = useMemo(() => new Map(view.courses.map((c) => [c.code, c.title])), [view.courses])
  const programs = useMemo(() => [...new Set(view.clashes.map((c) => c.program))].sort(), [view.clashes])

  // Search and programme narrow the list; the kind buttons then count what is left.
  const found = useMemo(
    () =>
      view.clashes.filter(
        (c) =>
          (!program || c.program === program) &&
          (!q || `${c.register_number} ${c.name} ${c.program} ${c.courses.join(' ')}`.toLowerCase().includes(q)),
      ),
    [view.clashes, program, q],
  )
  const students = found
    .filter((c) => kind === 'all' || c.unavoidable === (kind === 'unavoidable'))
    .sort((a, b) => b.clashes.length - a.clashes.length || a.name.localeCompare(b.name))
  const unavoidable = found.filter((c) => c.unavoidable).length

  const foundPairs = view.course_pairs.filter(
    (p) => !q || `${p.a} ${p.b} ${titles.get(p.a)} ${titles.get(p.b)}`.toLowerCase().includes(q),
  )
  const pairs = foundPairs.filter((p) => day === null || p.day === day)
  const largest = view.course_pairs.reduce((max, p) => Math.max(max, p.students), 1)

  const student = view.clashes.find((c) => c.register_number === openStudent)
  const pair = view.course_pairs.find((p) => pairKey(p) === openPair)

  if (view.clashes.length === 0) {
    return (
      <div className="px-5 py-4">
        <Empty title="Every student has a clash-free timetable" />
      </div>
    )
  }

  const nothing = (
    <div className="pt-4">
      <Empty title="Nothing matches">Try a different search or filter.</Empty>
    </div>
  )

  return (
    <div className="flex h-full min-h-0 flex-col px-5 pt-3 pb-4">
      <div className="flex flex-wrap items-center gap-2">
        <div className="flex w-80">
          <SearchBox
            value={query}
            onChange={setQuery}
            placeholder={mode === 'students' ? 'Search student or course' : 'Search course or title'}
          />
        </div>
        {mode === 'students' ? (
          <>
            <Dropdown
              label="Kind of clash"
              value={kind}
              onChange={setKind}
              options={[
                { value: 'all', label: 'All clashes', count: found.length, tip: 'Two or more courses on one day' },
                { value: 'other', label: 'Other clashes', count: found.length - unavoidable, tone: 15, tip: 'Fixing them would clash others' },
                { value: 'unavoidable', label: 'Unavoidable', count: unavoidable, tone: 70, tip: 'Courses cannot fit separate days' },
              ]}
            />
            <Dropdown label="Program" value={program} options={[{ value: '', label: 'All programs' }, ...programs.map((p) => ({ value: p, label: p }))]} onChange={setProgram} />
          </>
        ) : (
          <Dropdown
            label="Day"
            value={day}
            onChange={setDay}
            options={[
              { value: null, label: 'All week', count: foundPairs.length },
              ...DAY_NAMES.slice(0, weekLength).map((name, d) => ({ value: d, label: name, count: foundPairs.filter((p) => p.day === d).length, tone: DAY_HUES[d] })),
            ]}
          />
        )}
        <div className="ml-auto flex rounded-lg border border-line bg-surface p-0.5" role="group" aria-label="View">
          {([['students', 'Students'], ['pairs', 'Course pairs']] as const).map(([id, label]) => (
            <button
              key={id}
              type="button"
              aria-pressed={mode === id}
              onClick={() => setMode(id)}
              className={`rounded-md px-3 py-1 text-[13px] font-semibold ${mode === id ? 'bg-accent-soft text-accent' : 'text-muted hover:text-ink'}`}
            >
              {label}
            </button>
          ))}
        </div>
      </div>

      <div className="h-2" />

      {mode === 'students' ? (
        students.length === 0 ? (
          nothing
        ) : (
          <>
            <div className={`${head} ${studentColumns}`}>
              <span>Student</span>
              <span>Program</span>
              <span>Week</span>
              <span>Clashing courses</span>
            </div>
            <ul className="m-0 min-h-0 flex-1 list-none overflow-y-auto p-0">
              {students.map((c) => {
                const [first, ...more] = c.clashes
                return (
                  <li key={c.register_number}>
                    <button type="button" onClick={() => setOpenStudent(c.register_number)} className={`${row} ${studentColumns}`}>
                      <span className="flex min-w-0 items-baseline gap-3">
                        <span className="truncate font-semibold">{c.name}</span>
                        <span className="shrink-0 text-xs text-muted tabular-nums">{c.register_number}</span>
                      </span>
                      <span className="flex min-w-0 items-center gap-2" title={c.program}>
                        <DisciplineIcon program={c.program} />
                        <span className="truncate">{c.program}</span>
                      </span>
                      <Week length={weekLength} clash={new Set(c.clashes.map((d) => d.day))} busy={new Set(weeks.get(c.register_number)?.flatMap((w) => w.day ?? []))} />
                      <span className="flex min-w-0 items-baseline gap-3">
                        <span className="truncate tabular-nums">{first?.courses.join(' + ')}</span>
                        {more.length > 0 && <span className="shrink-0 text-xs text-muted">+{more.length} more</span>}
                      </span>
                    </button>
                  </li>
                )
              })}
            </ul>
          </>
        )
      ) : pairs.length === 0 ? (
        nothing
      ) : (
        <>
          <div className={`${head} ${pairColumns}`}>
            <span>Course</span>
            <span>Clashes with</span>
            <span>Day</span>
            <span className="text-right">Students</span>
          </div>
          <ul className="m-0 min-h-0 flex-1 list-none overflow-y-auto p-0">
            {pairs.map((p) => (
              <li key={pairKey(p)}>
                <button type="button" onClick={() => setOpenPair(pairKey(p))} className={`${row} ${pairColumns}`}>
                  {[p.a, p.b].map((code) => (
                    <span key={code} className="flex min-w-0 items-baseline gap-3" title={titles.get(code)}>
                      <span className="shrink-0 font-semibold tabular-nums">{code}</span>
                      <span className="truncate text-muted">{titles.get(code)}</span>
                    </span>
                  ))}
                  <span style={hue(DAY_HUES[p.day])} className="hue font-semibold text-(--tone-ink)">
                    {DAY_NAMES[p.day]}
                  </span>
                  <span style={hue(DAY_HUES[p.day])} className="hue flex items-center justify-end gap-2.5 tabular-nums">
                    <span className="h-1.5 w-14 overflow-hidden rounded-full bg-raised">
                      <span className="block h-full min-w-1.5 rounded-full bg-(--tone)" style={{ width: `${(p.students / largest) * 100}%` }} />
                    </span>
                    <span className="w-8 text-right">{p.students}</span>
                  </span>
                </button>
              </li>
            ))}
          </ul>
        </>
      )}

      {student && (
        <StudentPopup student={student} courses={weeks.get(student.register_number) ?? []} onClose={() => setOpenStudent(null)} />
      )}
      {pair && (
        <PairPopup
          pair={pair}
          title={`${titles.get(pair.a) ?? pair.a} and ${titles.get(pair.b) ?? pair.b}`}
          students={view.clashes.filter((c) => c.clashes.some((d) => d.day === pair.day && d.courses.includes(pair.a) && d.courses.includes(pair.b)))}
          onClose={() => setOpenPair(null)}
        />
      )}
    </div>
  )
}
