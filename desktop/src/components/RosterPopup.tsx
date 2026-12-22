import { TriangleAlert } from 'lucide-react'
import { useState, type ReactNode } from 'react'
import { DisciplineIcon } from './discipline'
import { Popup } from './Popup'
import { SearchBox } from './ui'

export interface RosterStudent {
  register_number: string
  name: string
  program: string
  /** Has a clash worth flagging in this list. */
  flagged?: boolean
}

/**
 * A list of students grouped by programme. A handful reads as one narrow list;
 * a whole class gets a wide popup with the names in columns.
 */
export function RosterPopup({ title, facts, students, actions, onClose }: {
  title: string
  facts: string
  students: RosterStudent[]
  /** Buttons shown at the end of each student's row. */
  actions?: (register: string) => ReactNode
  onClose: () => void
}) {
  const [query, setQuery] = useState('')
  const large = students.length > 8
  const needle = query.trim().toLowerCase()

  const byProgram = new Map<string, RosterStudent[]>()
  for (const s of [...students].sort((a, b) => a.name.localeCompare(b.name))) {
    if (needle && !`${s.name} ${s.register_number} ${s.program}`.toLowerCase().includes(needle)) continue
    const list = byProgram.get(s.program)
    if (list) list.push(s)
    else byProgram.set(s.program, [s])
  }
  const groups = [...byProgram].sort(([a, x], [b, y]) => y.length - x.length || a.localeCompare(b))

  const flag = (s: RosterStudent) =>
    s.flagged && (
      <span title="Has a clash with another course that day" className="shrink-0 text-warn">
        <TriangleAlert size={14} />
      </span>
    )

  return (
    <Popup
      title={title}
      facts={facts}
      large={large}
      toolbar={large && <SearchBox value={query} onChange={setQuery} placeholder="Search name or register number" />}
      onClose={onClose}
    >
      {groups.length === 0 && <p className="py-8 text-center text-muted">No student matches.</p>}
      {groups.map(([program, list]) => (
        <section key={program}>
          <h3 className="sticky top-0 z-10 m-0 flex items-center gap-2 bg-surface pt-4 pb-2 text-xs font-semibold">
            <DisciplineIcon program={program} />
            <span className="truncate" title={program}>
              {program}
            </span>
            <span className="text-muted tabular-nums">{list.length}</span>
            <span className="ml-1 h-px min-w-4 flex-1 bg-line" />
          </h3>
          <ul className={`m-0 list-none p-0 ${large ? 'grid grid-cols-[repeat(auto-fill,minmax(16rem,1fr))] gap-x-6' : ''}`}>
            {list.map((s) =>
              large ? (
                <li key={s.register_number} className="group/row flex h-12 min-w-0 items-center gap-1 pl-[1.45rem]">
                  <span className="min-w-0 flex-1">
                    <span className="flex items-center gap-2">
                      <span className="truncate" title={s.name}>
                        {s.name}
                      </span>
                      {flag(s)}
                    </span>
                    <span className="block text-xs text-muted tabular-nums">{s.register_number}</span>
                  </span>
                  {/* Buttons wait for the pointer so a full class stays readable. */}
                  {actions && (
                    <span className="flex shrink-0 opacity-0 group-hover/row:opacity-100 focus-within:opacity-100">
                      {actions(s.register_number)}
                    </span>
                  )}
                </li>
              ) : (
                <li key={s.register_number} className="flex h-9 items-center gap-3 pl-[1.45rem]">
                  <span className="truncate">{s.name}</span>
                  {flag(s)}
                  <span className="ml-auto shrink-0 text-xs text-muted tabular-nums">{s.register_number}</span>
                  {actions && <span className="flex shrink-0">{actions(s.register_number)}</span>}
                </li>
              ),
            )}
          </ul>
        </section>
      ))}
    </Popup>
  )
}
