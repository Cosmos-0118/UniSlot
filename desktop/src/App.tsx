import { getCurrentWebview } from '@tauri-apps/api/webview'
import { CalendarDays, Download, FileInput, GitPullRequestArrow, History, Palette, RefreshCw, Tags, Play, TriangleAlert, Users } from 'lucide-react'
import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react'
import { api, pickSnapshotFolder, pickWorkbook } from './api'
import { ClashesView } from './components/ClashesView'
import { ExportModal } from './components/ExportModal'
import { HistoryView } from './components/HistoryView'
import { ImportView } from './components/ImportView'
import { LateRectifyView, type ChangeMode, type Pending } from './components/LateRectifyView'
import { NomenclatureView } from './components/NomenclatureView'
import { SolvePanel } from './components/SolvePanel'
import { StudentsView } from './components/StudentsView'
import { ThemeMenu } from './components/ThemeMenu'
import { TimetableView } from './components/TimetableView'
import { TitleBar, type DocumentSummary } from './components/TitleBar'
import { Toaster, useToasts } from './components/Toaster'
import { UpdateDialog, useUpdater } from './components/Updater'
import { Badge } from './components/ui'
import { applyTheme, initialThemeId } from './themes'
import type { DataReport, HistoryState, NomenclatureRow, Progress, Settings, Solved, SolveReport, WorkspaceView } from './types'

type Screen = 'import' | 'solve' | 'timetable' | 'clashes' | 'students' | 'changes' | 'history' | 'names'

