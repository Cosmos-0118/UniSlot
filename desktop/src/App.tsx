import { getCurrentWebview } from '@tauri-apps/api/webview'
import { CalendarDays, Download, FileInput, GitPullRequestArrow, Palette, Play, TriangleAlert, Users } from 'lucide-react'
import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react'
import { api, pickSnapshotFolder, pickWorkbook } from './api'
import { ClashesView } from './components/ClashesView'
import { ExportModal } from './components/ExportModal'
import { ImportView } from './components/ImportView'
import { LateRectifyView, type ChangeMode, type Pending } from './components/LateRectifyView'
import { SolvePanel } from './components/SolvePanel'
import { StudentsView } from './components/StudentsView'
import { ThemeMenu } from './components/ThemeMenu'
import { TimetableView } from './components/TimetableView'
import { TitleBar, type DocumentSummary } from './components/TitleBar'
import { Toaster, useToasts } from './components/Toaster'
import { Badge } from './components/ui'
import { applyTheme, initialThemeId } from './themes'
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

const navItem = 'relative flex w-full items-center gap-3 rounded-md px-[11px] py-2 text-left font-medium disabled:opacity-40'
const navLabel = 'whitespace-nowrap opacity-0 transition-opacity group-hover:opacity-100 group-has-[:focus-visible]:opacity-100 group-data-open:opacity-100'
export default function App() {
  const [screen, setScreen] = useState<Screen>('import')
  const [theme, setTheme] = useState(initialThemeId)
  const [pickingTheme, setPickingTheme] = useState(false)
  const closeThemeMenu = useCallback(() => setPickingTheme(false), [])
  const [data, setData] = useState<DataReport | null>(null)
  const [view, setView] = useState<WorkspaceView | null>(null)
  const [report, setReport] = useState<SolveReport | null>(null)
  const [events, setEvents] = useState<Progress[]>([])
  const [settings, setSettings] = useState<Settings>({ allow_saturday_for_math: false, saturday_extra_course_codes: [] })
  const [extrasText, setExtrasText] = useState('')
  const [busy, setBusy] = useState(false)
  const [solving, setSolving] = useState(false)
  const { toasts, notify, dismiss } = useToasts()
  const [dragging, setDragging] = useState(false)
  const [exporting, setExporting] = useState(false)
  const [changeMode, setChangeMode] = useState<ChangeMode>('late')
  const [pending, setPending] = useState<Pending | null>(null)

  useLayoutEffect(() => applyTheme(theme), [theme])

  useEffect(() => {
    api.workspace().then(setView, () => {})
    const unlisten = api.onProgress((p) => setEvents((list) => [...list, p]))
    return () => void unlisten.then((off) => off())
  }, [])

  /** Runs one backend action, showing its error. Returns whether it succeeded. */
  const attempt = useCallback(async (action: () => Promise<void>) => {
    setBusy(true)
    try {
      await action()
      return true
    } catch (e) {
      // The backend reports a stopped run as an error; to the user it is not one.
      if (String(e) === 'Cancelled.') notify({ tone: 'info', title: 'Stopped', message: 'Nothing was changed.' })
      else notify({ tone: 'bad', title: 'Something went wrong', message: String(e) })
      return false
    } finally {
      setBusy(false)
    }
  }, [notify])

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
      notify({ tone: 'good', title: 'Changes applied' })
    })

  const undo = () =>
    attempt(async () => {
      setView(await api.undo())
      setReport(null)
      setEvents([])
      notify({ tone: 'good', title: 'Change undone' })
    })

  const solve = async () => {
    setSolving(true)
    setEvents([])
    setReport(null)
    const extras = extrasText.split(/[,;\s]+/).filter(Boolean)
    await attempt(async () => {
      show(await api.solve({ ...settings, saturday_extra_course_codes: extras }))
      notify({ tone: 'good', title: 'Timetable created' })
    })
    setSolving(false)
  }

  // Dropped files are routed by the screen on show; the ref keeps one stable listener.
  const onDrop = useRef((_path: string) => {})
  onDrop.current = (path: string) => {
    if (busy) return
    const lower = path.toLowerCase()
    if (!lower.endsWith('.xlsx')) {
      if (lower.endsWith('.json') || !/\.[a-z0-9]{1,5}$/.test(lower)) void openSaved(path)
      else notify({ tone: 'bad', title: 'Unsupported file', message: 'Drop an .xlsx workbook or a saved UniSlot folder.' })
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
  const screenLabel = NAV.find((item) => item.id === current)?.label ?? 'Import'

  const chooseWorkbook = async () => {
    const path = await pickWorkbook()
    if (path) await importWorkbook(path)
  }

  const openFolder = async () => {
    const path = await pickSnapshotFolder()
    if (path) await openSaved(path)
  }

  const useDataDoc = (current === 'import' || current === 'solve') && data !== null
  const activeDocument: DocumentSummary | null = useDataDoc
    ? {
        name: data.file_name,
        students: data.stats.students,
        courses: data.stats.courses,
        registrations: data.stats.registrations,
        sections: data.stats.sections,
        hasErrors: !data.ok,
        errorCount: data.error_count,
        warningCount: data.warning_count,
      }
    : view
      ? {
          name: view.source_name,
          students: view.metrics.students,
          courses: view.metrics.courses,
          registrations: view.metrics.registrations,
          sections: view.metrics.sections,
        }
      : null

  return (
    <div className="flex h-full flex-col">
      <TitleBar
        screenLabel={screenLabel}
        document={activeDocument}
        busy={busy}
        onChooseWorkbook={() => void chooseWorkbook()}
        onOpenFolder={() => void openFolder()}
      />
      <div className="relative flex min-h-0 flex-1 pl-16">
        <nav className="group absolute inset-y-0 left-0 z-30 flex w-16 flex-col gap-1 overflow-hidden border-r border-line bg-chrome p-3 transition-[width,box-shadow] duration-150 hover:w-56 hover:shadow-2xl has-[:focus-visible]:w-56 has-[:focus-visible]:shadow-2xl data-open:w-56 data-open:shadow-2xl" data-open={pickingTheme || undefined}>
          {NAV.map(({ id, label, icon: Icon, needsTimetable }) => (
            <button
              key={id}
              type="button"
              disabled={needsTimetable && !view}
              aria-current={current === id ? 'page' : undefined}
              className={`${navItem} ${current === id ? 'bg-accent-soft text-accent' : 'text-ink hover:bg-raised'}`}
              onClick={() => setScreen(id)}
            >
              <Icon size={18} className="shrink-0" />
              <span className={navLabel}>{label}</span>
              {id === 'clashes' && view && view.metrics.red_students > 0 && (
                <>
                  <span className="absolute right-2 top-2 size-2 rounded-full bg-bad group-hover:hidden group-has-[:focus-visible]:hidden group-data-open:hidden" />
                  <span className={`ml-auto ${navLabel}`}>
                    <Badge tone="bad">{view.metrics.red_students}</Badge>
                  </span>
                </>
              )}
            </button>
          ))}
          <div className="mt-auto space-y-1">
            <button
              type="button"
              disabled={!view || busy}
              className={`${navItem} bg-accent text-accent-ink hover:brightness-110`}
              onClick={() => setExporting(true)}
            >
              <Download size={18} className="shrink-0" />
              <span className={navLabel}>Export</span>
            </button>
            <button
              type="button"
              className={`${navItem} text-muted hover:bg-raised hover:text-ink`}
              data-theme-trigger
              aria-expanded={pickingTheme}
              onClick={() => setPickingTheme((open) => !open)}
            >
              <Palette size={18} className="shrink-0" />
              <span className={navLabel}>Theme</span>
            </button>
          </div>
        </nav>
        {pickingTheme && <ThemeMenu current={theme} onPick={setTheme} onClose={closeThemeMenu} />}

        <main className="relative flex min-w-0 flex-1 flex-col">
          <div className="min-h-0 flex-1">
            {current === 'import' && (
              <ImportView
                report={data}
                busy={busy}
                dragging={dragging}
                onChooseWorkbook={() => void chooseWorkbook()}
                onOpenFolder={() => void openFolder()}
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
                onShowClashes={() => setScreen('clashes')}
                onExport={() => setExporting(true)}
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
                dragging={dragging}
                onCancel={() => setPending(null)}
                onShowTimetable={() => setScreen('timetable')}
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
      </div>
      {exporting && <ExportModal onClose={() => setExporting(false)} />}
      <Toaster toasts={toasts} onDismiss={dismiss} />
    </div>
  )
}
