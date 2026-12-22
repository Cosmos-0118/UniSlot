import { AlertTriangle, CheckCircle2, FileSpreadsheet, FolderOpen, XCircle } from 'lucide-react'
import type { DataReport, Issue } from '../types'
import { Badge, Banner, Button, Card, Page, Stat } from './ui'

function IssueList({ title, issues, total, tone }: { title: string; issues: Issue[]; total: number; tone: 'bad' | 'warn' }) {
  if (!total) return null
  return (
    <details className="rounded-lg border border-line bg-surface" open={tone === 'bad'}>
      <summary className="flex items-center gap-2 px-4 py-3 font-semibold">
        {tone === 'bad' ? <XCircle size={18} className="text-bad" /> : <AlertTriangle size={18} className="text-warn" />}
        {title}
        <Badge tone={tone}>{total}</Badge>
      </summary>
      <ul className="m-0 max-h-72 list-none overflow-auto border-t border-line p-0">
        {issues.map((issue, i) => (
          <li key={i} className="flex gap-3 border-b border-line px-4 py-2 last:border-0">
            <span className="w-16 shrink-0 text-muted tabular-nums">{issue.row ? `Row ${issue.row}` : '—'}</span>
            <span>{issue.message}</span>
          </li>
        ))}
      </ul>
      {total > issues.length && <p className="m-0 px-4 py-2 text-muted">{total - issues.length} more not shown.</p>}
    </details>
  )
}

export function DataAudit({ report }: { report: DataReport }) {
  const s = report.stats
  return (
    <div className="space-y-4">
      {report.ok ? (
        <Banner tone="good">
          <span className="flex items-center gap-2 font-semibold">
            <CheckCircle2 size={18} /> {report.file_name} is ready.
          </span>
        </Banner>
      ) : (
        <Banner tone="bad">
          <strong>{report.file_name} cannot be used yet.</strong> Fix the problems below in Excel, save, and choose the
          file again.
        </Banner>
      )}
      <div className="grid grid-cols-2 gap-3 md:grid-cols-4">
        <Stat label="Students" value={s.students} />
        <Stat label="Courses" value={s.courses} hint={`${s.math_courses} mathematics`} />
        <Stat label="Registrations" value={s.registrations} />
        <Stat label="Sections" value={s.sections} hint={`${s.split_courses} course(s) split`} />
      </div>
      <IssueList title="Problems that must be fixed" issues={report.errors} total={report.error_count} tone="bad" />
      <IssueList title="Things to check" issues={report.warnings} total={report.warning_count} tone="warn" />
    </div>
  )
}

export function ImportView({ report, busy, dragging, onChooseWorkbook, onOpenFolder, onContinue }: {
  report: DataReport | null
  busy: boolean
  dragging: boolean
  onChooseWorkbook: () => void
  onOpenFolder: () => void
  onContinue: () => void
}) {
  return (
    <Page
      title="Import"
      subtitle="Start from the enrollment workbook, or reopen a timetable you saved earlier."
      actions={report?.ok && <Button variant="primary" onClick={onContinue}>Continue to Solve</Button>}
    >
      <div className="space-y-4">
        <Card
          className={`flex flex-col items-center gap-4 border-2 border-dashed py-10 text-center ${
            dragging ? 'border-accent bg-accent-soft' : ''
          }`}
        >
          <FileSpreadsheet size={40} className="text-accent" />
          <div>
            <div className="text-base font-semibold">Drop your .xlsx file here</div>
            <div className="text-muted">One row per student and course. The first sheet is read.</div>
          </div>
          <div className="flex flex-wrap justify-center gap-2">
            <Button variant="primary" disabled={busy} onClick={onChooseWorkbook}>
              <FileSpreadsheet size={16} /> {busy ? 'Working…' : 'Choose Excel file'}
            </Button>
            <Button disabled={busy} onClick={onOpenFolder}>
              <FolderOpen size={16} /> Open saved timetable
            </Button>
          </div>
        </Card>
        {report && <DataAudit report={report} />}
      </div>
    </Page>
  )
}
