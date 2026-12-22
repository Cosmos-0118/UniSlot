import { DAY_NAMES } from '../types'

export const row = 'grid h-11 w-full items-center gap-4 rounded-lg px-3 text-left hover:bg-raised focus-visible:-outline-offset-2'
export const head = 'grid gap-4 border-b border-line px-3 py-2.5 text-xs font-semibold text-muted'

/** The week at a glance: clashing days in red, class days filled, free days faint. */
export function Week({ length, clash, busy }: { length: number; clash: Set<number>; busy: Set<number> }) {
  return (
    <span className="flex gap-1">
      {DAY_NAMES.slice(0, length).map((name, day) => (
        <span
          key={name}
          title={`${name}: ${clash.has(day) ? 'clash' : busy.has(day) ? 'class' : 'free'}`}
          className={`flex size-6 items-center justify-center rounded-md text-[11px] font-semibold ${
            clash.has(day) ? 'bg-bad text-app' : busy.has(day) ? 'bg-raised text-ink' : 'text-muted opacity-45'
          }`}
        >
          {name[0]}
        </span>
      ))}
    </span>
  )
}
