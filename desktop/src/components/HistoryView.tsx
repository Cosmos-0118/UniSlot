import { CircleCheck, GitBranch, History, SearchX, TriangleAlert, Users, type LucideIcon } from 'lucide-react'
import { useState } from 'react'
import type { HistoryEntry, HistoryState } from '../types'
import { Dropdown } from './Dropdown'
import { actionIcon, actionLabel, dayOf, timeOf } from './history'
import { HistoryDetailPopup } from './HistoryDetailPopup'
import { RestoreDialog } from './RestoreDialog'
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

const kind = (action: string) => (['fix-course', 'drop-course', 'remove-student', 'restore'].includes(action) ? 'edit' : action)

/** Theme colour of each kind of change on the timeline; anything else stays neutral. */
const NODE: Record<string, string> = {
  solve: 'bg-good-soft text-good',
  late: 'bg-accent-soft text-accent',
  rectify: 'bg-warn-soft text-warn',
  'drop-course': 'bg-bad-soft text-bad',
  'remove-student': 'bg-bad-soft text-bad',
}

/** One figure of a version and how far it moved, in fixed slots so the columns line up down the list. */
function Stat({ icon: Icon, label, value, before, iconTone = 'text-muted', lowerIsBetter }: {
  icon: LucideIcon
  label: string
  value: number
  before?: number
  iconTone?: string
  lowerIsBetter?: boolean
}) {
  const delta = before === undefined ? 0 : value - before
  const tone = !lowerIsBetter ? 'text-muted' : delta < 0 ? 'text-good' : 'text-bad'
  return (
    <span className="flex items-center gap-2 tabular-nums" title={label}>
      <Icon size={14} aria-hidden className={`shrink-0 ${iconTone}`} />
      <span className="font-medium">{value.toLocaleString()}</span>
      <span className="sr-only">{label}</span>
      {delta !== 0 && (
        <span className={`text-xs ${tone}`}>
          {delta < 0 ? '\u2212' : '+'}
          {Math.abs(delta).toLocaleString()}
        </span>
      )}
    </span>
  )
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
  const before = e.metrics_before
  const clashes = e.metrics_after.red_students
  return (
    <li className="flex gap-2">
      <span aria-hidden className="flex w-9 shrink-0 flex-col items-center gap-1">
        <span className={`w-px flex-1 ${first ? '' : 'bg-line'}`} />
        <span className={`relative flex size-9 items-center justify-center rounded-xl ${active ? 'bg-accent text-accent-ink' : (NODE[e.action] ?? 'bg-raised text-muted')}`}>
          <Icon size={16} />
          {active && (
            // A "live" light marks the version that is open.
            <span className="absolute -top-1 -right-1 flex size-2.5">
              <span className="absolute inset-0 rounded-full bg-good motion-safe:animate-ping [animation-duration:2s]" />
              <span className="relative size-2.5 rounded-full bg-good ring-2 ring-app" />
            </span>
          )}
        </span>
        <span className={`w-px flex-1 ${last ? '' : 'bg-line'}`} />
      </span>
      <button
        type="button"
        onClick={onOpen}
        aria-current={active || undefined}
        className={`my-0.5 grid h-15 min-w-0 flex-1 grid-cols-[minmax(0,1fr)_7.5rem_6rem_4.5rem] items-center gap-4 rounded-xl px-3 text-left transition-colors ${
          active ? 'bg-linear-to-r from-accent/20 to-transparent hover:from-accent/30' : 'hover:bg-surface'
        }`}
      >
        <span className="min-w-0">
          <span className="block truncate font-semibold">
            {e.name}
            {active && <span className="sr-only"> (active)</span>}
          </span>
          <span className="mt-0.5 flex items-center gap-2 text-xs text-muted">
            <span className="truncate">{actionLabel(e.action)}</span>
            {e.parent_version !== null && e.parent_version !== e.version - 1 && (
              <span className="flex shrink-0 items-center gap-1" title={`Branched from #${e.parent_version}`}>
                <GitBranch size={11} /> #{e.parent_version}
              </span>
            )}
          </span>
        </span>
        <Stat icon={Users} label="students" value={e.metrics_after.students} before={before?.students} />
        <Stat
          icon={clashes ? TriangleAlert : CircleCheck}
          iconTone={clashes ? 'text-warn' : 'text-good'}
          label="students with a clash"
          value={clashes}
          before={before?.red_students}
          lowerIsBetter
        />
        <span className="justify-self-end text-xs text-muted tabular-nums">{timeOf(e.created_at)}</span>
      </button>
    </li>
  )
}
export function HistoryView({ history, busy, exporting, onRename, onActivate, onRectify, onRestore, onExport }: {
  history: HistoryState
  busy: boolean
  /** The export dialog takes the details popup's place, and the popup returns when it closes. */
  exporting: boolean
  onRename: (id: string, name: string) => Promise<void>
  onActivate: (id: string) => Promise<boolean>
  onRectify: (id: string) => void
  onRestore: (id: string, changes: string[], name: string) => Promise<boolean>
  onExport: (entry: HistoryEntry) => void
}) {
  const [query, setQuery] = useState('')
  const [restoring, setRestoring] = useState(false)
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

  // Only versions the open timetable grew out of can give registrations back.
  const earlier = new Set<string>()
  let step = history.entries.find((e) => e.id === history.active_id)?.parent_id
  while (step && !earlier.has(step)) {
    earlier.add(step)
    step = history.entries.find((e) => e.id === step)?.parent_id
  }

  if (history.entries.length === 0) {
    return (
      <Placeholder icon={History} title="No history yet">
        Every timetable you create, open or change is kept here.
      </Placeholder>
    )
  }

  return (
    <div className="flex h-full min-h-0 flex-col">
      <div className="px-5 pt-3 pb-2">
        <div className="mx-auto flex w-full max-w-3xl items-center gap-2">
          <SearchBox value={query} onChange={setQuery} placeholder="Search by name, file or action" />
          <Dropdown label="Kind of change" width="w-56" value={filter} options={FILTERS} onChange={setFilter} />
        </div>
      </div>
      {found.length === 0 && (
        <div className="min-h-0 flex-1">
          <Placeholder icon={SearchX} title="No version matches">
            Try a different search or filter.
          </Placeholder>
        </div>
      )}
      {/* A gutter on both sides keeps the column centred under the toolbar when the list scrolls.
          `relative` keeps the rows' hidden labels inside this scroller instead of stretching the window. */}
      <div className={`relative min-h-0 flex-1 overflow-y-auto px-5 pb-5 [scrollbar-gutter:stable_both-edges] ${found.length === 0 ? 'hidden' : ''}`}>
        <div className="mx-auto w-full max-w-3xl">
          {[...days].map(([day, list]) => (
            <section key={day} className="pb-3">
              <h2 className="sticky top-0 z-10 m-0 bg-app py-2.5 text-xs font-semibold text-muted">{day}</h2>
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
      {entry && !exporting && !restoring && (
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
          onRestore={earlier.has(entry.id) ? () => setRestoring(true) : undefined}
        />
      )}
      {entry && restoring && (
        <RestoreDialog
          entry={entry}
          busy={busy}
          onClose={() => setRestoring(false)}
          onRestore={async (changes, name) => {
            // Errors surface as a toast, so the dialogs get out of its way either way.
            await onRestore(entry.id, changes, name)
            setRestoring(false)
            setSelected(null)
          }}
        />
      )}
    </div>
  )
}
