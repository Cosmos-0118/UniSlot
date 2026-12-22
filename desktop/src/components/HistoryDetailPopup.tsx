import {
  ArrowRight,
  BookOpen,
  CalendarDays,
  ChevronRight,
  CircleDashed,
  CornerDownRight,
  Download,
  FileSpreadsheet,
  GitBranch,
  GitPullRequestArrow,
  LayoutGrid,
  Pencil,
  RotateCcw,
  ShieldCheck,
  Trash2,
  TriangleAlert,
  UserPlus,
  Users,
  type LucideIcon,
} from 'lucide-react'
import { useEffect, useState, type ReactNode } from 'react'
import { api } from '../api'
import { DAY_NAMES, type ClashOrigin, type HistoryDetail, type HistoryEntry, type OnFull } from '../types'
import { actionIcon, actionLabel, dateTimeOf } from './history'
import { Popup } from './Popup'
import { Badge, Button, field } from './ui'

const STRATEGY: Record<OnFull, string> = {
  new_section: 'Open a new section',
  equalize: 'New section, level all',
  buffer: 'Up to 2 extra seats',
  fit: 'Seat over capacity',
  park: 'Leave unseated',
}

/** Recorded values whose shape varies, shown as their parts. */
const plain = (value: unknown) =>
  typeof value === 'object' && value !== null ? Object.values(value).join(' · ') : String(value)

function Total({ icon: Icon, label, now, before, lowerIsBetter }: {
  icon: LucideIcon
  label: string
  now: number
  before?: number
  lowerIsBetter?: boolean
}) {
  const changed = before !== undefined && before !== now
  const tone = changed && lowerIsBetter ? (now < before ? 'text-good' : 'text-bad') : ''
  return (
    <div className="rounded-xl border border-line px-3.5 py-3">
      <div className="flex items-center gap-1.5 text-xs text-muted">
        <Icon size={13} className="shrink-0" />
        <span className="truncate">{label}</span>
      </div>
      <div className="mt-1.5 flex items-baseline gap-1.5 tabular-nums">
        <span className={`text-2xl leading-none font-semibold ${tone}`}>{now}</span>
        {changed && <span className="text-xs text-muted">was {before}</span>}
      </div>
    </div>
  )
}

function Card({ title, children }: { title: string; children: ReactNode }) {
  return (
    <section className="rounded-xl border border-line px-4 py-3">
      <h3 className="m-0 mb-2 text-xs font-semibold text-muted">{title}</h3>
      {children}
    </section>
  )
}

type Fact = [icon: LucideIcon, label: string, value: ReactNode]

function Facts({ title, facts }: { title: string; facts: Fact[] }) {
  if (facts.length === 0) return null
  return (
    <Card title={title}>
      <dl className="m-0 grid grid-cols-[max-content_minmax(0,1fr)] gap-x-6 gap-y-2.5 text-xs">
        {facts.map(([Icon, label, value]) => (
          <div key={label} className="contents">
            <dt className="flex items-center gap-2 self-start text-muted">
              <Icon size={14} className="shrink-0" />
              {label}
            </dt>
            <dd className="m-0 break-words">{value}</dd>
          </div>
        ))}
      </dl>
    </Card>
  )
}

function DayLoads({ loads }: { loads: number[] }) {
  const days = loads.map((count, day) => ({ name: DAY_NAMES[day], count })).filter((d) => d.count > 0)
  if (days.length === 0) return null
  const most = Math.max(...days.map((d) => d.count))
  return (
    <Card title="Daily load">
      <ol className="m-0 flex list-none gap-3 p-0 text-center text-xs tabular-nums">
        {days.map((d) => (
          <li key={d.name} className="min-w-0 flex-1">
            <div className="mb-1 font-semibold">{d.count}</div>
            <div className="flex h-12 items-end rounded-md bg-raised">
              <div className="w-full rounded-md bg-accent/70" style={{ height: `${(d.count / most) * 100}%` }} />
            </div>
            <div className="mt-1.5 text-muted">{d.name.slice(0, 3)}</div>
          </li>
        ))}
      </ol>
    </Card>
  )
}

/** A long list kept closed until asked for. */
function Fold({ icon: Icon, title, items }: { icon: LucideIcon; title: string; items: { key: string; main: ReactNode; side: string }[] }) {
  if (items.length === 0) return null
  return (
    <details className="group rounded-xl border border-line">
      <summary className="flex cursor-pointer list-none items-center gap-2 rounded-xl px-4 py-3 text-xs font-semibold hover:bg-raised [&::-webkit-details-marker]:hidden">
        <Icon size={14} className="text-muted" />
        {title}
        <Badge>{items.length}</Badge>
        <ChevronRight size={14} className="ml-auto text-muted transition-transform group-open:rotate-90" />
      </summary>
      <ul className="m-0 list-none border-t border-line px-4 py-1 text-xs">
        {items.map((i) => (
          <li key={i.key} className="flex items-baseline justify-between gap-3 border-line py-2 not-first:border-t">
            <span className="min-w-0">{i.main}</span>
            <span className="shrink-0 text-muted tabular-nums">{i.side}</span>
          </li>
        ))}
      </ul>
    </details>
  )
}

