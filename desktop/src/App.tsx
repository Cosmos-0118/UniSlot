import { getCurrentWebview } from '@tauri-apps/api/webview'
import { CalendarDays, Download, FileInput, GitPullRequestArrow, Moon, Play, Sun, TriangleAlert, Users, X } from 'lucide-react'
import { useCallback, useEffect, useRef, useState } from 'react'
import { api, pickSnapshotFolder, pickWorkbook } from './api'
import { ClashesView } from './components/ClashesView'
import { ExportModal } from './components/ExportModal'
import { ImportView } from './components/ImportView'
import { LateRectifyView, type ChangeMode, type Pending } from './components/LateRectifyView'
import { SolvePanel } from './components/SolvePanel'
import { StudentsView } from './components/StudentsView'
import { TimetableView } from './components/TimetableView'
import { Badge, Button } from './components/ui'
import type { DataReport, Progress, Settings, Solved, SolveReport, WorkspaceView } from './types'

type Screen = 'import' | 'solve' | 'timetable' | 'clashes' | 'students' | 'changes'

const NAV = [
  { id: 'import', label: 'Import', icon: FileInput, needsTimetable: false },
  { id: 'solve', label: 'Solve', icon: Play, needsTimetable: false },
  { id: 'timetable', label: 'Timetable', icon: CalendarDays, needsTimetable: true },
  { id: 'clashes', label: 'Clashes', icon: TriangleAlert, needsTimetable: true },
  { id: 'students', label: 'Students', icon: Users, needsTimetable: true },
  { id: 'changes', label: 'Late & Rectify', icon: GitPullRequestArrow, needsTimetable: true },
] as const

function initialTheme(): 'light' | 'dark' {
  try {
    const saved = localStorage.getItem('unislot-theme')
    if (saved === 'light' || saved === 'dark') return saved
  } catch {
    // Storage can be unavailable; fall back to the system preference.
  }
  return window.matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light'
}

