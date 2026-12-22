import { TriangleAlert } from 'lucide-react'
import type { ReactNode } from 'react'
import { DAY_NAMES, type StudentView } from '../types'
import { DAY_HUES, hue } from './discipline'
import { Popup } from './Popup'

type Course = StudentView['courses'][number]

/** One student's week, with the clashing days called out. */
export function StudentPopup({ student, courses, actions, footer, onClose }: {
  student: { name: string; register_number: string; program: string; email?: string | null }
  courses: Course[]
  /** Buttons shown beside each course. */
  actions?: (course: Course) => ReactNode
  footer?: ReactNode
  onClose: () => void
}) {
  const days = [...DAY_NAMES.map((name, day) => ({ name, day: day as number | null })), { name: 'No day yet', day: null }]
    .map((d) => ({ ...d, list: courses.filter((c) => c.day === d.day) }))
    .filter((d) => d.list.length)
  // Contact details and programme each get a line, so neither breaks mid-phrase.
  const facts = [[student.register_number, student.email].filter(Boolean).join('  \u00b7  '), student.program].filter(Boolean).join('\n')

  return (
    <Popup title={student.name} facts={facts} footer={footer} width="w-[40rem]" onClose={onClose}>
      {days.map(({ name, day, list }) => {
        const clash = list.some((c) => c.clash)
        return (
          <section key={name} style={hue(DAY_HUES[day ?? 0])} className="hue pt-4">
            <h3 className="m-0 flex items-center justify-between pb-1.5 text-xs font-semibold text-(--tone-ink)">
              {name}
              {clash && (
                <span className="flex items-center gap-1 text-bad">
                  <TriangleAlert size={13} /> {list.length} courses at the same time
                </span>
              )}
            </h3>
            <ul className={`m-0 list-none rounded-lg p-0 ${clash ? 'bg-bad-soft' : 'bg-raised'}`}>
              {list.map((c) => (
                <li key={c.code} className="flex h-13 items-center gap-3 px-3">
                  <span className="min-w-0 flex-1">
                    <span className="block truncate" title={c.title}>
                      {c.title}
                    </span>
                    <span className="block text-xs text-muted tabular-nums">{c.code}</span>
                  </span>
                  {actions?.(c)}
                </li>
              ))}
            </ul>
          </section>
        )
      })}
    </Popup>
  )
}
