import { CalendarDays, CalendarPlus, FolderOpen, GitPullRequestArrow, Pencil, RotateCcw, Trash2, UserMinus, UserPlus, type LucideIcon } from 'lucide-react'

const ACTION_ICONS: Record<string, LucideIcon> = {
  solve: CalendarPlus,
  open: FolderOpen,
  late: UserPlus,
  rectify: GitPullRequestArrow,
  'fix-course': Pencil,
  'drop-course': Trash2,
  'remove-student': UserMinus,
  restore: RotateCcw,
}

export const actionIcon = (action: string) => ACTION_ICONS[action] ?? CalendarDays

/** Labels and date formats shared by the screens that show History versions. */
export const ACTIONS: Record<string, string> = {
  solve: 'Timetable created',
  open: 'Opened',
  late: 'Late enrollment',
  rectify: 'Rectification',
  'fix-course': 'Course changed',
  'drop-course': 'Course dropped',
  'remove-student': 'Student removed',
  restore: 'Courses restored',
}

export const actionLabel = (action: string) => ACTIONS[action] ?? action

export const timeOf = (iso: string) => new Date(iso).toLocaleTimeString(undefined, { hour: 'numeric', minute: '2-digit' })

export const dateTimeOf = (iso: string) => new Date(iso).toLocaleString(undefined, { dateStyle: 'medium', timeStyle: 'short' })

/** `Today`, `Yesterday` or a date such as `Dec 20, 2026`. */
export function dayOf(iso: string) {
  const day = new Date(iso).toDateString()
  const now = new Date()
  if (day === now.toDateString()) return 'Today'
  now.setDate(now.getDate() - 1)
  if (day === now.toDateString()) return 'Yesterday'
  return new Date(iso).toLocaleDateString(undefined, { dateStyle: 'medium' })
}
