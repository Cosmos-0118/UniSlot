import { AlertTriangle, XCircle } from 'lucide-react'
import { useState, type ReactNode } from 'react'
import type { DataReport } from '../types'
import { Dropdown } from './Dropdown'
import { SearchBox } from './ui'
/** How each audit category is introduced; the keys are set in excel/reader.rs. */
const KINDS: Record<string, { title: string; help: string; subject?: string; detail: string }> = {
  file: { title: 'Unreadable sheet', help: 'The first sheet has no usable enrollment rows.', detail: 'Problem' },
  columns: { title: 'Missing columns', help: 'Add these column headings to the first sheet.', detail: 'Columns' },
  empty: { title: 'Empty fields', help: 'Fill in these cells in Excel, then choose the file again.', subject: 'Register number', detail: 'Missing' },
  faculty: { title: 'Conflicting faculty', help: 'Each course needs a single faculty name across all of its rows.', subject: 'Course', detail: 'Names found' },
  duplicate: { title: 'Duplicate rows', help: 'The same student is listed twice for a course. The extra row is ignored.', subject: 'Register number', detail: 'Course' },
  name: { title: 'Name mismatches', help: 'One register number appears under different names.', subject: 'Register number', detail: 'Names found' },
  title: { title: 'Title mismatches', help: 'One course code appears under different titles.', subject: 'Course', detail: 'Titles found' },
  overload: { title: 'Too many courses', help: 'More courses than weekdays, so a clash is certain on a Monday-Friday timetable.', subject: 'Register number', detail: 'Enrolled' },
}

/** Every audit result in one table, narrowed by issue type or search. */
export function IssueBrowser({ report, className = '', action }: { report: DataReport; className?: string; action?: ReactNode }) {
  const [filter, setFilter] = useState('')
  const [query, setQuery] = useState('')
  // Errors come first, and the reader emits each category's rows together.
  const all = [
    ...report.errors.map((issue) => ({ issue, blocking: true })),
    ...report.warnings.map((issue) => ({ issue, blocking: false })),
  ]
  const types = [...new Set(all.map((e) => e.issue.category))].map((id) => ({
    id,
    title: KINDS[id]?.title ?? id,
    count: all.filter((e) => e.issue.category === id).length,
  }))
  const active = types.some((t) => t.id === filter) ? filter : ''
  const needle = query.trim().toLowerCase()
  const shown = all.filter(
    ({ issue }) =>
      (!active || issue.category === active) &&
      (!needle ||
        `${KINDS[issue.category]?.title} ${issue.row ?? ''} ${issue.subject} ${issue.detail}`.toLowerCase().includes(needle)),
  )
  const hasRows = shown.some((e) => e.issue.row !== null)
  const hidden = report.error_count + report.warning_count - all.length

  return (
    <div className={`flex min-h-0 flex-col ${className}`}>
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex w-80">
          <SearchBox value={query} onChange={setQuery} placeholder="Search issues" />
        </div>
        <div className="mr-auto">
          <Dropdown
            label="Issue type"
            value={active}
            onChange={setFilter}
            options={[
              { value: '', label: 'All issues', count: all.length },
              ...types.map((type) => ({
                value: type.id,
                label: type.title,
                count: type.count,
                tone: report.errors.some((e) => e.category === type.id) ? 15 : 70,
                tip: KINDS[type.id]?.help,
              })),
            ]}
          />
        </div>
        {action}
      </div>
      <div className="h-2" />

      <div className="min-h-0 flex-1 overflow-auto">
        <table className="w-full table-fixed border-collapse text-left">
          <thead className="sticky top-0 whitespace-nowrap bg-app text-xs text-muted shadow-[0_1px_0_var(--line)]">
            <tr>
              {!active && <th className="w-1/4 px-3 py-2.5 font-semibold">Issue</th>}
              {hasRows && <th className="w-28 px-3 py-2.5 font-semibold">Excel row</th>}
              <th className="w-1/4 px-3 py-2.5 font-semibold">{(active && KINDS[active]?.subject) || 'Student or course'}</th>
              <th className="px-3 py-2.5 font-semibold">{(active && KINDS[active]?.detail) || 'Details'}</th>
            </tr>
          </thead>
          <tbody>
            {shown.map(({ issue, blocking }, i) => (
              <tr key={i} className="h-11 hover:bg-raised">
                {!active && (
                  <td className="px-3">
                    <span className="flex items-center gap-2">
                      {blocking ? <XCircle size={15} className="shrink-0 text-bad" /> : <AlertTriangle size={15} className="shrink-0 text-warn" />}
                      <span className="truncate">{KINDS[issue.category]?.title ?? issue.category}</span>
                    </span>
                  </td>
                )}
                {hasRows && <td className="px-3 tabular-nums text-muted">{issue.row ?? '—'}</td>}
                <td className="truncate px-3 tabular-nums" title={issue.subject}>{issue.subject || '—'}</td>
                <td className="px-3 py-2">{issue.detail}</td>
              </tr>
            ))}
          </tbody>
        </table>
        {!shown.length && <p className="m-0 py-6 text-center text-muted">Nothing matches “{query}”.</p>}
        {hidden > 0 && <p className="m-0 px-3 py-2 text-muted">{hidden} more are not listed. Fix these and import again.</p>}
      </div>
    </div>
  )
}
