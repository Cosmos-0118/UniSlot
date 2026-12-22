import { Armchair, CheckCircle2, FileSpreadsheet, GitBranch, TriangleAlert, Undo2 } from 'lucide-react'
import { useEffect, useRef, useState } from 'react'
import { DAY_NAMES, type ChangePreview, type HistoryEntry, type LateChoices, type LateClash, type LatePreview, type OnFull, type Preview, type WorkspaceView } from '../types'
import { Dropdown } from './Dropdown'
import { IssueBrowser } from './IssueBrowser'
import { head, row } from './list'
import { Banner, Button, field, Placeholder } from './ui'
import { VersionPicker } from './VersionPicker'

export type ChangeMode = 'late' | 'rectify'

export type Pending =
  | { mode: 'late'; preview: Preview<LatePreview> }
  | { mode: 'rectify'; preview: Preview<ChangePreview> }

const MODES: { id: ChangeMode; label: string; title: string; text: string; example: string }[] = [
  { id: 'late', label: 'Late enrollment', title: 'Add late registrations to your timetable', text: 'Drop an Excel file with just the new rows.', example: 'e.g. Late enrollment batch 3' },
  { id: 'rectify', label: 'Rectification', title: 'Apply corrections to your timetable', text: 'Drop the complete corrected workbook.', example: 'e.g. Corrected course codes' },
]

const STRATEGIES: { value: OnFull; label: string }[] = [
  { value: 'new_section', label: 'Open a new section' },
  { value: 'equalize', label: 'New section, level all' },
  { value: 'buffer', label: 'Up to 2 extra seats' },
  { value: 'fit', label: 'Seat over capacity' },
  { value: 'park', label: 'Leave unseated' },
]

/** Capacity of a section opened by late enrollment; matches the backend. */
const NEW_SECTION = 60

/** Extra seats per section under 'buffer'; matches the backend. */
const BUFFER = 2

const columns = 'grid-cols-[minmax(0,1.2fr)_minmax(0,1.2fr)_minmax(0,0.7fr)_13rem]'

const plural = (n: number, noun: string) => `${n} ${noun}${n === 1 ? '' : 's'}`

/** What a choice would leave behind, seating students the same way the backend does. */
function seating({ sections }: LatePreview['full_courses'][number], incoming: number, strategy: OnFull) {
  const after = sections.map((s) => ({ ...s }))
  let unseated = 0
  let over = 0
  for (let i = 0; i < incoming; i++) {
    let pool = after.filter((s) => s.students < s.capacity)
    if (!pool.length && strategy === 'buffer') pool = after.filter((s) => s.students < s.capacity + BUFFER)
    if (!pool.length && (strategy === 'new_section' || strategy === 'equalize' || strategy === 'buffer')) {
      after.push({ students: 0, capacity: NEW_SECTION })
      pool = after.slice(-1)
    }
    if (!pool.length && strategy === 'fit') pool = after
    if (!pool.length) {
      unseated++
      continue
    }
    const target = pool.reduce((low, s) => (s.students < low.students ? s : low))
    if (target.students >= target.capacity) over++
    target.students++
  }
  const added = after.slice(sections.length)
  if (unseated) return { text: `${unseated} without a seat`, warn: true }
  if (over) return { text: `${plural(over, 'seat')} over capacity`, warn: true }
  if (strategy === 'equalize' && added.length) {
    const level = Math.ceil(after.reduce((n, s) => n + s.students, 0) / after.length)
    const moved = after.slice(0, sections.length).reduce((n, s) => n + Math.max(0, s.students - level), 0)
    if (moved) return { text: `${plural(moved, 'student')} change section`, warn: true }
  }
  if (added.length === 1) return { text: `New section of ${added[0].students}`, warn: false }
  if (added.length) return { text: `${added.length} new sections`, warn: false }
  return { text: 'Everyone seated', warn: false }
}

const list = (codes: string[]) => codes.slice(0, 6).join(', ') + (codes.length > 6 ? ` and ${codes.length - 6} more` : '')

