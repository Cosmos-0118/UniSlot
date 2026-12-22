import { useState } from 'react'
import type { WorkspaceView } from '../types'
import { field } from './ui'

const LIMIT = 6

/** A course code box that suggests matches by code or title, and accepts codes it does not know. */
export function CourseSearch({ courses, exclude, value, onChange }: {
  courses: WorkspaceView['courses']
  exclude: string
  value: string
  onChange: (v: string) => void
}) {
  const [open, setOpen] = useState(false)
  const [active, setActive] = useState(0)
  const needle = value.trim().toLowerCase()
  const matches = needle
    ? courses.filter((c) => c.code !== exclude && `${c.code} ${c.title}`.toLowerCase().includes(needle)).slice(0, LIMIT)
    : []
  // Nothing left to suggest once the code is typed out in full.
  const shown = open && matches.length > 0 && !(matches.length === 1 && matches[0].code.toLowerCase() === needle)

  const pick = (code: string) => {
    onChange(code)
    setOpen(false)
  }

  return (
    <div className="relative min-w-0 flex-1">
      <input
        aria-label="Correct course code"
        role="combobox"
        aria-expanded={shown}
        className={`w-full ${field}`}
        placeholder="Search code or title"
        value={value}
        autoFocus
        required
        onFocus={() => setOpen(true)}
        onBlur={() => setOpen(false)}
        onChange={(e) => {
          onChange(e.target.value)
          setOpen(true)
          setActive(0)
        }}
        onKeyDown={(e) => {
          if (!shown) return
          if (e.key === 'ArrowDown') setActive(Math.min(active + 1, matches.length - 1))
          else if (e.key === 'ArrowUp') setActive(Math.max(active - 1, 0))
          else if (e.key === 'Enter') pick(matches[active].code)
          else if (e.key === 'Escape') setOpen(false)
          else return
          e.preventDefault()
        }}
      />
      {shown && (
        <ul role="listbox" className="absolute inset-x-0 top-full z-10 m-0 mt-1.5 list-none rounded-xl border border-line bg-surface p-1.5 shadow-2xl">
          {matches.map((c, i) => (
            <li key={c.code} role="option" aria-selected={i === active}>
              <button
                type="button"
                // Keeps focus in the box, so the list survives the click.
                onMouseDown={(e) => e.preventDefault()}
                onClick={() => pick(c.code)}
                onMouseEnter={() => setActive(i)}
                className={`block w-full rounded-lg px-2.5 py-1.5 text-left ${i === active ? 'bg-raised' : ''}`}
              >
                <span className="block font-semibold tabular-nums">{c.code}</span>
                <span className="block truncate text-xs text-muted">{c.title}</span>
              </button>
            </li>
          ))}
        </ul>
      )}
    </div>
  )
}
