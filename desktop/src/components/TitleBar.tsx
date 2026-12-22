import { getCurrentWindow } from '@tauri-apps/api/window'
import { ChevronDown, Copy, FileSpreadsheet, FolderOpen, Minus, Square, X } from 'lucide-react'
import { useEffect, useRef, useState } from 'react'
import { PixelWordmark } from './PixelWordmark'

export interface DocumentSummary {
  name: string
  /** The open History version, shown in place of the file name. */
  label?: string
  students: number
  courses: number
  registrations: number
  sections: number
  hasErrors?: boolean
  errorCount?: number
  warningCount?: number
}

const control = 'flex h-full w-11 items-center justify-center text-muted transition-colors'
const menuItem =
  'flex w-full items-center gap-2 rounded-md px-2 py-1.5 text-left text-xs text-ink transition-colors hover:bg-raised disabled:opacity-40'

/** Replaces the native caption bar; the window is created with `decorations: false`. */
export function TitleBar({
  screenLabel,
  document,
  busy,
  onChooseWorkbook,
  onOpenFolder,
  update,
  updatePercent,
  onShowUpdate,
}: {
  screenLabel: string
  document: DocumentSummary | null
  busy: boolean
  onChooseWorkbook: () => void
  onOpenFolder: () => void
  /** Version of a newer release, if one was found. */
  update: string | null
  updatePercent: number | null
  onShowUpdate: () => void
}) {
  const [maximized, setMaximized] = useState(false)
  const [menuOpen, setMenuOpen] = useState(false)
  const menuRoot = useRef<HTMLDivElement>(null)

  useEffect(() => {
    const appWindow = getCurrentWindow()
    const sync = () => void appWindow.isMaximized().then(setMaximized)
    sync()
    const unlisten = appWindow.onResized(sync)
    return () => void unlisten.then((off) => off())
  }, [])

  useEffect(() => {
    if (!menuOpen) return
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setMenuOpen(false)
    }
    const onPointer = (e: PointerEvent) => {
      if (!menuRoot.current?.contains(e.target as Node)) setMenuOpen(false)
    }
    window.addEventListener('keydown', onKey)
    window.addEventListener('pointerdown', onPointer)
    return () => {
      window.removeEventListener('keydown', onKey)
      window.removeEventListener('pointerdown', onPointer)
    }
  }, [menuOpen])

  useEffect(() => {
    if (!document) setMenuOpen(false)
  }, [document])

  const counts = document
    ? ([
        ['Students', document.students],
        ['Courses', document.courses],
        ['Registrations', document.registrations],
        ['Sections', document.sections],
      ] as const)
    : null

  return (
    <header className="relative z-50 flex h-9 shrink-0 select-none items-center border-b border-line bg-chrome">
      <div data-tauri-drag-region className="flex h-full shrink-0 items-center gap-2.5 pl-4 pr-1.5">
        {/* Clicks fall through to the drag region. */}
        <span className="pointer-events-none flex">
          <PixelWordmark />
        </span>
        <span aria-hidden className="pointer-events-none text-xs text-muted/40">
          /
        </span>
      </div>

      {document && (
        <div ref={menuRoot} className="relative flex items-center">
          <button
            type="button"
            aria-haspopup="dialog"
            aria-expanded={menuOpen}
            title={document.label ?? document.name}
            onClick={() => setMenuOpen((open) => !open)}
            className={`flex max-w-[min(26rem,36vw)] items-center gap-1.5 rounded px-2 py-1 text-xs font-medium transition-colors ${
              menuOpen ? 'bg-raised text-ink' : 'text-muted hover:bg-raised hover:text-ink'
            }`}
          >
            <FileSpreadsheet size={13} className={`shrink-0 ${document.hasErrors ? 'text-bad' : 'text-accent'}`} />
            <span className="truncate">{document.label ?? document.name}</span>
            <ChevronDown size={12} className={`shrink-0 opacity-70 transition-transform ${menuOpen ? 'rotate-180' : ''}`} />
          </button>

          {menuOpen && counts && (
            <div
              role="dialog"
              aria-label="Workbook details and actions"
              className="absolute left-0 top-[calc(100%+6px)] z-50 w-72 rounded-lg border border-line bg-surface p-2.5 shadow-xl"
            >
              <div className="px-1">
                <div className="break-all text-xs font-semibold text-ink">{document.label ?? document.name}</div>
                {document.label && document.name && <div className="mt-0.5 break-all text-[11px] text-muted">{document.name}</div>}
                {document.hasErrors ? (
                  <div className="mt-1 text-xs text-bad">
                    {document.errorCount ?? 1} error{(document.errorCount ?? 1) === 1 ? '' : 's'} — fix in Excel, then replace.
                  </div>
                ) : (document.warningCount ?? 0) > 0 ? (
                  <div className="mt-1 text-xs text-warn tabular-nums">
                    {document.warningCount} warning{document.warningCount === 1 ? '' : 's'}
                  </div>
                ) : null}
              </div>

              <dl className="m-0 mt-2 grid grid-cols-2 gap-1.5 rounded-md bg-app/60 p-2">
                {counts.map(([label, value]) => (
                  <div key={label} className="flex items-baseline justify-between gap-2 px-1 py-0.5">
                    <dt className="text-[11px] text-muted">{label}</dt>
                    <dd className="m-0 text-xs font-semibold tabular-nums text-ink">{value.toLocaleString()}</dd>
                  </div>
                ))}
              </dl>

              <div className="my-2 border-t border-line" />

              <div className="space-y-0.5">
                <button
                  type="button"
                  disabled={busy}
                  className={menuItem}
                  onClick={() => {
                    setMenuOpen(false)
                    onChooseWorkbook()
                  }}
                >
                  <FileSpreadsheet size={14} className="shrink-0 text-muted" />
                  <span>Replace file…</span>
                </button>
                <button
                  type="button"
                  disabled={busy}
                  className={menuItem}
                  onClick={() => {
                    setMenuOpen(false)
                    onOpenFolder()
                  }}
                >
                  <FolderOpen size={14} className="shrink-0 text-muted" />
                  <span>Open saved timetable…</span>
                </button>
              </div>
            </div>
          )}
        </div>
      )}

      <div data-tauri-drag-region className="flex h-full min-w-8 flex-1 items-center gap-2 pl-1.5 pr-3">
        {document && (
          <span aria-hidden className="pointer-events-none text-xs text-muted/40">
            /
          </span>
        )}
        <span className="pointer-events-none truncate text-xs font-medium text-ink">{screenLabel}</span>
      </div>

      {update && (
        <button
          type="button"
          onClick={onShowUpdate}
          className="mr-2 rounded-full bg-accent-soft px-2.5 py-0.5 text-xs font-semibold text-accent hover:brightness-110"
        >
          {updatePercent === null ? `Update ${update}` : `Updating ${updatePercent}%`}
        </button>
      )}

      <button type="button" aria-label="Minimize" className={`${control} hover:bg-raised hover:text-ink`} onClick={() => void getCurrentWindow().minimize()}>
        <Minus size={15} />
      </button>
      <button type="button" aria-label={maximized ? 'Restore' : 'Maximize'} className={`${control} hover:bg-raised hover:text-ink`} onClick={() => void getCurrentWindow().toggleMaximize()}>
        {maximized ? <Copy size={12} className="-scale-x-100" /> : <Square size={12} />}
      </button>
      <button type="button" aria-label="Close" className={`${control} hover:bg-[#e81123] hover:text-white`} onClick={() => void getCurrentWindow().close()}>
        <X size={15} />
      </button>
    </header>
  )
}
