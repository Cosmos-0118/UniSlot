import { Search, X, type LucideIcon } from 'lucide-react'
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

export function Badge({ tone = 'neutral', children }: { tone?: Tone; children: ReactNode }) {
  return (
    <span className={`inline-flex items-center gap-1 rounded-full border px-2.5 py-0.5 text-xs font-semibold ${tones[tone]}`}>
      {children}
    </span>
  )
}


export function Banner({ tone, children }: { tone: Tone; children: ReactNode }) {
  return <div className={`rounded-md border px-4 py-3 ${tones[tone]}`}>{children}</div>
}

/** Borderless empty state, centred in whatever space its parent gives it. */
export function Placeholder({ icon: Icon, title, children }: { icon: LucideIcon; title: string; children?: ReactNode }) {
  return (
    <div className="flex h-full flex-col items-center justify-center px-6 text-center">
      <div className="mb-4 flex size-16 items-center justify-center rounded-full bg-raised text-muted">
        <Icon size={28} strokeWidth={1.5} />
      </div>
      <div className="text-base font-semibold">{title}</div>
      {children && <div className="mt-1.5 max-w-sm text-muted">{children}</div>}
    </div>
  )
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
    <label className={`group flex h-9 min-w-0 flex-1 cursor-text items-center gap-2 rounded-lg border border-line bg-surface py-1 pr-1.5 pl-2.5 transition-[border-color,box-shadow] hover:border-muted focus-within:border-accent focus-within:ring-3 focus-within:ring-accent-soft ${className}`}>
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


/** A small task dialog: a title, an optional line saying what it acts on, and the form. */
export function Modal({ title, facts, popout, onClose, children }: {
  title: string
  facts?: ReactNode
  /** Lets a suggestion list hang past the dialog instead of scrolling inside it. */
  popout?: boolean
  onClose: () => void
  children: ReactNode
}) {
  useEffect(() => {
    // A control that used Escape itself marks the event handled.
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && !e.defaultPrevented && onClose()
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [onClose])
  return (
    <div className="fixed inset-0 z-40 flex items-center justify-center bg-black/55 p-4">
      <div role="dialog" aria-modal="true" aria-label={title} className="flex max-h-full w-full max-w-lg flex-col rounded-2xl border border-line bg-surface shadow-2xl">
        <header className="flex items-start gap-3 border-b border-line px-6 pt-4 pb-3">
          <div className="min-w-0 flex-1">
            <h2 className="m-0 text-base leading-snug font-semibold">{title}</h2>
            {facts && <p className="m-0 mt-0.5 truncate text-xs text-muted">{facts}</p>}
          </div>
          <button type="button" aria-label="Close" onClick={onClose} className="-mt-1 -mr-2 rounded-lg p-1.5 text-muted hover:bg-raised hover:text-ink">
            <X size={17} />
          </button>
        </header>
        <div className={`px-6 pt-4 pb-5 ${popout ? '' : 'overflow-auto'}`}>{children}</div>
      </div>
    </div>
  )
}
