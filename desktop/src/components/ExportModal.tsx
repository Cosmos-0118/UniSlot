import { CheckCircle2, FolderOpen } from 'lucide-react'
import { useEffect, useState } from 'react'
import { api, pickExportFolder } from '../api'
import { Banner, Button, Modal } from './ui'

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
      setWritten(await api.exportPack(folder, [...chosen], historyId))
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
          {FILES.map((f) => (
            <label key={f.id} className="flex items-start gap-3">
              <input
                type="checkbox"
                className="mt-1 size-4"
                checked={chosen.has(f.id)}
                onChange={(e) => {
                  const next = new Set(chosen)
                  if (e.target.checked) next.add(f.id)
                  else next.delete(f.id)
                  setChosen(next)
                }}
              />
              <span>
                <span className="font-semibold">{f.label}</span> <span className="text-muted">{f.id}</span>
                <span className="block text-muted">{f.text}</span>
              </span>
            </label>
          ))}
          <div className="rounded-md border border-line bg-raised p-3">
            <div className="text-xs text-muted">Save to</div>
            <div className="break-all">{folder || '…'}</div>
            <Button className="mt-2" onClick={async () => setFolder((await pickExportFolder(folder)) ?? folder)}>
              Change folder
            </Button>
          </div>
          {error && <Banner tone="bad">{error}</Banner>}
          <div className="flex justify-end gap-2">
            <Button onClick={onClose}>Cancel</Button>
            <Button variant="primary" disabled={busy || !folder || chosen.size === 0} onClick={run}>
              {busy ? 'Saving…' : 'Export'}
            </Button>
          </div>
        </div>
      )}
      {written && error && <Banner tone="bad">{error}</Banner>}
    </Modal>
  )
}
