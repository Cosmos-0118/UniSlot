import { FileSpreadsheet, Pencil, Plus, Trash2 } from 'lucide-react'
import { useDeferredValue, useMemo, useState } from 'react'
import type { NomenclatureRow } from '../types'
import { Dropdown } from './Dropdown'
import { head, row } from './list'
import { Button, Empty, field, Modal, SearchBox } from './ui'

const columns = 'grid-cols-[minmax(0,1fr)_15rem_6rem_4rem]'

const SOURCE: Record<NomenclatureRow['source'], { label: string; tone: string }> = {
  built_in: { label: 'Built-in', tone: 'text-muted' },
  custom: { label: 'Yours', tone: 'text-accent' },
  guessed: { label: 'Guessed', tone: 'text-warn' },
}

type Show = 'all' | 'timetable' | 'custom' | 'guessed'

const FILTERS: Record<Show, (r: NomenclatureRow) => boolean> = {
  all: () => true,
  timetable: (r) => r.in_timetable,
  custom: (r) => r.source === 'custom',
  guessed: (r) => r.source === 'guessed',
}

export function NomenclatureView({ rows, busy, dragging, onSave, onRemove, onImport }: {
  rows: NomenclatureRow[]
  busy: boolean
  dragging: boolean
  /** Resolves false when nothing was saved, so the dialog stays open. */
  onSave: (program: string, short: string) => Promise<boolean>
  onRemove: (program: string) => void
  onImport: () => void
}) {
  const [query, setQuery] = useState('')
  const [show, setShow] = useState<Show>('all')
  /** The entry in the dialog; an empty program is a new one. */
  const [editing, setEditing] = useState<{ program: string; short: string; fixed: boolean } | null>(null)
  const q = useDeferredValue(query.trim().toLowerCase())

  const found = useMemo(() => rows.filter((r) => !q || `${r.program} ${r.short}`.toLowerCase().includes(q)), [rows, q])
  const matches = found.filter(FILTERS[show])
  const count = (s: Show) => found.filter(FILTERS[s]).length
  const ready = editing !== null && editing.program.trim() !== '' && editing.short.trim() !== ''

  return (
    <div className={`flex h-full min-h-0 flex-col px-5 pt-3 pb-4 ${dragging ? 'bg-accent-soft' : ''}`}>
      <div className="flex flex-wrap items-center gap-2">
        <div className="flex w-80">
          <SearchBox value={query} onChange={setQuery} placeholder="Search program or short name" />
        </div>
        <Dropdown<Show>
          label="Show"
          width="w-56"
          value={show}
          onChange={setShow}
          options={[
            { value: 'all', label: 'All programs', count: count('all') },
            { value: 'timetable', label: 'In this timetable', count: count('timetable') },
            { value: 'custom', label: 'Added by you', count: count('custom') },
            { value: 'guessed', label: 'Guessed', count: count('guessed'), tone: 70 },
          ]}
        />
        <Button size="sm" className="ml-auto h-9" disabled={busy} onClick={onImport} title="Columns: Courses Offered, Nomenclature">
          <FileSpreadsheet size={14} /> Import Excel
        </Button>
        <Button size="sm" variant="primary" className="h-9" disabled={busy} onClick={() => setEditing({ program: '', short: '', fixed: false })}>
          <Plus size={14} /> Add
        </Button>
      </div>

      <div className="h-2" />

      {matches.length === 0 ? (
        <div className="pt-4">
          <Empty title="No program matches">Try a different search or filter.</Empty>
        </div>
      ) : (
        <>
          <div className={`${head} ${columns}`}>
            <span>Program</span>
            <span>Short name</span>
            <span>Source</span>
            <span />
          </div>
          <ul className="m-0 min-h-0 flex-1 list-none overflow-y-auto p-0">
            {matches.map((r) => (
              <li key={r.program} className={`${row} ${columns}`}>
                <span className="truncate" title={r.program}>{r.program}</span>
                <span className="truncate font-semibold">{r.short}</span>
                <span className={`text-xs font-semibold ${SOURCE[r.source].tone}`}>{SOURCE[r.source].label}</span>
                <span className="flex justify-end gap-1">
                  <button
                    type="button"
                    aria-label={`Edit short name of ${r.program}`}
                    title="Edit"
                    disabled={busy}
                    onClick={() => setEditing({ program: r.program, short: r.short, fixed: true })}
                    className="rounded-md p-1.5 text-muted hover:bg-surface hover:text-ink"
                  >
                    <Pencil size={14} />
                  </button>
                  {r.source === 'custom' && (
                    <button
                      type="button"
                      aria-label={`Remove your entry for ${r.program}`}
                      title="Remove your entry"
                      disabled={busy}
                      onClick={() => onRemove(r.program)}
                      className="rounded-md p-1.5 text-muted hover:bg-bad-soft hover:text-bad"
                    >
                      <Trash2 size={14} />
                    </button>
                  )}
                </span>
              </li>
            ))}
          </ul>
        </>
      )}

      {editing && (
        <Modal title={editing.fixed ? 'Edit short name' : 'Add a program'} onClose={() => setEditing(null)}>
          <form
            className="flex flex-col gap-4"
            onSubmit={(e) => {
              e.preventDefault()
              if (ready) void onSave(editing.program, editing.short).then((saved) => saved && setEditing(null))
            }}
          >
            <label className="flex flex-col gap-1.5 text-xs font-semibold text-muted">
              Program, as written in the enrollment file
              <input
                autoFocus={!editing.fixed}
                readOnly={editing.fixed}
                className={`${field} text-sm font-normal ${editing.fixed ? 'text-muted' : ''}`}
                placeholder="B.Tech.-Computer Science and Engineering"
                value={editing.program}
                onChange={(e) => setEditing({ ...editing, program: e.target.value })}
              />
            </label>
            <label className="flex flex-col gap-1.5 text-xs font-semibold text-muted">
              Short name
              <input
                autoFocus={editing.fixed}
                className={`${field} text-sm font-normal`}
                placeholder="B.Tech. CSE"
                value={editing.short}
                onChange={(e) => setEditing({ ...editing, short: e.target.value })}
              />
            </label>
            <div className="flex justify-end gap-2">
              <Button onClick={() => setEditing(null)}>Cancel</Button>
              <Button type="submit" variant="primary" disabled={busy || !ready}>Save</Button>
            </div>
          </form>
        </Modal>
      )}
    </div>
  )
}
