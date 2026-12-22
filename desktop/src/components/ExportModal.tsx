import { CheckCircle2, FolderOpen } from 'lucide-react'
import { useEffect, useState } from 'react'
import { api, pickExportFolder } from '../api'
import { Banner, Button, field, Modal } from './ui'

const FILES = [
  { id: 'schedule.xlsx', label: 'Timetable', text: 'By day, by program, per student' },
  { id: 'clash-report.xlsx', label: 'Clash report', text: 'Every student with a clash' },
  { id: 'course-emails.xlsx', label: 'Course email lists', text: 'Ready to paste into mail' },
  { id: 'name-list.xlsx', label: 'Name list', text: 'Current enrollment in input format' },
  { id: 'snapshot.json', label: 'Saved timetable', text: 'Needed to reopen and edit later' },
  { id: 'summary.json', label: 'Summary data', text: 'Totals and proof status' },
]

export function ExportModal({ historyId, title = 'Export', onClose }: {
  /** Exports this History version instead of the open timetable. */
  historyId?: string
  title?: string
  onClose: () => void
}) {
  const [folder, setFolder] = useState('')
  const [chosen, setChosen] = useState(() => new Set(FILES.map((f) => f.id)))
  const [some, setSome] = useState(false)
  const [codesText, setCodesText] = useState('')
  const codes = codesText.split(/[,;\s]+/).filter(Boolean)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [written, setWritten] = useState<string[] | null>(null)

  useEffect(() => {
    api.defaultExportFolder(historyId).then(setFolder, (e) => setError(String(e)))
  }, [historyId])

  const run = async () => {
    setBusy(true)
    setError('')
    try {
      setWritten(await (some ? api.exportCourses(folder, codes, historyId) : api.exportPack(folder, [...chosen], historyId)))
    } catch (e) {
      setError(String(e))
    } finally {
      setBusy(false)
    }
  }

  return (
    <Modal title={title} onClose={onClose}>
      {written ? (
        <div className="space-y-4">
          <Banner tone="good">
            <span className="flex items-center gap-2 font-semibold">
              <CheckCircle2 size={18} /> {written.length} file(s) saved.
            </span>
            <span className="break-all">{folder}</span>
          </Banner>
          <div className="flex justify-end gap-2">
            <Button onClick={onClose}>Done</Button>
            <Button variant="primary" onClick={() => api.openFolder(folder).catch((e) => setError(String(e)))}>
              <FolderOpen size={16} /> Open folder
            </Button>
          </div>
        </div>
      ) : (
        <div className="space-y-3">
          <div role="group" aria-label="What to export" className="grid grid-cols-2 gap-1 rounded-lg bg-raised p-1">
            {[false, true].map((only) => (
              <button
                key={String(only)}
                type="button"
                aria-pressed={some === only}
                className={`rounded-md py-1.5 font-medium ${some === only ? 'bg-surface shadow-sm' : 'text-muted hover:text-ink'}`}
                onClick={() => {
                  setSome(only)
                  setError('')
                }}
              >
                {only ? 'Some courses' : 'Whole timetable'}
              </button>
            ))}
          </div>
          {some && (
            <label className="block">
              <span className="font-semibold">Course codes</span>
              <input className={`mt-1 w-full ${field}`} placeholder="21CSC203P, 21CSE251T" value={codesText} onChange={(e) => setCodesText(e.target.value)} autoFocus />
              <span className="mt-1 block text-muted">Saved as schedule-filtered.xlsx</span>
            </label>
          )}
          {!some && FILES.map((f) => (
            <label key={f.id} className="flex items-center gap-3" title={f.text}>
              <input
                type="checkbox"
                className="size-4"
                checked={chosen.has(f.id)}
                onChange={(e) => {
                  const next = new Set(chosen)
                  if (e.target.checked) next.add(f.id)
                  else next.delete(f.id)
                  setChosen(next)
                }}
              />
              <span className="font-medium">{f.label}</span>
              <span className="ml-auto text-xs text-muted">{f.id}</span>
            </label>
          ))}
          <div className="flex items-center gap-3 rounded-lg bg-raised py-1.5 pr-1.5 pl-3">
            {/* Right-to-left clipping keeps the end of a long path, the part that differs, in view. */}
            <span dir="rtl" className="min-w-0 flex-1 truncate text-left text-xs" title={folder}>
              <bdi>{folder || '…'}</bdi>
            </span>
            <Button size="sm" onClick={async () => setFolder((await pickExportFolder(folder)) ?? folder)}>
              <FolderOpen size={14} /> Change
            </Button>
          </div>
          {error && <Banner tone="bad">{error}</Banner>}
          <div className="flex justify-end gap-2">
            <Button onClick={onClose}>Cancel</Button>
            <Button variant="primary" disabled={busy || !folder || (some ? codes.length === 0 : chosen.size === 0)} onClick={run}>
              {busy ? 'Saving…' : 'Export'}
            </Button>
          </div>
        </div>
      )}
      {written && error && <Banner tone="bad">{error}</Banner>}
    </Modal>
  )
}
