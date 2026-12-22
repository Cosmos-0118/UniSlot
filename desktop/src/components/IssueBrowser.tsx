import { AlertTriangle, XCircle } from 'lucide-react'
import { useState, type ReactNode } from 'react'
import type { DataReport } from '../types'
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
      <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-1.5 border-b border-line">
        <div className="flex flex-wrap gap-x-5" role="group" aria-label="Filter by issue type">
          {[{ id: '', title: 'All issues', count: all.length }, ...types].map((type) => (
            <button
              key={type.id}
              type="button"
              aria-pressed={active === type.id}
              onClick={() => setFilter(type.id)}
              className={`-mb-px border-b-2 py-2.5 text-[13px] font-medium ${
                active === type.id ? 'border-accent text-ink' : 'border-transparent text-muted hover:text-ink'
              }`}
            >
              {type.title} <span className="ml-1 tabular-nums text-muted">{type.count}</span>
            </button>
          ))}
        </div>
        <div className="flex items-center gap-2 py-1.5">
          <div className="flex w-64">
            <SearchBox value={query} onChange={setQuery} placeholder="Search issues" />
          </div>
          {action}
        </div>
      </div>
      {active && <p className="m-0 pt-3 text-muted">{KINDS[active]?.help}</p>}

      <div className="min-h-0 flex-1 overflow-auto">
        <table className="w-full border-collapse text-left">
          <thead className="sticky top-0 whitespace-nowrap bg-app text-xs text-muted">
            <tr>
              {!active && <th className="py-2.5 pr-6 font-semibold">Issue</th>}
              {hasRows && <th className="py-2.5 pr-6 font-semibold">Excel row</th>}
              <th className="py-2.5 pr-6 font-semibold">{(active && KINDS[active]?.subject) || 'Student or course'}</th>
              <th className="w-full py-2.5 font-semibold">{(active && KINDS[active]?.detail) || 'Details'}</th>
            </tr>
          </thead>
          <tbody>
            {shown.map(({ issue, blocking }, i) => (
              <tr key={i} className="border-t border-line align-top hover:bg-raised">
                {!active && (
                  <td className="whitespace-nowrap py-2 pr-6">
                    <span className="flex items-center gap-2">
                      {blocking ? <XCircle size={15} className="text-bad" /> : <AlertTriangle size={15} className="text-warn" />}
                      {KINDS[issue.category]?.title ?? issue.category}
                    </span>
                  </td>
                )}
                {hasRows && <td className="py-2 pr-6 tabular-nums text-muted">{issue.row ?? '—'}</td>}
                <td className="whitespace-nowrap py-2 pr-6 tabular-nums">{issue.subject || '—'}</td>
                <td className="py-2">{issue.detail}</td>
              </tr>
            ))}
          </tbody>
        </table>
        {!shown.length && <p className="m-0 py-6 text-center text-muted">Nothing matches “{query}”.</p>}
        {hidden > 0 && <p className="m-0 py-2 text-muted">{hidden} more are not listed. Fix these and import again.</p>}
      </div>
    </div>
  )
}