/** One total as the file would leave it. */
function Figure({ label, now, after }: { label: string; now: number; after: number }) {
  const delta = after - now
  return (
    <div className="flex items-baseline gap-2 tabular-nums">
      <span className="text-2xl font-semibold">{after.toLocaleString()}</span>
      <span className="text-muted">{label}</span>
      {delta !== 0 && (
        <span className={`text-xs font-semibold ${delta > 0 ? 'text-good' : 'text-bad'}`}>
          {delta > 0 ? '+' : '\u2212'}
          {Math.abs(delta).toLocaleString()}
        </span>
      )}
    </div>
  )
}

export function LateRectifyView({ view, entries, baseId, mode, pending, busy, dragging, onBase, onMode, onChoose, onCancel, onApplyLate, onApplyRectify, onUndo, onShowTimetable, onShowHistory }: {
  view: WorkspaceView
  entries: HistoryEntry[]
  /** The version the file is applied to. */
  baseId: string | null
  mode: ChangeMode
  pending: Pending | null
  busy: boolean
  dragging: boolean
  onBase: (id: string) => void
  onMode: (m: ChangeMode) => void
  onChoose: () => void
  onCancel: () => void
  onApplyLate: (choices: LateChoices, name: string) => void
  onApplyRectify: (name: string) => void
  onUndo: () => void
  onShowTimetable: () => void
  onShowHistory: () => void
}) {
  const [name, setName] = useState('')
  // Set by applying without a name; the box stays marked until something is typed.
  const [unnamed, setUnnamed] = useState(false)
  const nameBox = useRef<HTMLInputElement>(null)
  // Exceptions to the defaults: full courses by code, clashes by student and day.
  const [full, setFull] = useState<Record<string, OnFull>>({})
  const [unseat, setUnseat] = useState<Record<string, string>>({})
  // Register numbers whose new registrations are all left unseated.
  const [parked, setParked] = useState<string[]>([])
  const current = pending?.mode === mode ? pending : null
  const info = MODES.find((m) => m.id === mode)!
  const data = current?.preview.data
  const base = entries.find((e) => e.id === baseId)
  const latest = entries.at(-1)

  // A name belongs to one previewed file; switching its base keeps it.
  useEffect(() => {
    if (!pending) setName('')
    setUnnamed(false)
    setFull({})
    setUnseat({})
    setParked([])
  }, [pending])

  const choices = (): LateChoices => {
    const clashes: LateChoices['clashes'] = {}
    for (const [key, courses] of Object.entries(unseat)) {
      if (!courses) continue
      const register = key.split('|')[0]
      const earlier = clashes[register]
      const before = earlier?.choice === 'unseat' ? earlier.courses : []
      clashes[register] = { choice: 'unseat', courses: [...before, ...courses.split(',')] }
    }
    for (const register of parked) clashes[register] = { choice: 'park' }
    return { on_full: 'new_section', full, clashes }
  }

  const clashKey = (c: LateClash) => `${c.register_number}|${c.day}`

  let body
  if (data && !data.ok) {
    body = (
      <>
        <div className="px-5 pt-3">
          <Banner tone="bad">
            <strong>{data.file_name} cannot be used yet.</strong> Fix these in Excel, save, and choose the file again.
          </Banner>
        </div>
        <IssueBrowser
          report={data}
          className="flex-1 px-5 pt-3 pb-4"
          action={
            <Button variant="primary" size="sm" disabled={busy} onClick={onChoose}>
              Choose another file
            </Button>
          }
        />
      </>
    )
  } else if (current?.preview.changes) {
    const late = current.mode === 'late' ? current.preview.changes : null
    const fix = current.mode === 'rectify' ? current.preview.changes : null
    const nothing = late?.additions === 0
    const { students, courses, registrations, id } = current.preview.base
    const added = late?.new_courses ?? fix!.new_courses
    const fullCourses = late?.full_courses ?? []
    const clashes = late?.clashes ?? []
    // Never apply to a base other than the one on screen.
    const ready = !busy && !nothing && id === baseId

    // Registrations left unseated on purpose take no seat in a full course.
    const skipped = (code: string) =>
      Object.entries(choices().clashes).filter(([register, v]) =>
        v.choice === 'unseat' ? v.courses.includes(code) : clashes.some((c) => c.register_number === register && c.all_late.includes(code)),
      ).length

    const notes = [
      added.length > 0 && `New: ${list(added)}`,
      fix && fix.removed_courses.length > 0 && `Removed: ${list(fix.removed_courses)}`,
      fix && `${fix.added_registrations} added, ${fix.dropped_registrations} dropped`,
    ].filter(Boolean)

    body = (
      <form
        className="flex min-h-0 flex-1 flex-col"
        onSubmit={(e) => {
          e.preventDefault()
          if (!ready) return
          if (!name.trim()) {
            setUnnamed(true)
            nameBox.current?.focus()
            return
          }
          if (late) onApplyLate(choices(), name.trim())
          else onApplyRectify(name.trim())
        }}
      >
        <div className="flex min-h-0 flex-1 flex-col px-5">
          <div className="flex flex-wrap items-center gap-x-10 gap-y-2 px-3 py-5">
            <Figure label="students" now={students} after={students + (late ? late.new_students : fix!.new_students - fix!.removed_students)} />
            <Figure label="courses" now={courses} after={courses + added.length - (fix?.removed_courses.length ?? 0)} />
            <Figure label="registrations" now={registrations} after={registrations + (late ? late.additions : fix!.added_registrations - fix!.dropped_registrations)} />
            <div className="ml-auto flex min-w-0 items-center gap-3">
              <span className="truncate text-xs text-muted">{data!.file_name}</span>
              <Button size="sm" disabled={busy} onClick={onChoose}>
                Change file
              </Button>
            </div>
          </div>

          {late && late.ignored_removals > 0 && (
            <p className="m-0 px-3 pb-3 text-xs text-warn">
              {plural(late.ignored_removals, 'registration')} missing from this file will be kept.
            </p>
          )}

          {fullCourses.length + clashes.length === 0 ? (
            <div className="min-h-0 flex-1">
              <Placeholder icon={CheckCircle2} title={nothing ? 'Nothing new to add' : 'Ready to apply'}>
                {notes.map((note) => (
                  <span key={String(note)} className="block">
                    {note}
                  </span>
                ))}
              </Placeholder>
            </div>
          ) : (
            <>
              <div className={`${head} ${columns}`}>
                <span>Needs a decision</span>
                <span>Problem</span>
                <span>After applying</span>
                <span>Action</span>
              </div>
              <ul className="m-0 min-h-0 flex-1 list-none overflow-y-auto p-0">
                {fullCourses.map((c) => {
                  const strategy = full[c.course_code] ?? 'new_section'
                  const result = seating(c, c.incoming - skipped(c.course_code), strategy)
                  return (
                    <li key={c.course_code} className={`${row} h-13 ${columns}`}>
                      <span className="flex min-w-0 items-center gap-3">
                        <Armchair size={15} className="shrink-0 text-warn" />
                        <span className="shrink-0 font-semibold tabular-nums">{c.course_code}</span>
                        <span className="truncate text-muted">{view.courses.find((v) => v.code === c.course_code)?.title}</span>
                      </span>
                      <span className="truncate">
                        {c.incoming} new, {plural(c.free_seats, 'seat')} free
                      </span>
                      <span className={`truncate ${result.warn ? 'text-warn' : 'text-muted'}`}>{result.text}</span>
                      <Dropdown<OnFull>
                        label={`When ${c.course_code} is full`}
                        width="w-full"
                        value={strategy}
                        onChange={(v) => setFull({ ...full, [c.course_code]: v })}
                        options={STRATEGIES}
                      />
                    </li>
                  )
                })}
                {clashes.map((c) => {
                  const key = clashKey(c)
                  const isParked = parked.includes(c.register_number)
                  const left = c.courses.length - (unseat[key] ? unseat[key].split(',').length : 0)
                  return (
                    <li key={key} className={`${row} h-13 ${columns}`}>
                      <span className="flex min-w-0 items-center gap-3">
                        <TriangleAlert size={15} className="shrink-0 text-warn" />
                        <span className="truncate font-semibold">{c.name}</span>
                        <span className="shrink-0 text-xs text-muted tabular-nums">{c.register_number}</span>
                      </span>
                      <span className="truncate" title={`${DAY_NAMES[c.day]}: ${c.courses.join(', ')}`}>
                        {DAY_NAMES[c.day]}: {c.courses.join(', ')}
                      </span>
                      <span className={`truncate ${!isParked && left > 1 ? 'text-warn' : 'text-muted'}`}>
                        {isParked ? 'Not seated' : left > 1 ? 'Has a clash' : 'No clash'}
                      </span>
                      <Dropdown<string>
                        label={`Clash for ${c.name}`}
                        width="w-full"
                        value={isParked ? 'park' : (unseat[key] ?? '')}
                        onChange={(v) => {
                          const others = parked.filter((r) => r !== c.register_number)
                          setParked(v === 'park' ? [...others, c.register_number] : others)
                          if (v !== 'park') setUnseat({ ...unseat, [key]: v })
                        }}
                        options={[
                          { value: '', label: c.courses.length === 2 ? 'Keep both' : 'Keep all' },
                          ...c.late_courses.map((code) => ({ value: code, label: `Skip ${code}` })),
                          ...(c.late_courses.length > 1 ? [{ value: c.late_courses.join(','), label: 'Skip all new ones' }] : []),
                          { value: 'park', label: 'Skip every new course' },
                        ]}
                      />
                    </li>
                  )
                })}
              </ul>
            </>
          )}
        </div>

        <footer className="flex items-center gap-2 border-t border-line px-5 py-3">
          {!nothing && (
            <input
              ref={nameBox}
              aria-label="Name this change"
              aria-invalid={unnamed}
              className={`h-9 w-96 ${field} ${unnamed ? 'border-bad! ring-3 ring-bad-soft outline-none' : ''}`}
              placeholder={`Name this change, ${info.example}`}
              value={name}
              onChange={(e) => {
                setName(e.target.value)
                setUnnamed(false)
              }}
            />
          )}
          <Button className="ml-auto h-9" onClick={onCancel}>Cancel</Button>
          <Button className="h-9" type="submit" variant="primary" disabled={!ready}>
            {busy ? 'Working\u2026' : 'Apply to timetable'}
          </Button>
        </footer>
      </form>
    )
  } else {
    const elsewhere = baseId !== view.active_history_id
    body = (
      <div className="flex min-h-0 flex-1 px-5 py-4">
        <div
          className={`flex flex-1 flex-col items-center justify-center gap-5 rounded-xl border-2 border-dashed px-6 text-center ${
            dragging ? 'border-accent bg-accent-soft' : 'border-line'
          }`}
        >
          <FileSpreadsheet size={48} className="text-accent" />
          <div>
            <h1 className="m-0 text-xl font-semibold">{info.title}</h1>
            <p className="m-0 mt-1 text-muted">{info.text}</p>
          </div>
          <Button variant="primary" disabled={busy} onClick={onChoose}>
            <FileSpreadsheet size={16} /> {busy ? 'Working\u2026' : 'Choose Excel file'}
          </Button>
          {/* The timetable screen shows the active version, so another base is looked up in History. */}
          <button type="button" onClick={elsewhere ? onShowHistory : onShowTimetable} className="text-xs font-semibold text-accent hover:underline">
            {elsewhere ? 'View history' : 'View timetable'}
          </button>
        </div>
      </div>
    )
  }

  return (
    <div className="flex h-full min-h-0 flex-col">
      <div className="flex flex-wrap items-center gap-2 px-5 pt-3">
        <div className="flex h-9 rounded-lg border border-line bg-surface p-0.5" role="group" aria-label="Kind of change">
          {MODES.map((m) => (
            <button
              key={m.id}
              type="button"
              aria-pressed={mode === m.id}
              onClick={() => onMode(m.id)}
              className={`rounded-md px-3 text-[13px] font-semibold ${mode === m.id ? 'bg-accent-soft text-accent' : 'text-muted hover:text-ink'}`}
            >
              {m.label}
            </button>
          ))}
        </div>
        <VersionPicker entries={entries} value={baseId} activeId={view.active_history_id} disabled={busy} onChange={onBase} />
        {base && latest && base.id !== latest.id && (
          <span className="flex items-center gap-1.5 text-xs text-accent">
            <GitBranch size={13} /> Branching from #{base.version}
          </span>
        )}
        <Button size="sm" className="ml-auto h-9" disabled={busy || view.undo_depth === 0} onClick={onUndo}>
          <Undo2 size={14} /> Undo
        </Button>
      </div>
      {body}
    </div>
  )
}
