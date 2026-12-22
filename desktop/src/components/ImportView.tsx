import { CheckCircle2, FileSpreadsheet, FolderOpen } from 'lucide-react'
import type { DataReport } from '../types'
import { IssueBrowser } from './IssueBrowser'
import { Banner, Button } from './ui'

/** Compact audit for screens that only need it when a workbook is rejected. */
export function DataAudit({ report }: { report: DataReport }) {
  return (
    <div className="space-y-3">
      <Banner tone="bad">
        <strong>{report.file_name} cannot be used yet.</strong> Fix the problems below in Excel, save, and choose the
        file again.
      </Banner>
      <IssueBrowser report={report} className="h-96" />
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
  if (!report) {
    return (
      <div className="flex h-full p-6">
        <div
          className={`flex flex-1 flex-col items-center justify-center gap-5 rounded-xl border-2 border-dashed text-center ${
            dragging ? 'border-accent bg-accent-soft' : 'border-line'
          }`}
        >
          <FileSpreadsheet size={48} className="text-accent" />
          <div>
            <h1 className="m-0 text-xl font-semibold">Drop your enrollment file here</h1>
            <p className="m-0 mt-1 text-muted">An .xlsx workbook with one row per student and course.</p>
          </div>
          <div className="flex flex-wrap justify-center gap-2">
            <Button variant="primary" disabled={busy} onClick={onChooseWorkbook}>
              <FileSpreadsheet size={16} /> {busy ? 'Reading…' : 'Choose Excel file'}
            </Button>
            <Button disabled={busy} onClick={onOpenFolder}>
              <FolderOpen size={16} /> Open saved timetable
            </Button>
          </div>
        </div>
      </div>
    )
  }
  const continueButton = report.ok ? (
    <Button variant="primary" size="sm" onClick={onContinue}>
      Continue to Solve
    </Button>
  ) : null

  return (
    <div className="relative flex h-full min-h-0 flex-col">
      {!report.ok && (
        <div className="mx-5 mt-3 flex flex-wrap items-center justify-between gap-3 rounded-md bg-bad-soft px-3.5 py-2 text-xs text-bad">
          <span>Fix the errors below in Excel, then replace the file.</span>
          <Button size="sm" disabled={busy} onClick={onChooseWorkbook}>
            Replace file
          </Button>
        </div>
      )}

      {report.error_count + report.warning_count > 0 ? (
        <IssueBrowser report={report} className="flex-1 px-5 pt-1 pb-4" action={continueButton} />
      ) : (
        <div className="flex flex-1 flex-col items-center justify-center gap-3 text-center">
          <CheckCircle2 size={36} className="text-good" />
          <div className="text-base font-semibold">No issues found</div>
          {report.ok && (
            <Button variant="primary" onClick={onContinue}>
              Continue to Solve
            </Button>
          )}
        </div>
      )}

      {dragging && (
        <div className="pointer-events-none absolute inset-3 flex items-center justify-center rounded-xl border-2 border-dashed border-accent bg-accent-soft text-base font-semibold text-accent">
          Drop to replace the file
        </div>
      )}
    </div>
  )
}