const NAV = [
  { id: 'import', label: 'Import', icon: FileInput, needsTimetable: false },
  { id: 'solve', label: 'Solve', icon: Play, needsTimetable: false },
  { id: 'timetable', label: 'Timetable', icon: CalendarDays, needsTimetable: true },
  { id: 'clashes', label: 'Clashes', icon: TriangleAlert, needsTimetable: true },
  { id: 'students', label: 'Students', icon: Users, needsTimetable: true },
  { id: 'changes', label: 'Late & Rectify', icon: GitPullRequestArrow, needsTimetable: true },
  { id: 'history', label: 'History', icon: History, needsTimetable: false },
  { id: 'names', label: 'Nomenclature', icon: Tags, needsTimetable: false },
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
  const updater = useUpdater()
  const [dragging, setDragging] = useState(false)
  /** What the export dialog is saving; a History version or the open timetable. */
  const [exporting, setExporting] = useState<{ historyId?: string; title?: string } | null>(null)
  const [history, setHistory] = useState<HistoryState>({ active_id: null, entries: [] })
  /** A base chosen for Late & Rectify; until then it follows the active version. */
  const [pickedBase, setPickedBase] = useState<string | null>(null)
  const [changeMode, setChangeMode] = useState<ChangeMode>('late')
  const [pending, setPending] = useState<Pending | null>(null)
  const [names, setNames] = useState<NomenclatureRow[]>([])

  useLayoutEffect(() => applyTheme(theme), [theme])

  const baseId = pickedBase ?? view?.active_history_id ?? null
  const refreshHistory = useCallback(() => api.history().then(setHistory, () => {}), [])

  // A new or newly activated version becomes the base, and a preview against the old one is dropped.
  useEffect(() => {
    setPickedBase(null)
    setPending(null)
  }, [view?.active_history_id])

  useEffect(() => {
    api.workspace().then(setView, () => {})
    void refreshHistory()
    const unlisten = api.onProgress((p) => setEvents((list) => [...list, p]))
    return () => void unlisten.then((off) => off())
  }, [refreshHistory])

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
      // Every operation that changes History goes through here.
      await refreshHistory()
      setBusy(false)
    }
  }, [notify, refreshHistory])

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

  /** A null path compares the file already on screen with another base. */
  const previewChange = async (mode: ChangeMode, path: string | null, base: string | null = baseId) => {
    const done = await attempt(async () => {
      if (path) setPending(null)
      setPending(
        mode === 'late'
          ? { mode, preview: await api.previewLate(path, base) }
          : { mode, preview: await api.previewRectify(path, base) },
      )
    })
    if (!done) setPending(null)
  }

  const chooseBase = (id: string) => {
    setPickedBase(id === view?.active_history_id ? null : id)
    if (pending) void previewChange(pending.mode, null, id)
  }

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

  const activate = (id: string) =>
    attempt(async () => {
      const next = await api.activateHistory(id)
      setView(next)
      setReport(null)
      setEvents([])
      notify({ tone: 'good', title: `Now showing #${next.active_version} · ${next.active_name}` })
    })

  /** Failures are shown inside the version popup, which covers the toasts. */
  const rename = async (id: string, name: string) => {
    const next = await api.renameHistory(id, name)
    setHistory(next)
    const renamed = next.entries.find((e) => e.id === id)?.name ?? name
    setView((v) => (v && v.active_history_id === id ? { ...v, active_name: renamed } : v))
  }

  const rectifyFrom = async (id: string) => {
    // Late & Rectify needs an open timetable.
    if (!view && !(await activate(id))) return
    setPickedBase(id === view?.active_history_id ? null : id)
    setPending(null)
    setScreen('changes')
  }

  const solve = async (name: string) => {
    setSolving(true)
    setEvents([])
    setReport(null)
    const extras = extrasText.split(/[,;\s]+/).filter(Boolean)
    const done = await attempt(async () => {
      show(await api.solve({ ...settings, saturday_extra_course_codes: extras }, name))
      notify({ tone: 'good', title: 'Timetable created' })
    })
    setSolving(false)
    return done
  }

  /** Short names show on the timetable, so it is read again after every change. */
  const changeNames = (action: () => Promise<NomenclatureRow[]>) =>
    attempt(async () => {
      setNames(await action())
      if (view) setView(await api.workspace())
    })

  const importNames = (path: string) =>
    changeNames(async () => {
      const { added, rows } = await api.importNomenclature(path)
      notify({ tone: 'good', title: `Imported ${added} short name${added === 1 ? '' : 's'}` })
      return rows
    })

  // The list marks the programs in the open timetable, so it follows the active version.
  useEffect(() => {
    if (screen === 'names') api.nomenclature().then(setNames, () => {})
  }, [screen, view?.active_history_id])

  // Dropped files are routed by the screen on show; the ref keeps one stable listener.
  const onDrop = useRef((_path: string) => {})
  onDrop.current = (path: string) => {
    if (busy) return
    const lower = path.toLowerCase()
    if (!lower.endsWith('.xlsx')) {
      if (lower.endsWith('.json') || !/\.[a-z0-9]{1,5}$/.test(lower)) void openSaved(path)
      else notify({ tone: 'bad', title: 'Unsupported file', message: 'Drop an .xlsx workbook or a saved UniSlot folder.' })
    } else if (screen === 'names') void importNames(path)
    else if (screen === 'changes' && view) void previewChange(changeMode, path)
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

  const current = view || screen === 'solve' || screen === 'history' || screen === 'names' ? screen : 'import'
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
          label: view.active_version === null ? undefined : `#${view.active_version} · ${view.active_name}`,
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
        update={updater.check?.update?.version ?? null}
        updatePercent={updater.percent}
        onShowUpdate={updater.show}
      />
      <div className="relative flex min-h-0 flex-1 overflow-clip pl-16">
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
              onClick={() => setExporting({})}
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
            <button type="button" className={`${navItem} text-muted hover:bg-raised hover:text-ink`} onClick={updater.checkNow}>
              <RefreshCw size={18} className="shrink-0" />
              <span className={navLabel}>Check for updates</span>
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
                onExport={() => setExporting({})}
              />
            )}
            {view && current === 'timetable' && <TimetableView view={view} busy={busy} onApply={apply} />}
            {view && current === 'clashes' && <ClashesView view={view} />}
            {current === 'names' && (
              <NomenclatureView
                rows={names}
                busy={busy}
                dragging={dragging}
                onSave={(program, short) => changeNames(() => api.saveNomenclature(program, short))}
                onRemove={(program) => void changeNames(() => api.removeNomenclature(program))}
                onImport={() => void pickWorkbook().then((path) => (path ? importNames(path) : null))}
              />
            )}
            {view && current === 'students' && <StudentsView view={view} busy={busy} onApply={apply} onUndo={undo} />}
            {view && current === 'changes' && (
              <LateRectifyView
                view={view}
                entries={history.entries}
                baseId={baseId}
                onBase={chooseBase}
                onShowHistory={() => setScreen('history')}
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
                onApplyLate={(choices, name) => void applyChange(() => api.applyLate(choices, name, pending!.preview.base.id))}
                onApplyRectify={(name) => void applyChange(() => api.applyRectify(name, pending!.preview.base.id))}
                onUndo={undo}
              />
            )}
            {current === 'history' && (
              <HistoryView
                history={history}
                busy={busy}
                exporting={exporting !== null}
                onRename={rename}
                onActivate={activate}
                onRectify={(id) => void rectifyFrom(id)}
                onRestore={(id, changes, name) => apply(() => api.restore(id, changes, name))}
                onExport={(entry) => setExporting({ historyId: entry.id, title: `Export #${entry.version} · ${entry.name}` })}
              />
            )}
          </div>
        </main>
      </div>
      {exporting && <ExportModal {...exporting} onClose={() => setExporting(null)} />}
      <UpdateDialog updater={updater} />
      <Toaster toasts={toasts} onDismiss={dismiss} />
    </div>
  )
}
