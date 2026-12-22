import { useMemo, type ReactNode } from 'react'
import { DAY_NAMES, type ScheduleRow, type StudentView } from '../types'
import { RosterPopup } from './RosterPopup'

/** Who is in one section. */
export function SectionPopup({ section, students, actions, onClose }: {
  section: ScheduleRow
  students: StudentView[]
  actions?: (register: string) => ReactNode
  onClose: () => void
}) {
  const enrolled = useMemo(
    () =>
      students.flatMap((s) => {
        const seat = s.courses.find((c) => c.section_id === section.section_id)
        return seat ? [{ ...s, flagged: seat.clash }] : []
      }),
    [students, section.section_id],
  )
  const facts = [
    section.course_code,
    DAY_NAMES[section.day],
    section.split && `Section ${section.section_number}`,
    `${section.students} ${section.students === 1 ? 'student' : 'students'}`,
    !section.faculty.startsWith('Planning:') && section.faculty,
  ].filter(Boolean)

  return <RosterPopup title={section.course_title} facts={facts.join('  ·  ')} students={enrolled} actions={actions} onClose={onClose} />
}
