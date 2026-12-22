import { Search, X } from 'lucide-react'
import { useEffect, useRef, type ButtonHTMLAttributes, type ReactNode } from 'react'

type Tone = 'neutral' | 'good' | 'warn' | 'bad' | 'accent'

const tones: Record<Tone, string> = {
  neutral: 'bg-raised text-muted border-line',
  good: 'bg-good-soft text-good border-transparent',
  warn: 'bg-warn-soft text-warn border-transparent',
  bad: 'bg-bad-soft text-bad border-transparent',
  accent: 'bg-accent-soft text-accent border-transparent',
}

export function Button({
  variant = 'secondary',
  size = 'md',
  className = '',
  ...props
}: ButtonHTMLAttributes<HTMLButtonElement> & { variant?: 'primary' | 'secondary' | 'danger' | 'ghost'; size?: 'md' | 'sm' }) {
  const styles = {
    primary: 'bg-accent text-accent-ink border-transparent hover:brightness-110',
    secondary: 'bg-surface text-ink border-line hover:bg-raised',
    danger: 'bg-bad-soft text-bad border-transparent hover:brightness-95',
    ghost: 'border-transparent text-muted hover:bg-raised hover:text-ink',
  }[variant]
  const sizing = size === 'sm' ? 'gap-1.5 px-2.5 py-1.5 text-xs' : 'gap-2 px-3.5 py-2'
  return (
    <button
      type="button"
      className={`inline-flex items-center justify-center rounded-md border font-medium transition disabled:opacity-50 ${sizing} ${styles} ${className}`}
      {...props}
    />
  )
}
export function Card({ children, className = '' }: { children: ReactNode; className?: string }) {
  return <section className={`rounded-lg border border-line bg-surface p-5 ${className}`}>{children}</section>
}

export function Badge({ tone = 'neutral', children }: { tone?: Tone; children: ReactNode }) {
  return (
    <span className={`inline-flex items-center gap-1 rounded-full border px-2.5 py-0.5 text-xs font-semibold ${tones[tone]}`}>
      {children}
    </span>
  )
}

export function Stat({ label, value, tone, hint }: { label: string; value: ReactNode; tone?: Tone; hint?: ReactNode }) {
  const colour = tone === 'bad' ? 'text-bad' : tone === 'good' ? 'text-good' : tone === 'warn' ? 'text-warn' : 'text-ink'
  return (
    <div className="rounded-lg border border-line bg-surface px-4 py-3">
      <div className="text-xs text-muted">{label}</div>
      <div className={`text-2xl font-semibold tabular-nums ${colour}`}>{value}</div>
      {hint && <div className="mt-1 text-xs text-muted">{hint}</div>}
    </div>
  )
}

export function Banner({ tone, children }: { tone: Tone; children: ReactNode }) {
  return <div className={`rounded-md border px-4 py-3 ${tones[tone]}`}>{children}</div>
}

export function Empty({ title, children }: { title: string; children?: ReactNode }) {
  return (
    <div className="flex flex-col items-center gap-3 rounded-lg border border-dashed border-line px-6 py-16 text-center">
      <div className="text-base font-semibold">{title}</div>
      {children && <div className="max-w-md text-muted">{children}</div>}
    </div>
  )
}

export const field = 'rounded-md border border-line bg-surface px-3 py-2 text-ink placeholder:text-muted'

export function SearchBox({ value, onChange, placeholder, className = '' }: {
  value: string
  onChange: (v: string) => void
  placeholder: string
  className?: string
}) {
  const input = useRef<HTMLInputElement>(null)
  return (
    <label className={`group flex min-w-0 flex-1 cursor-text items-center gap-2 rounded-lg border border-line bg-surface py-1 pr-1.5 pl-2.5 transition-[border-color,box-shadow] hover:border-muted focus-within:border-accent focus-within:ring-3 focus-within:ring-accent-soft ${className}`}>
      <Search size={14} className="shrink-0 text-muted group-focus-within:text-accent" />
      {/* The wrapper carries the focus ring, so the input draws none of its own. */}
      <input
        ref={input}
        className="min-w-0 flex-1 bg-transparent py-0.5 text-[13px] text-ink outline-none placeholder:text-muted"
        value={value}
        placeholder={placeholder}
        onChange={(e) => onChange(e.target.value)}
      />
      {value && (
        <button
          type="button"
          aria-label="Clear search"
          className="flex size-5 items-center justify-center rounded text-muted hover:bg-raised hover:text-ink"
          onClick={() => {
            onChange('')
            input.current?.focus()
          }}
        >
          <X size={13} />
        </button>
      )}
    </label>
  )
}

export function Tabs<T extends string>({ value, onChange, options }: {
  value: T
  onChange: (v: T) => void
  options: { id: T; label: string }[]
}) {
  return (
    <div className="inline-flex flex-wrap rounded-md border border-line bg-raised p-0.5" role="tablist">
      {options.map((o) => (
        <button
          key={o.id}
          type="button"
          role="tab"
          aria-selected={value === o.id}
          className={`rounded px-3 py-1.5 font-medium ${value === o.id ? 'bg-surface text-ink shadow-sm' : 'text-muted'}`}
          onClick={() => onChange(o.id)}
        >
          {o.label}
        </button>
      ))}
    </div>
  )
}

export function Modal({ title, onClose, children }: { title: string; onClose: () => void; children: ReactNode }) {
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && onClose()
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [onClose])
  return (
    <div className="fixed inset-0 z-40 flex items-center justify-center bg-black/45 p-4">
      <div role="dialog" aria-modal="true" aria-label={title} className="flex max-h-full w-full max-w-lg flex-col rounded-xl border border-line bg-surface shadow-2xl">
        <div className="flex items-center justify-between border-b border-line px-5 py-3">
          <h2 className="m-0 text-base font-semibold">{title}</h2>
          <Button variant="ghost" aria-label="Close" onClick={onClose}>
            <X size={16} />
          </Button>
        </div>
        <div className="overflow-auto p-5">{children}</div>
      </div>
    </div>
  )
}

export function DataTable({ headers, rows }: { headers: string[]; rows: { key: string; cells: ReactNode[] }[] }) {
  return (
    <div className="overflow-auto rounded-lg border border-line bg-surface">
      <table className="w-full border-collapse text-left">
        <thead className="bg-raised text-xs text-muted">
          <tr>
            {headers.map((h) => (
              <th key={h} className="px-3 py-2 font-semibold">
                {h}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {rows.map((r) => (
            <tr key={r.key} className="border-t border-line align-top">
              {r.cells.map((c, i) => (
                <td key={i} className="px-3 py-2">
                  {c}
                </td>
              ))}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  )
}
