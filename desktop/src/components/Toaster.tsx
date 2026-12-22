import { CheckCircle2, Info, X, XCircle } from 'lucide-react'
import { useCallback, useEffect, useRef, useState } from 'react'

export interface Toast {
  id: number
  tone: 'bad' | 'good' | 'info'
  title: string
  message?: string
}

const LIMIT = 4

export function useToasts() {
  const [toasts, setToasts] = useState<Toast[]>([])
  const nextId = useRef(0)
  const notify = useCallback((toast: Omit<Toast, 'id'>) => {
    const id = ++nextId.current
    // A repeat replaces its earlier copy instead of stacking.
    setToasts((list) => [...list.filter((t) => t.title !== toast.title || t.message !== toast.message), { ...toast, id }].slice(-LIMIT))
  }, [])
  const dismiss = useCallback((id: number) => setToasts((list) => list.filter((t) => t.id !== id)), [])
  return { toasts, notify, dismiss }
}

const looks = {
  bad: { icon: XCircle, colour: 'text-bad', bar: 'bg-bad' },
  good: { icon: CheckCircle2, colour: 'text-good', bar: 'bg-good' },
  info: { icon: Info, colour: 'text-accent', bar: 'bg-accent' },
}

function ToastCard({ toast, onDismiss }: { toast: Toast; onDismiss: (id: number) => void }) {
  const [paused, setPaused] = useState(false)
  const { icon: Icon, colour, bar } = looks[toast.tone]

  // Errors stay until closed; everything else leaves on its own unless the pointer is on it.
  useEffect(() => {
    if (toast.tone === 'bad' || paused) return
    const timer = setTimeout(() => onDismiss(toast.id), 4500)
    return () => clearTimeout(timer)
  }, [toast, paused, onDismiss])

  return (
    <div
      role={toast.tone === 'bad' ? 'alert' : 'status'}
      onMouseEnter={() => setPaused(true)}
      onMouseLeave={() => setPaused(false)}
      className="toast pointer-events-auto relative flex w-96 max-w-full items-start gap-3 overflow-hidden rounded-lg border border-line bg-surface py-3 pr-2 pl-4 shadow-xl"
    >
      <span className={`absolute inset-y-0 left-0 w-1 ${bar}`} />
      <Icon size={18} className={`mt-0.5 shrink-0 ${colour}`} />
      <div className="min-w-0 flex-1">
        <div className="font-semibold">{toast.title}</div>
        {toast.message && <div className="max-h-40 overflow-auto break-words text-muted">{toast.message}</div>}
      </div>
      <button type="button" aria-label="Dismiss" className="rounded p-1 text-muted hover:bg-raised hover:text-ink" onClick={() => onDismiss(toast.id)}>
        <X size={14} />
      </button>
    </div>
  )
}

export function Toaster({ toasts, onDismiss }: { toasts: Toast[]; onDismiss: (id: number) => void }) {
  return (
    <div className="pointer-events-none fixed right-4 bottom-4 z-50 flex flex-col items-end gap-2">
      {toasts.map((toast) => (
        <ToastCard key={toast.id} toast={toast} onDismiss={onDismiss} />
      ))}
    </div>
  )
}