const clashItems = (list: ClashOrigin[]) =>
  list.map((c) => ({
    key: `${c.register_number}-${c.day}`,
    main: (
      <>
        {c.student_name} <span className="text-muted tabular-nums">{c.register_number}</span>
        <span className="block text-muted">{c.courses.join(' and ')}</span>
      </>
    ),
    side: c.day,
  }))

const present = (facts: Fact[]) => facts.filter(([, , value]) => Boolean(value))

function changeFacts({ entry }: HistoryDetail) {
  const c = entry.changes
  // A first timetable or an opened folder has nothing to compare with.
  const compared = entry.metrics_before !== null
  const delta = (added: number, removed: number) =>
    [added > 0 && `+${added} added`, removed > 0 && `\u2212${removed} removed`].filter(Boolean).join(', ')

  return present([
    [UserPlus, 'Late batch', c.late_batch],
    [LayoutGrid, 'If a course was full', c.on_full && STRATEGY[c.on_full]],
    [Users, 'Student', c.edited_student && `${c.edited_student} · ${c.edited_student_name ?? ''}`],
    [BookOpen, 'Course', c.course_from && (c.course_to ? `${c.course_from} \u2192 ${c.course_to}` : `Dropped ${c.course_from}`)],
    [ArrowRight, 'Registrations', compared && delta(c.registrations_added, c.registrations_removed)],
    [Users, 'Students', compared && delta(c.students_added, c.students_removed)],
    [BookOpen, 'Courses added', c.courses_added.join(', ')],
    [Trash2, 'Courses removed', c.courses_removed.join(', ')],
    [LayoutGrid, 'Sections created', c.sections_created.join(', ')],
    [CornerDownRight, 'Moved between sections', c.students_moved_between_sections || null],
  ])
}

function timetableFacts(detail: HistoryDetail) {
  const { entry } = detail
  const proven = detail.has_proof && detail.proof.red_proven && detail.proof.clash_proven
  const proof = !detail.has_proof ? 'Not proven' : proven ? 'Proven minimum clashes' : 'Best found, not proven'
  const saturday = entry.allow_saturday
    ? ['Mathematics courses', ...entry.saturday_extras].join(', ')
    : entry.saturday_extras.join(', ') || (detail.saturday_open ? 'In use' : 'Not used')

  return present([
    [FileSpreadsheet, 'Source file', entry.source_file],
    [CalendarDays, 'Saturday', saturday],
    [
      proven ? ShieldCheck : CircleDashed,
      'Result',
      <span className={proven ? 'text-good' : ''}>
        {proof}
        {entry.changes.solver_status && <span className="text-muted"> · {entry.changes.solver_status}</span>}
      </span>,
    ],
  ])
}

