import { Check, ChevronDown } from 'lucide-react'
import { useEffect, useRef, useState } from 'react'
import type { HistoryEntry } from '../types'
import { actionLabel } from './history'
import { Badge, SearchBox } from './ui'

/** Chooses any History version as the timetable a change is applied to. */
export function VersionPicker({ entries, value, activeId, disabled, onChange }: {
  entries: HistoryEntry[]
  value: string | null
  activeId: string | null
  disabled?: boolean
  onChange: (id: string) => void
}) {
  const [open, setOpen] = useState(false)
  const [query, setQuery] = useState('')
  const root = useRef<HTMLDivElement>(null)
  const current = entries.find((e) => e.id === value)
  const latestId = entries.at(-1)?.id
  const needle = query.trim().toLowerCase()
  const found = [...entries]
    .reverse()
    .filter((e) => !needle || `#${e.version} ${e.name} ${actionLabel(e.action)} ${e.source_file ?? ''}`.toLowerCase().includes(needle))

  useEffect(() => {
    if (!open) return
    const outside = (e: PointerEvent) => {
      if (!root.current?.contains(e.target as Node)) setOpen(false)
    }
    const escape = (e: KeyboardEvent) => e.key === 'Escape' && setOpen(false)
    document.addEventListener('pointerdown', outside)
    document.addEventListener('keydown', escape)
    return () => {
      document.removeEventListener('pointerdown', outside)
      document.removeEventListener('keydown', escape)
    }
  }, [open])

  return (
    <div ref={root} className="relative w-80">
      <button
        type="button"
        aria-label="Base timetable"
        aria-expanded={open}
        disabled={disabled || entries.length === 0}
        onClick={() => {
          setQuery('')
          setOpen(!open)
        }}
        className={`flex h-9 w-full items-center gap-2 rounded-lg border bg-surface pr-2.5 pl-3 text-left text-[13px] transition-colors disabled:opacity-50 ${
          open ? 'border-accent' : 'border-line hover:border-muted'
        }`}
      >
        <span className="shrink-0 text-muted">Base</span>
        <span className="min-w-0 flex-1 truncate font-medium">{current?.name ?? 'No saved versions'}</span>
        {current && <span className="shrink-0 rounded-md bg-raised px-1.5 text-[11px] leading-5 font-semibold text-muted tabular-nums">#{current.version}</span>}
        <ChevronDown size={14} className="shrink-0 text-muted" />
      </button>
      {open && (
        <div className="absolute top-full left-0 z-30 mt-1.5 w-full min-w-96 rounded-xl border border-line bg-surface p-1.5 shadow-2xl">
          {entries.length > 6 && (
            <div className="flex pb-1.5">
              <SearchBox value={query} onChange={setQuery} placeholder="Search versions" />
            </div>
          )}
          <ul className="m-0 max-h-80 list-none overflow-y-auto p-0">
            {found.length === 0 && <li className="px-2.5 py-3 text-center text-xs text-muted">No version matches.</li>}
            {found.map((e) => (
              <li key={e.id}>
                <button
                  type="button"
                  onClick={() => {
                    setOpen(false)
                    if (e.id !== value) onChange(e.id)
                  }}
                  className="flex w-full items-center gap-2.5 rounded-lg px-2.5 py-1.5 text-left hover:bg-raised"
                >
                  <span className="w-9 shrink-0 font-mono text-xs text-muted tabular-nums">#{e.version}</span>
                  <span className="min-w-0 flex-1">
                    <span className="block truncate text-[13px] font-medium">{e.name}</span>
                    <span className="block text-xs text-muted">{actionLabel(e.action)}</span>
                  </span>
                  {e.id === activeId ? <Badge tone="accent">Active</Badge> : e.id === latestId && <Badge>Latest</Badge>}
                  <Check size={15} className={`shrink-0 text-accent ${e.id === value ? '' : 'invisible'}`} />
                </button>
              </li>
            ))}
          </ul>
        </div>
      )}
    </div>
  )
}
