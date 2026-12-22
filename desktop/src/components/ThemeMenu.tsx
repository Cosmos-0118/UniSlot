import { Check } from 'lucide-react'
import { useEffect, useRef } from 'react'
import { THEMES } from '../themes'

/** Compact theme list that opens beside the sidebar's Theme button. */
export function ThemeMenu({ current, onPick, onClose }: { current: string; onPick: (id: string) => void; onClose: () => void }) {
  const menu = useRef<HTMLDivElement>(null)

  // Opens scrolled to, and focused on, the theme in use.
  useEffect(() => menu.current?.querySelector<HTMLElement>('[aria-pressed="true"]')?.focus(), [])

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && onClose()
    const onPointer = (e: PointerEvent) => {
      // The trigger toggles the menu itself.
      const target = e.target as Element
      if (!menu.current?.contains(target) && !target.closest('[data-theme-trigger]')) onClose()
    }
    window.addEventListener('keydown', onKey)
    window.addEventListener('pointerdown', onPointer)
    return () => {
      window.removeEventListener('keydown', onKey)
      window.removeEventListener('pointerdown', onPointer)
    }
  }, [onClose])

  return (
    <div
      ref={menu}
      role="dialog"
      aria-label="Color theme"
      className="absolute bottom-3 left-[14.5rem] z-40 flex max-h-[min(24rem,calc(100%-1.5rem))] w-56 flex-col overflow-y-auto rounded-lg border border-line bg-surface p-1 shadow-xl"
    >
      {[true, false].map((dark) => (
        <div key={String(dark)}>
          <div className="px-2 pb-1 pt-2 text-xs font-semibold text-muted">{dark ? 'Dark' : 'Light'}</div>
          {THEMES.filter((theme) => theme.dark === dark).map((theme) => (
            <button
              key={theme.id}
              type="button"
              aria-pressed={theme.id === current}
              onClick={() => onPick(theme.id)}
              className={`flex w-full items-center gap-2.5 rounded-md px-2 py-1.5 text-left text-[13px] ${theme.id === current ? 'bg-accent-soft text-accent' : 'hover:bg-raised'}`}
            >
              <span aria-hidden className="flex shrink-0 gap-0.5 rounded border border-line p-1" style={{ background: theme.colors.app }}>
                {[theme.colors.accent, theme.colors.good, theme.colors.warn].map((colour, i) => (
                  <span key={i} className="size-2 rounded-full" style={{ background: colour }} />
                ))}
              </span>
              <span className="flex-1 truncate">{theme.name}</span>
              {theme.id === current && <Check size={14} className="shrink-0" />}
            </button>
          ))}
        </div>
      ))}
    </div>
  )
}
