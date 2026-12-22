import { ArrowUpCircle } from 'lucide-react'
import { useCallback, useEffect, useRef, useState } from 'react'
import { api } from '../api'
import type { UpdateCheck } from '../types'
import { Popup } from './Popup'
import { Banner, Button } from './ui'

const FIRST_CHECK_MS = 3_000
const RECHECK_MS = 6 * 60 * 60 * 1000

export interface Updater {
  check: UpdateCheck | null
  checking: boolean
  /** Download progress in percent, or null when nothing is downloading. */
  percent: number | null
  error: string | null
  open: boolean
  show: () => void
  hide: () => void
  /** A check the user asked for: it opens the dialog and reports failures. */
  checkNow: () => void
  install: () => void
}

export function useUpdater(): Updater {
  const [check, setCheck] = useState<UpdateCheck | null>(null)
  const [checking, setChecking] = useState(false)
  const [percent, setPercent] = useState<number | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [open, setOpen] = useState(false)
  const inFlight = useRef(false)

  const run = useCallback(async (asked: boolean) => {
    if (inFlight.current) return
    inFlight.current = true
    setChecking(true)
    if (asked) setError(null)
    try {
      setCheck(await api.checkUpdate())
    } catch (e) {
      // Being offline is normal, so a background check stays quiet.
      if (asked) setError(String(e))
    } finally {
      inFlight.current = false
      setChecking(false)
    }
  }, [])

  useEffect(() => {
    const first = setTimeout(() => void run(false), FIRST_CHECK_MS)
    const again = setInterval(() => void run(false), RECHECK_MS)
    const unlisten = api.onUpdateProgress(({ received, total }) => setPercent(Math.floor((received * 100) / total)))
    return () => {
      clearTimeout(first)
      clearInterval(again)
      void unlisten.then((off) => off())
    }
  }, [run])

  const install = async () => {
    setError(null)
    setPercent(0)
    try {
      // On success the app quits, so this only returns when something failed.
      await api.installUpdate()
    } catch (e) {
      if (String(e) !== 'Cancelled.') setError(String(e))
      setPercent(null)
    }
  }

  return {
    check,
    checking,
    percent,
    error,
    open,
    show: () => setOpen(true),
    hide: () => setOpen(false),
    checkNow: () => {
      setOpen(true)
      void run(true)
    },
    install: () => void install(),
  }
}

export function UpdateDialog({ updater }: { updater: Updater }) {
  const { check, checking, percent, error } = updater
  if (!updater.open) return null
  const update = check?.update
  const downloading = percent !== null

  const title = update ? `UniSlot ${update.version} is available` : checking ? 'Checking for updates…' : error ? 'Could not check for updates' : 'UniSlot is up to date'
  const facts = update
    ? `You have ${check.current} · ${(update.size / 1e6).toFixed(0)} MB${update.published_at ? ` · released ${new Date(update.published_at).toLocaleDateString()}` : ''}`
    : check
      ? `Version ${check.current}`
      : ''

  return (
    <Popup
      title={title}
      facts={facts}
      icon={<ArrowUpCircle size={20} />}
      onClose={updater.hide}
      footer={
        update && (
          <>
            <span className="mr-auto text-xs text-muted">
              {downloading
                ? `Downloading… ${percent}%`
                : check.installed
                  ? 'UniSlot closes, updates and reopens. Your timetables are kept.'
                  : 'This copy was not installed with Setup.'}
            </span>
            {downloading ? (
              <Button onClick={() => void api.cancelUpdate()}>Cancel</Button>
            ) : check.installed ? (
              <Button variant="primary" onClick={updater.install}>
                Update and restart
              </Button>
            ) : (
              <Button variant="primary" onClick={() => void api.openReleasePage()}>
                Download from GitHub
              </Button>
            )}
          </>
        )
      }
    >
      <div className="space-y-3 pt-3">
        {downloading && (
          <progress className="h-1.5 w-full accent-(--color-accent)" max={100} value={percent} aria-label="Download progress" />
        )}
        {error && <Banner tone="bad">{error}</Banner>}
        {update && <div className="text-xs whitespace-pre-wrap text-muted">{update.notes.trim() || 'No release notes.'}</div>}
      </div>
    </Popup>
  )
}
