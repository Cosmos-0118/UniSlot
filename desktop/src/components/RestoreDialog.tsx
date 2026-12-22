import { RotateCcw } from 'lucide-react'
import { useEffect, useRef, useState } from 'react'
import { api } from '../api'
import type { HistoryEntry, RestoreChange } from '../types'
import { Popup } from './Popup'
import { Button, field } from './ui'

const describe = ({ lost, gained }: RestoreChange) =>
  lost && gained ? `Change ${gained} back to ${lost}` : lost ? `Add ${lost} back` : `Remove ${gained}, added since`

/** Picks which differences from an earlier version to undo, keeping every other later edit. */
export function RestoreDialog({ entry, busy, onClose, onRestore }: {
  entry: HistoryEntry
  busy: boolean
  onClose: () => void
  onRestore: (changes: string[], name: string) => void
}) {
  const [changes, setChanges] = useState<RestoreChange[] | null>(null)
  const [chosen, setChosen] = useState(() => new Set<string>())
  const [name, setName] = useState('')
  const [error, setError] = useState('')
  // Set by restoring without a name; the box stays marked until something is typed.
  const [unnamed, setUnnamed] = useState(false)
  const nameBox = useRef<HTMLInputElement>(null)

  useEffect(() => {
    api.previewRestore(entry.id).then(setChanges, (e) => setError(String(e)))
  }, [entry.id])

  const students = new Map<string, RestoreChange[]>()
  for (const change of changes ?? []) {
    const list = students.get(change.register_number)
    if (list) list.push(change)
    else students.set(change.register_number, [change])
  }

  const toggle = (id: string) => {
    const next = new Set(chosen)
    if (!next.delete(id)) next.add(id)
    setChosen(next)
  }

  return (
    <Popup
      title={`Restore from #${entry.version}`}
      icon={<RotateCcw size={19} />}
      facts="Unticked changes stay as they are"
      onClose={onClose}
      footer={
        changes?.length ? (
          <form
            className="flex w-full gap-2"
            onSubmit={(e) => {
              e.preventDefault()
              if (!chosen.size) return
              if (name.trim()) return onRestore([...chosen], name.trim())
              setUnnamed(true)
              nameBox.current?.focus()
            }}
          >
            <input
              ref={nameBox}
              aria-label="Name this change"
              aria-invalid={unnamed}
              className={`min-w-0 flex-1 ${field} ${unnamed ? 'border-bad! ring-3 ring-bad-soft outline-none' : ''}`}
              placeholder="Name this change"
              value={name}
              onChange={(e) => {
                setName(e.target.value)
                setUnnamed(false)
              }}
            />
            <Button type="submit" variant="primary" disabled={busy || !chosen.size}>
              Restore{chosen.size > 0 && ` ${chosen.size}`}
            </Button>
          </form>
        ) : undefined
      }
    >
      {error && <p className="pt-4 text-bad">{error}</p>}
      {!error && !changes && <p className="py-8 text-center text-muted">Comparing…</p>}
      {changes?.length === 0 && <p className="py-8 text-center text-muted">No registrations differ from this version.</p>}
      {[...students].map(([register, list]) => (
        <section key={register} className="pt-4">
          <h3 className="m-0 pb-1.5 text-xs font-semibold">
            {list[0].name} <span className="font-normal text-muted tabular-nums">{register}</span>
          </h3>
          <ul className="m-0 list-none rounded-lg bg-raised p-0">
            {list.map((change) => (
              <li key={change.id}>
                <label className="flex h-10 cursor-pointer items-center gap-3 px-3">
                  <input type="checkbox" className="size-4" checked={chosen.has(change.id)} onChange={() => toggle(change.id)} />
                  <span className="truncate tabular-nums">{describe(change)}</span>
                </label>
              </li>
            ))}
          </ul>
        </section>
      ))}
    </Popup>
  )
}
