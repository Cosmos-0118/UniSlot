import { DAY_NAMES, type ClashStudent, type CoursePair } from '../types'
import { RosterPopup } from './RosterPopup'

/** The students caught by two courses that share a day. */
export function PairPopup({ pair, title, students, onClose }: {
  pair: CoursePair
  title: string
  students: ClashStudent[]
  onClose: () => void
}) {
  const facts = `${pair.a} + ${pair.b}  ·  ${DAY_NAMES[pair.day]}  ·  ${students.length} ${students.length === 1 ? 'student' : 'students'}`
  return <RosterPopup title={title} facts={facts} students={students} onClose={onClose} />
}
