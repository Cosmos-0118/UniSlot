import { Check, ChevronDown } from 'lucide-react'
import { useEffect, useRef, useState } from 'react'
import { hue } from './discipline'

export interface Option<T> {
  value: T
  label: string
  count?: number
  /** Hue of the count, for the `.hue` class. */
  tone?: number
  /** Explanation shown beside the option on hover or keyboard focus. */
  tip?: string
}

function Count({ option }: { option: Option<unknown> }) {
  if (option.count === undefined) return null
  return (
    <span style={hue(option.tone ?? 255)} className="hue font-semibold text-(--tone-ink) tabular-nums">
      {option.count}
    </span>
  )
}

/** A select the size of the search box. The first option is the unfiltered default. */
export function Dropdown<T extends string | number | null>({ value, options, onChange, label, width = 'w-80' }: {
  value: T
  options: Option<T>[]
  onChange: (v: T) => void
  label: string
  /** Width class, for a dropdown that shares a row with text. */
  width?: string
}) {
  const [open, setOpen] = useState(false)
  const root = useRef<HTMLDivElement>(null)
  const current = options.find((o) => o.value === value) ?? options[0]
  // Tooltips sit outside the list, which a scrolling list would clip.
  const hasTips = options.some((o) => o.tip)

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
    <div ref={root} className={`relative shrink-0 ${width}`}>
      <button
        type="button"
        aria-label={label}
        aria-expanded={open}
        onClick={() => setOpen(!open)}
        className={`flex h-9 w-full items-center gap-2 rounded-lg border bg-surface pr-2.5 pl-3 text-left text-[13px] transition-colors ${
          open ? 'border-accent' : current !== options[0] ? 'border-muted' : 'border-line hover:border-muted'
        }`}
      >
        <span className="min-w-0 flex-1 truncate">{current?.label}</span>
        {current && <Count option={current} />}
        <ChevronDown size={14} className="shrink-0 text-muted" />
      </button>
      {open && (
        <ul className={`absolute top-full left-0 z-30 m-0 mt-1.5 w-full list-none rounded-xl border border-line bg-surface p-1.5 shadow-2xl ${hasTips ? '' : 'max-h-80 overflow-y-auto'}`}>
          {options.map((option) => (
            <li key={String(option.value)} className="group relative">
              <button
                type="button"
                onClick={() => {
                  onChange(option.value)
                  setOpen(false)
                }}
                className="flex w-full items-center gap-2 rounded-lg px-2.5 py-1.5 text-left hover:bg-raised"
              >
                <span className="min-w-0 flex-1 truncate">{option.label}</span>
                {option === current && <Check size={15} className="shrink-0 text-accent" />}
                <span className="min-w-8 text-right">
                  <Count option={option} />
                </span>
              </button>
              {option.tip && (
                <span
                  role="tooltip"
                  className="pointer-events-none invisible absolute top-0 left-full ml-3 w-max max-w-64 rounded-lg border border-line bg-raised px-3 py-2 text-xs text-ink opacity-0 shadow-xl transition-[opacity,visibility] group-focus-within:visible group-focus-within:opacity-100 group-hover:visible group-hover:opacity-100 group-hover:delay-150"
                >
                  {option.tip}
                </span>
              )}
            </li>
          ))}
        </ul>
      )}
    </div>
  )
}
