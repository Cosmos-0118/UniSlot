import { X } from 'lucide-react'
import { useEffect, useRef, type ReactNode } from 'react'

/** Centred dialog with a title, a line of facts and a scrolling body. Escape or a click outside closes it. */
export function Popup({ title, heading, icon, facts, toolbar, footer, large, width = 'w-[34rem]', onClose, children }: {
  title: string
  /** Replaces the title text in the header; `title` still names the dialog. */
  heading?: ReactNode
  /** Shown in a tile before the title. */
  icon?: ReactNode
  facts: ReactNode
  toolbar?: ReactNode
  /** Actions pinned below the body. */
  footer?: ReactNode
  /** Wide and of fixed height, so it holds its shape while the body is filtered. */
  large?: boolean
  /** Width class of a popup that is not `large`. */
  width?: string
  onClose: () => void
  children: ReactNode
}) {
  const dialog = useRef<HTMLDialogElement>(null)
  useEffect(() => dialog.current?.showModal(), [])

  return (
    <dialog
      ref={dialog}
      aria-label={title}
      onClose={onClose}
      // Clicks on the backdrop target the dialog itself; its content fills it completely.
      onClick={(e) => e.target === e.currentTarget && e.currentTarget.close()}
      className={`m-auto ${large ? 'w-[64rem]' : width} max-w-[calc(100vw-3rem)] overflow-hidden rounded-2xl border border-line bg-surface p-0 text-ink shadow-2xl backdrop:bg-black/55`}
    >
      <div className={`flex flex-col ${large ? 'h-[82vh]' : 'max-h-[82vh]'}`}>
        <header className="flex items-start gap-4 px-6 pt-5 pb-4">
          {icon && <div className="flex size-10 shrink-0 items-center justify-center rounded-xl bg-accent-soft text-accent">{icon}</div>}
          <div className="min-w-0 flex-1">
            {heading ?? <h2 className="m-0 text-base leading-snug font-semibold">{title}</h2>}
            <p className="m-0 mt-1 text-xs whitespace-pre-wrap text-muted">{facts}</p>
          </div>
          <button
            type="button"
            aria-label="Close"
            onClick={() => dialog.current?.close()}
            className="-mt-1 -mr-2 rounded-lg p-1.5 text-muted hover:bg-raised hover:text-ink"
          >
            <X size={17} />
          </button>
        </header>
        {toolbar && <div className="flex px-6 pb-3">{toolbar}</div>}
        <div className="min-h-0 flex-1 overflow-y-auto border-t border-line px-6 pb-3">{children}</div>
        {footer && <footer className="flex flex-wrap items-center gap-2 border-t border-line px-6 py-3">{footer}</footer>}
      </div>
    </dialog>
  )
}
