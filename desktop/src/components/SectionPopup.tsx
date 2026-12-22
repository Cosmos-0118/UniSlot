import { TriangleAlert, X } from 'lucide-react'
import { useEffect, useMemo, useRef, useState } from 'react'
import { DAY_NAMES, type ScheduleRow, type StudentView } from '../types'
import { DisciplineIcon } from './discipline'
import { SearchBox } from './ui'

/** Who is in one section, grouped by programme. */
export function SectionPopup({ section, students, onClose }: {
  section: ScheduleRow
  students: StudentView[]
  onClose: () => void
}) {
  const dialog = useRef<HTMLDialogElement>(null)
  const [query, setQuery] = useState('')

  useEffect(() => dialog.current?.showModal(), [])

  const enrolled = useMemo(
    () =>
      students
        .filter((s) => s.courses.some((c) => c.section_id === section.section_id))
        .sort((a, b) => a.name.localeCompare(b.name)),
    [students, section.section_id],
  )
  const needle = query.trim().toLowerCase()
  const byProgram = new Map<string, StudentView[]>()
  for (const s of enrolled) {
    if (needle && !`${s.name} ${s.register_number} ${s.program}`.toLowerCase().includes(needle)) continue
    const list = byProgram.get(s.program)
    if (list) list.push(s)
    else byProgram.set(s.program, [s])
  }
  const groups = [...byProgram].sort(([a, x], [b, y]) => y.length - x.length || a.localeCompare(b))

  const facts = [
    section.course_code,
    DAY_NAMES[section.day],
    section.split && `Section ${section.section_number}`,
    `${section.students} ${section.students === 1 ? 'student' : 'students'}`,
    !section.faculty.startsWith('Planning:') && section.faculty,
  ].filter(Boolean)

  return (
    <dialog
      ref={dialog}
      aria-labelledby="section-title"
      onClose={onClose}
      // Clicks on the backdrop target the dialog itself; its content fills it completely.
      onClick={(e) => e.target === e.currentTarget && e.currentTarget.close()}
      className="m-auto w-[34rem] max-w-[calc(100vw-3rem)] overflow-hidden rounded-2xl border border-line bg-surface p-0 text-ink shadow-2xl backdrop:bg-black/55"
    >
      <div className="flex max-h-[72vh] flex-col">
        <header className="flex items-start gap-4 px-6 pt-5 pb-4">
          <div className="min-w-0 flex-1">
            <h2 id="section-title" className="m-0 text-base leading-snug font-semibold">
              {section.course_title}
            </h2>
            <p className="m-0 mt-1 text-xs text-muted">{facts.join('  ·  ')}</p>
          </div>
          <button
            type="button"
            aria-label="Close"
            onClick={() => dialog.current?.close()}
            className="-mt-1 -mr-2 rounded-lg p-1.5 text-muted hover:bg-raised hover:text-ink"
          >
            <X size={17} />
          </button>
        </header>
        {enrolled.length > 8 && (
          <div className="flex px-6 pb-3">
            <SearchBox value={query} onChange={setQuery} placeholder="Search name or register number" />
          </div>
        )}
        <div className="min-h-0 flex-1 overflow-y-auto border-t border-line px-6 pb-3">
          {groups.length === 0 && <p className="py-8 text-center text-muted">No student matches.</p>}
          {groups.map(([program, list]) => (
            <section key={program}>
              <h3 className="sticky top-0 m-0 flex items-center gap-2 bg-surface pt-4 pb-1.5 text-xs font-semibold text-muted">
                <DisciplineIcon program={program} />
                <span className="flex-1 truncate">{program}</span>
                <span className="tabular-nums">{list.length}</span>
              </h3>
              <ul className="m-0 list-none p-0">
                {list.map((s) => (
                  <li key={s.register_number} className="flex h-9 items-center gap-3 pl-[1.45rem]">
                    <span className="truncate">{s.name}</span>
                    {s.courses.some((c) => c.section_id === section.section_id && c.clash) && (
                      <span title="Has a clash with another course that day" className="shrink-0 text-warn">
                        <TriangleAlert size={14} />
                      </span>
                    )}
                    <span className="ml-auto shrink-0 text-xs text-muted tabular-nums">{s.register_number}</span>
                  </li>
                ))}
              </ul>
            </section>
          ))}
        </div>
      </div>
    </dialog>
  )
}