export default function App() {
  const [screen, setScreen] = useState<Screen>('import')
  const [theme, setTheme] = useState(initialTheme)
  const [data, setData] = useState<DataReport | null>(null)
  const [view, setView] = useState<WorkspaceView | null>(null)
  const [report, setReport] = useState<SolveReport | null>(null)
  const [events, setEvents] = useState<Progress[]>([])
  const [settings, setSettings] = useState<Settings>({ allow_saturday_for_math: false, saturday_extra_course_codes: [] })
  const [extrasText, setExtrasText] = useState('')
  const [busy, setBusy] = useState(false)
  const [solving, setSolving] = useState(false)
  const [error, setError] = useState('')
  const [dragging, setDragging] = useState(false)
  const [exporting, setExporting] = useState(false)
  const [changeMode, setChangeMode] = useState<ChangeMode>('late')
  const [pending, setPending] = useState<Pending | null>(null)

  useEffect(() => {
    document.documentElement.dataset.theme = theme
    try {
      localStorage.setItem('unislot-theme', theme)
    } catch {
      // Theme just is not remembered.
    }
  }, [theme])

  useEffect(() => {
    api.workspace().then(setView, () => {})
    const unlisten = api.onProgress((p) => setEvents((list) => [...list, p]))
    return () => void unlisten.then((off) => off())
  }, [])

  /** Runs one backend action, showing its error. Returns whether it succeeded. */
  const attempt = useCallback(async (action: () => Promise<void>) => {
    setBusy(true)
    setError('')
    try {
      await action()
      return true
    } catch (e) {
      setError(String(e))
      return false
    } finally {
      setBusy(false)
    }
  }, [])

  const importWorkbook = (path: string) =>
    attempt(async () => {
      setData(null)
      setData(await api.inspect(path))
      setEvents([])
      setReport(null)
      setScreen('import')
    })

  const openSaved = (path: string) =>
    attempt(async () => {
      setView(await api.openSnapshot(path))
      setReport(null)
      setEvents([])
      setData(null)
      setPending(null)
      setScreen('timetable')
    })

  const previewChange = (mode: ChangeMode, path: string) =>
    attempt(async () => {
      setPending(null)
      setPending(
        mode === 'late'
          ? { mode, preview: await api.previewLate(path) }
          : { mode, preview: await api.previewRectify(path) },
      )
    })

  const show = (result: Solved) => {
    setView(result.view)
    setReport(result.report)
  }

  const apply = (action: () => Promise<Solved>) => attempt(async () => show(await action()))

  const applyChange = (action: () => Promise<Solved>) =>
    attempt(async () => {
      setEvents([])
      show(await action())
      setPending(null)
    })

  const undo = () =>
    attempt(async () => {
      setView(await api.undo())
      setReport(null)
      setEvents([])
    })

  const solve = async () => {
    setSolving(true)
    setEvents([])
    setReport(null)
    const extras = extrasText.split(/[,;\s]+/).filter(Boolean)
    await attempt(async () => show(await api.solve({ ...settings, saturday_extra_course_codes: extras })))
    setSolving(false)
  }

  // Dropped files are routed by the screen on show; the ref keeps one stable listener.
  const onDrop = useRef((_path: string) => {})
  onDrop.current = (path: string) => {
    if (busy) return
    const lower = path.toLowerCase()
    if (!lower.endsWith('.xlsx')) {
      if (lower.endsWith('.json') || !/\.[a-z0-9]{1,5}$/.test(lower)) void openSaved(path)
      else setError('Drop an .xlsx workbook or a saved UniSlot folder.')
    } else if (screen === 'changes' && view) void previewChange(changeMode, path)
    else void importWorkbook(path)
  }

  useEffect(() => {
    const unlisten = getCurrentWebview().onDragDropEvent(({ payload }) => {
      if (payload.type === 'enter' || payload.type === 'over') setDragging(true)
      else {
        setDragging(false)
        if (payload.type === 'drop' && payload.paths[0]) onDrop.current(payload.paths[0])
      }
    })
    return () => void unlisten.then((off) => off())
  }, [])

  const current = view ? screen : screen === 'solve' ? 'solve' : 'import'

  return (
    <div className="flex h-full">
      <nav className="flex w-52 shrink-0 flex-col gap-1 border-r border-line bg-surface p-3">
        <div className="mb-3 px-2">
          <div className="text-lg font-bold text-accent">UniSlot</div>
          <div className="text-xs text-muted">Evening timetables</div>
        </div>
        {NAV.map(({ id, label, icon: Icon, needsTimetable }) => (
          <button
            key={id}
            type="button"
            disabled={needsTimetable && !view}
            aria-current={current === id ? 'page' : undefined}
            className={`flex items-center gap-3 rounded-md px-3 py-2 text-left font-medium disabled:opacity-40 ${
              current === id ? 'bg-accent-soft text-accent' : 'text-ink hover:bg-raised'
            }`}
            onClick={() => setScreen(id)}
          >
            <Icon size={18} /> {label}
            {id === 'clashes' && view && view.metrics.red_students > 0 && (
              <span className="ml-auto">
                <Badge tone="bad">{view.metrics.red_students}</Badge>
              </span>
            )}
          </button>
        ))}
        <div className="mt-auto space-y-2">
          <Button variant="primary" className="w-full" disabled={!view || busy} onClick={() => setExporting(true)}>
            <Download size={16} /> Export
          </Button>
          <Button variant="ghost" className="w-full" onClick={() => setTheme(theme === 'dark' ? 'light' : 'dark')}>
            {theme === 'dark' ? <Sun size={16} /> : <Moon size={16} />}
            {theme === 'dark' ? 'Light theme' : 'Dark theme'}
          </Button>
        </div>
      </nav>

      <main className="relative flex min-w-0 flex-1 flex-col">
        {error && (
          <div role="alert" className="flex items-start gap-3 border-b border-line bg-bad-soft px-6 py-3 text-bad">
            <TriangleAlert size={18} className="mt-0.5 shrink-0" />
            <span className="flex-1">{error}</span>
            <button type="button" aria-label="Dismiss" onClick={() => setError('')}>
              <X size={16} />
            </button>
          </div>
        )}
        <div className="min-h-0 flex-1">
          {current === 'import' && (
            <ImportView
              report={data}
              busy={busy}
              dragging={dragging}
              onChooseWorkbook={async () => {
                const path = await pickWorkbook()
                if (path) await importWorkbook(path)
              }}
              onOpenFolder={async () => {
                const path = await pickSnapshotFolder()
                if (path) await openSaved(path)
              }}
              onContinue={() => setScreen('solve')}
            />
          )}
          {current === 'solve' && (
            <SolvePanel
              data={data}
              view={view}
              report={report}
              events={events}
              solving={solving}
              settings={settings}
              extrasText={extrasText}
              onExtrasText={setExtrasText}
              onSettings={setSettings}
              onSolve={solve}
              onCancel={() => void api.cancel()}
              onImport={() => setScreen('import')}
              onShowTimetable={() => setScreen('timetable')}
            />
          )}
          {view && current === 'timetable' && <TimetableView view={view} />}
          {view && current === 'clashes' && <ClashesView view={view} />}
          {view && current === 'students' && <StudentsView view={view} busy={busy} onApply={apply} onUndo={undo} />}
          {view && current === 'changes' && (
            <LateRectifyView
              view={view}
              mode={changeMode}
              pending={pending}
              busy={busy}
              onMode={(m) => {
                setChangeMode(m)
                setPending(null)
              }}
              onChoose={async () => {
                const path = await pickWorkbook()
                if (path) await previewChange(changeMode, path)
              }}
              onApplyLate={(strategy) => void applyChange(() => api.applyLate(strategy))}
              onApplyRectify={() => void applyChange(api.applyRectify)}
              onUndo={undo}
            />
          )}
        </div>
      </main>
      {exporting && <ExportModal onClose={() => setExporting(false)} />}
    </div>
  )
}
