import { GitBranch, History, SearchX } from 'lucide-react'
import { useState } from 'react'
import type { HistoryEntry, HistoryState } from '../types'
import { Dropdown } from './Dropdown'
import { actionIcon, actionLabel, dayOf, timeOf } from './history'
import { HistoryDetailPopup } from './HistoryDetailPopup'
import { Placeholder, SearchBox } from './ui'

type Filter = 'all' | 'solve' | 'late' | 'rectify' | 'edit' | 'open'

const FILTERS: { value: Filter; label: string }[] = [
  { value: 'all', label: 'All changes' },
  { value: 'solve', label: 'Timetable created' },
  { value: 'late', label: 'Late enrollment' },
  { value: 'rectify', label: 'Rectification' },
  { value: 'edit', label: 'Course edits' },
  { value: 'open', label: 'Opened' },
]

const kind = (action: string) => (action === 'fix-course' || action === 'drop-course' ? 'edit' : action)

/** Theme colour of each kind of change on the timeline; anything else stays neutral. */
const NODE: Record<string, string> = {
  solve: 'bg-good-soft text-good',
  late: 'bg-accent-soft text-accent',
  rectify: 'bg-warn-soft text-warn',
  'drop-course': 'bg-bad-soft text-bad',
}

function Row({ entry: e, active, first, last, onOpen }: {
  entry: HistoryEntry
  active: boolean
  /** The rail stops at the first and last change of a day. */
  first: boolean
  last: boolean
  onOpen: () => void
}) {
  const Icon = actionIcon(e.action)
  const clashes = e.metrics_after.red_students
  const delta = e.metrics_before ? clashes - e.metrics_before.red_students : 0
  const rail = 'absolute left-[13px] w-0.5 bg-line'
  return (
    <li className="relative flex gap-3 py-1">
      {!first && <span aria-hidden className={`${rail} top-0 h-3`} />}
      {!last && <span aria-hidden className={`${rail} top-12 bottom-0`} />}
      <span
        aria-hidden
        className={`mt-3.5 flex size-7 shrink-0 items-center justify-center rounded-full ${
          active ? 'bg-accent text-accent-ink ring-4 ring-accent-soft' : (NODE[e.action] ?? 'bg-raised text-muted')
        }`}
      >
        <Icon size={14} />
      </span>
      <button
        type="button"
        onClick={onOpen}
        aria-current={active || undefined}
        className={`flex min-w-0 flex-1 items-center gap-4 rounded-xl border px-4 py-2.5 text-left transition-colors ${
          active ? 'border-accent/60 bg-accent/10 hover:bg-accent/15' : 'border-transparent hover:border-line hover:bg-surface'
        }`}
      >
        <span className="min-w-0 flex-1">
          <span className="flex items-center gap-2">
            <span className="truncate font-semibold">{e.name}</span>
            {active && (
              <span className="shrink-0 rounded-full bg-accent px-2 py-px text-[11px] font-semibold text-accent-ink">Active</span>
            )}
          </span>
          <span className="mt-0.5 flex items-center gap-2 text-xs text-muted">
            <span className="font-mono tabular-nums">#{e.version}</span>
            <span aria-hidden>·</span>
            {actionLabel(e.action)}
            {e.parent_version !== null && e.parent_version !== e.version - 1 && (
              <span className="flex items-center gap-1 rounded-md bg-raised px-1.5">
                <GitBranch size={11} /> from #{e.parent_version}
              </span>
            )}
          </span>
        </span>
        <span className="shrink-0 text-right text-xs text-muted tabular-nums">
          <span className="block">{timeOf(e.created_at)}</span>
          <span className="mt-0.5 flex items-center justify-end gap-1.5">
            {delta !== 0 && (
              <span className={`font-semibold ${delta < 0 ? 'text-good' : 'text-bad'}`}>
                {delta < 0 ? '\u2212' : '+'}
                {Math.abs(delta)}
              </span>
            )}
            {clashes} with a clash
          </span>
        </span>
      </button>
    </li>
  )
}

export function HistoryView({ history, busy, exporting, onRename, onActivate, onRectify, onExport }: {
  history: HistoryState
  busy: boolean
  /** The export dialog takes the details popup's place, and the popup returns when it closes. */
  exporting: boolean
  onRename: (id: string, name: string) => Promise<void>
  onActivate: (id: string) => Promise<boolean>
  onRectify: (id: string) => void
  onExport: (entry: HistoryEntry) => void
}) {
  const [query, setQuery] = useState('')
  const [filter, setFilter] = useState<Filter>('all')
  const [selected, setSelected] = useState<string | null>(null)
  const needle = query.trim().toLowerCase()

  const found = [...history.entries]
    .reverse()
    .filter(
      (e) =>
        (filter === 'all' || kind(e.action) === filter) &&
        (!needle || `#${e.version} ${e.name} ${e.source_file ?? ''} ${actionLabel(e.action)}`.toLowerCase().includes(needle)),
    )
  const days = new Map<string, HistoryEntry[]>()
  for (const e of found) {
    const day = dayOf(e.created_at)
    const list = days.get(day)
    if (list) list.push(e)
    else days.set(day, [e])
  }
  const entry = history.entries.find((e) => e.id === selected)

  if (history.entries.length === 0) {
    return (
      <Placeholder icon={History} title="No history yet">
        Every timetable you create, open or change is kept here.
      </Placeholder>
    )
  }

  return (
    <div className="flex h-full min-h-0 flex-col">
      <div className="flex flex-wrap items-center gap-2 px-5 pt-3 pb-4">
        <div className="flex w-80">
          <SearchBox value={query} onChange={setQuery} placeholder="Search by name, file or action" />
        </div>
        <Dropdown label="Kind of change" value={filter} options={FILTERS} onChange={setFilter} />
        <span className="ml-auto text-xs text-muted tabular-nums">
          {history.entries.length} version{history.entries.length === 1 ? '' : 's'}
        </span>
      </div>

      {found.length === 0 && (
        <div className="min-h-0 flex-1">
          <Placeholder icon={SearchX} title="No version matches">
            Try a different search or filter.
          </Placeholder>
        </div>
      )}
      <div className={`min-h-0 flex-1 overflow-y-auto px-5 pb-5 ${found.length === 0 ? 'hidden' : ''}`}>
        <div className="mx-auto w-full max-w-3xl">
          {[...days].map(([day, list]) => (
            <section key={day} className="pb-3">
              <h2 className="sticky top-0 z-10 m-0 flex items-center gap-3 bg-app py-2.5 text-xs font-semibold">
                {day}
                <span aria-hidden className="h-px flex-1 bg-line" />
                <span className="font-normal text-muted tabular-nums">
                  {list.length} change{list.length === 1 ? '' : 's'}
                </span>
              </h2>
              <ol className="m-0 list-none p-0">
                {list.map((e, i) => (
                  <Row
                    key={e.id}
                    entry={e}
                    active={e.id === history.active_id}
                    first={i === 0}
                    last={i === list.length - 1}
                    onOpen={() => setSelected(e.id)}
                  />
                ))}
              </ol>
            </section>
          ))}
        </div>
      </div>
      {entry && !exporting && (
        <HistoryDetailPopup
          entry={entry}
          active={entry.id === history.active_id}
          busy={busy}
          onClose={() => setSelected(null)}
          onSelect={setSelected}
          onRename={(name) => onRename(entry.id, name)}
          onActivate={async () => {
            if (await onActivate(entry.id)) setSelected(null)
          }}
          onRectify={() => onRectify(entry.id)}
          onExport={() => onExport(entry)}
        />
      )}
    </div>
  )
}