export function HistoryDetailPopup({ entry, active, busy, onClose, onSelect, onRename, onActivate, onRectify, onRestore, onExport }: {
  entry: HistoryEntry
  active: boolean
  busy: boolean
  onClose: () => void
  onSelect: (id: string) => void
  onRename: (name: string) => Promise<void>
  onActivate: () => void
  onRectify: () => void
  /** Set when this version is an earlier state of the open timetable. */
  onRestore?: () => void
  onExport: () => void
}) {
  const [loaded, setLoaded] = useState<HistoryDetail | null>(null)
  const [error, setError] = useState('')
  const [draft, setDraft] = useState<string | null>(null)

  useEffect(() => {
    let stale = false
    setError('')
    setDraft(null)
    api.historyDetail(entry.id).then(
      (d) => !stale && setLoaded(d),
      (e) => !stale && setError(String(e)),
    )
    return () => void (stale = true)
  }, [entry.id])

  // The previous version's details stay out of sight while the next ones load.
  const detail = loaded?.entry.id === entry.id ? loaded : null
  const before = entry.metrics_before
  const after = entry.metrics_after
  const c = entry.changes
  const ActionIcon = actionIcon(entry.action)

  const rename = async () => {
    setError('')
    try {
      await onRename(draft!)
      setDraft(null)
    } catch (e) {
      setError(String(e))
    }
  }

  const heading =
    draft === null ? (
      <div className="flex items-center gap-2">
        <h2 className="m-0 min-w-0 truncate text-base leading-snug font-semibold">
          <span className="text-muted tabular-nums">#{entry.version}</span> · {entry.name}
        </h2>
        {active && <Badge tone="accent">Active</Badge>}
        <button
          type="button"
          aria-label="Rename"
          title="Rename"
          onClick={() => setDraft(entry.name)}
          className="shrink-0 rounded p-1 text-muted hover:bg-raised hover:text-ink"
        >
          <Pencil size={13} />
        </button>
      </div>
    ) : (
      <form
        className="flex items-center gap-2"
        onSubmit={(e) => {
          e.preventDefault()
          void rename()
        }}
      >
        <input
          aria-label="Version name"
          className={`min-w-0 flex-1 ${field}`}
          value={draft}
          autoFocus
          onChange={(e) => setDraft(e.target.value)}
          onKeyDown={(e) => {
            // Escape leaves the rename, not the popup.
            if (e.key === 'Escape') {
              e.preventDefault()
              setDraft(null)
            }
          }}
        />
        <Button type="submit" size="sm" variant="primary" disabled={!draft.trim()}>
          Save
        </Button>
        <Button size="sm" onClick={() => setDraft(null)}>
          Cancel
        </Button>
      </form>
    )

  return (
    <Popup
      title={`Version ${entry.version}: ${entry.name}`}
      heading={heading}
      icon={<ActionIcon size={19} />}
      width="w-[44rem]"
      facts={
        <>
          {actionLabel(entry.action)} · {dateTimeOf(entry.created_at)}
          {detail?.parent && (
            <>
              {' · '}
              <button type="button" onClick={() => onSelect(detail.parent!.id)} className="font-semibold text-accent hover:underline">
                Based on #{detail.parent.version} · {detail.parent.name}
              </button>
            </>
          )}
        </>
      }
      footer={
        <>
          <Button size="sm" onClick={onExport}>
            <Download size={14} /> Export
          </Button>
          {onRestore && (
            <Button size="sm" disabled={busy} onClick={onRestore} title="Bring back removed or changed courses">
              <RotateCcw size={14} /> Restore
            </Button>
          )}
          <span className="ml-auto" />
          {!active && (
            <Button size="sm" disabled={busy} onClick={onActivate}>
              Make active
            </Button>
          )}
          <Button size="sm" variant="primary" disabled={busy} onClick={onRectify}>
            <GitPullRequestArrow size={14} /> Late &amp; Rectify from here
          </Button>
        </>
      }
      onClose={onClose}
    >
      <div className="flex flex-col gap-3 pt-4 pb-1">
        {error && <p className="m-0 text-bad">{error}</p>}
        <div className="grid grid-cols-4 gap-3">
          <Total icon={Users} label="Students" now={after.students} before={before?.students} />
          <Total icon={BookOpen} label="Courses" now={after.courses} before={before?.courses} />
          <Total icon={LayoutGrid} label="Sections" now={after.sections} before={before?.sections} />
          <Total icon={TriangleAlert} label="With a clash" now={after.red_students} before={before?.red_students} lowerIsBetter />
        </div>

        {!detail ? (
          !error && <p className="m-0 py-4 text-center text-muted">Loading details…</p>
        ) : (
          <>
            <Facts title="What changed" facts={changeFacts(detail)} />
            <Facts title="Timetable" facts={timetableFacts(detail)} />
            <DayLoads loads={detail.day_loads} />

            <Fold
              icon={UserPlus}
              title="Late registrations added"
              items={detail.late_records_added.map((r) => ({
                key: `${r.register_number}-${r.course_code}`,
                main: (
                  <>
                    {r.student_name} <span className="text-muted tabular-nums">{r.register_number}</span>
                  </>
                ),
                side: r.section_id ?? `${r.course_code} · unseated`,
              }))}
            />
            <Fold icon={TriangleAlert} title="Clashes introduced" items={clashItems(detail.clashes_introduced)} />
            <Fold icon={ShieldCheck} title="Clashes resolved" items={clashItems(detail.clashes_resolved)} />

            {c.capacity_waivers.length > 0 && (
              <Card title="Capacity waivers">
                {c.capacity_waivers.map((w) => (
                  <p key={w.section_id} className="m-0 text-xs tabular-nums">
                    {w.section_id}: {w.enrollment} students for {w.capacity} seats
                  </p>
                ))}
              </Card>
            )}
            {c.parked.length > 0 && (
              <Card title="Left unseated">
                {c.parked.map((p) => (
                  <p key={`${p.register_number}-${p.course_code}`} className="m-0 text-xs tabular-nums">
                    {p.register_number} · {p.course_code}
                  </p>
                ))}
              </Card>
            )}
            {c.decisions.length + c.notes.length > 0 && (
              <Card title="Notes">
                {[...c.notes, ...c.decisions.map(plain)].map((note, i) => (
                  <p key={i} className="m-0 text-xs">
                    {note}
                  </p>
                ))}
              </Card>
            )}
            {detail.children.length > 0 && (
              <Card title="Branched from this version">
                {detail.children.map((child) => (
                  <button
                    key={child.id}
                    type="button"
                    onClick={() => onSelect(child.id)}
                    className="flex items-center gap-2 py-0.5 text-xs font-semibold text-accent hover:underline"
                  >
                    <GitBranch size={13} />
                    #{child.version} · {child.name}
                  </button>
                ))}
              </Card>
            )}
          </>
        )}
      </div>
    </Popup>
  )
}
