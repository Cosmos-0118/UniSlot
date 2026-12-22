import { useEffect, useRef } from 'react'
import type { Progress } from '../types'

export type SearchGraph = Extract<Progress, { kind: 'graph' }>

// Drawn sparingly so the shape stays readable; the solver's graph can be far denser.
const MAX_NODES = 64
const LINKS_PER_NODE = 2
const MAX_CLASH_LINES = 26
const PULSES = 9
const DUST = 150
/** Milliseconds a resolved clash stays lit, and the gap between one line clearing and the next. */
const HEAL_MS = 1400
const HEAL_STAGGER_MS = 90
const NOTE_MS = 2200

interface Node {
  x: number
  y: number
  z: number
  size: number
  glow: number
  label: string
}

interface Edge {
  a: number
  b: number
  clash: boolean
  /** When this clash starts to clear, if it has been picked to. */
  healAt?: number
}

interface Pulse {
  from: number
  to: number
  t: number
  /** Seconds to cross the edge. */
  duration: number
}

/** Stand-in until the solver sends its graph: unlabelled, loosely wired dots. */
const PLACEHOLDER: SearchGraph = {
  kind: 'graph',
  courses: Array.from({ length: 40 }, () => ''),
  days: Array.from({ length: 40 }, () => null),
  edges: Array.from({ length: 80 }, (_, i) => [i % 40, (i * 7 + 11) % 40, 1]),
}

/** The busiest courses, each keeping its heaviest links, plus a handful of clashes. */
function thin({ courses, days, edges }: SearchGraph) {
  // The solver already orders courses by how many students they share.
  const count = Math.min(courses.length, MAX_NODES)
  const kept: Edge[] = []
  const degree = Array.from({ length: count }, () => 0)
  let clashes = 0
  for (const [a, b] of [...edges].sort((p, q) => q[2] - p[2])) {
    if (a >= count || b >= count || a === b) continue
    const clash = days[a] !== null && days[a] === days[b]
    if (clash ? clashes >= MAX_CLASH_LINES : degree[a] >= LINKS_PER_NODE && degree[b] >= LINKS_PER_NODE) continue
    if (clash) clashes++
    degree[a]++
    degree[b]++
    kept.push({ a, b, clash })
  }
  return { labels: courses.slice(0, count), edges: kept }
}

/** Points spread through a ball, with linked courses drawn a little closer together. */
function layout(labels: string[], edges: Edge[]): Node[] {
  const degree = labels.map(() => 0)
  for (const e of edges) {
    degree[e.a]++
    degree[e.b]++
  }
  const most = Math.max(1, ...degree)
  const nodes = labels.map((label, i) => {
    // A Fibonacci sphere, with the radius varied so the points fill it rather than shell it.
    const y = 1 - (2 * (i + 0.5)) / labels.length
    const ring = Math.sqrt(1 - y * y)
    const angle = i * 2.39996
    const radius = 0.55 + 0.45 * ((i * 0.618) % 1)
    return {
      x: Math.cos(angle) * ring * radius,
      y: y * radius,
      z: Math.sin(angle) * ring * radius,
      size: 2.2 + 3.2 * Math.sqrt(degree[i] / most),
      glow: 0,
      label,
    }
  })
  for (let step = 0; step < 40; step++) {
    for (const { a, b } of edges) {
      const p = nodes[a]
      const q = nodes[b]
      const dx = (q.x - p.x) * 0.006
      const dy = (q.y - p.y) * 0.006
      const dz = (q.z - p.z) * 0.006
      p.x += dx
      p.y += dy
      p.z += dz
      q.x -= dx
      q.y -= dy
      q.z -= dz
    }
    for (let i = 0; i < nodes.length; i++) {
      for (let j = i + 1; j < nodes.length; j++) {
        const p = nodes[i]
        const q = nodes[j]
        const dx = p.x - q.x
        const dy = p.y - q.y
        const dz = p.z - q.z
        const push = 0.0009 / (dx * dx + dy * dy + dz * dz + 0.02)
        p.x += dx * push
        p.y += dy * push
        p.z += dz * push
        q.x -= dx * push
        q.y -= dy * push
        q.z -= dz * push
      }
    }
  }
  const reach = Math.max(...nodes.map((n) => Math.hypot(n.x, n.y, n.z)))
  for (const n of nodes) {
    n.x /= reach
    n.y /= reach
    n.z /= reach
  }
  return nodes
}

/** A soft halo, rendered once per colour; far cheaper and smoother than canvas shadows. */
function halo(colour: string) {
  const sprite = document.createElement('canvas')
  sprite.width = sprite.height = 64
  const g = sprite.getContext('2d')!
  const fade = g.createRadialGradient(32, 32, 0, 32, 32, 32)
  fade.addColorStop(0, `${colour}aa`)
  fade.addColorStop(0.3, `${colour}38`)
  fade.addColorStop(1, `${colour}00`)
  g.fillStyle = fade
  g.fillRect(0, 0, 64, 64)
  return sprite
}

const ease = (t: number) => t * t * (3 - 2 * t)

/**
 * The clash graph being searched: dots are courses, lines are shared students, and red lines are pairs that
 * share a day in the starting timetable. As `saved` grows, a matching share of red lines clears. The share is
 * real but the choice of lines is illustrative: the solver does not report which clashes it resolved.
 * The travelling lights are decoration.
 */
export function SearchNetwork({ graph, saved, clashing }: { graph: SearchGraph | null; saved: number; clashing: number }) {
  const canvas = useRef<HTMLCanvasElement>(null)
  const score = useRef({ saved, clashing })

  useEffect(() => {
    score.current = { saved, clashing }
  }, [saved, clashing])
  useEffect(() => {
    const el = canvas.current
    const ctx = el?.getContext('2d')
    if (!el || !ctx) return
    const still = window.matchMedia('(prefers-reduced-motion: reduce)').matches
    const { labels, edges } = thin(graph ?? PLACEHOLDER)
    const nodes = layout(labels, edges)
    const links: number[][] = nodes.map(() => [])
    for (const { a, b } of edges) {
      links[a].push(b)
      links[b].push(a)
    }
    // Background specks give the rotation something to move against.
    const dust = Array.from({ length: DUST }, () => ({
      x: (Math.random() - 0.5) * 2.6,
      y: (Math.random() - 0.5) * 2,
      z: (Math.random() - 0.5) * 2.6,
    }))
    const pulses: Pulse[] = []
    const sprites = new Map<string, HTMLCanvasElement>()
    const born = performance.now()
    let previous = born
    let frame = 0
    let seen = score.current.saved
    const note = { students: 0, at: -Infinity }

    const draw = (now: number) => {
      // A frame can land after React removes the canvas but before the cleanup runs; it has no styles then.
      if (!el.isConnected) return
      const dt = Math.min(0.05, Math.max(0, (now - previous) / 1000))
      previous = now
      const width = el.clientWidth
      const height = el.clientHeight
      const ratio = window.devicePixelRatio || 1
      if (el.width !== Math.round(width * ratio) || el.height !== Math.round(height * ratio)) {
        el.width = Math.round(width * ratio)
        el.height = Math.round(height * ratio)
      }
      ctx.setTransform(ratio, 0, 0, ratio, 0, 0)
      ctx.clearRect(0, 0, width, height)

      const style = getComputedStyle(el)
      const accent = style.getPropertyValue('--accent')
      const bad = style.getPropertyValue('--bad')
      const ink = style.getPropertyValue('--ink')
      const good = style.getPropertyValue('--good')
      let sprite = sprites.get(accent)
      if (!sprite) sprites.set(accent, (sprite = halo(accent)))

      const appear = still ? 1 : ease(Math.min(1, (now - born) / 900))
      const turn = still ? 0.6 : (now / 1000) * 0.09
      const tilt = still ? 0.25 : 0.25 + Math.sin(now / 7000) * 0.12
      const [cosY, sinY, cosX, sinX] = [Math.cos(turn), Math.sin(turn), Math.cos(tilt), Math.sin(tilt)]
      const spreadX = Math.min(width * 0.4, height * 0.85)
      const spreadY = height * 0.4
      // Rotates, then applies perspective; `near` runs from 0 at the back to 1 at the front.
      const project = (p: { x: number; y: number; z: number }) => {
        const x = p.x * cosY + p.z * sinY
        const z0 = p.z * cosY - p.x * sinY
        const y = p.y * cosX - z0 * sinX
        const z = p.y * sinX + z0 * cosX
        const scale = 2.8 / (2.8 - z)
        return {
          x: width / 2 + x * spreadX * scale * (0.92 + 0.08 * appear),
          y: height / 2 + y * spreadY * scale * (0.92 + 0.08 * appear),
          scale,
          near: Math.min(1, Math.max(0, (z + 1) / 2)),
        }
      }
      const at = nodes.map(project)

      ctx.fillStyle = ink
      for (const speck of dust) {
        const p = project(speck)
        ctx.globalAlpha = (0.06 + 0.2 * p.near) * appear
        ctx.beginPath()
        ctx.arc(p.x, p.y, 0.9 * p.scale, 0, Math.PI * 2)
        ctx.fill()
      }

      const gained = score.current.saved - seen
      seen = score.current.saved
      if (!still && gained > 0) {
        const red = edges.filter((e) => e.clash && e.healAt === undefined)
        const share = gained / (gained + score.current.clashing)
        const count = Math.min(red.length, Math.max(1, Math.round(red.length * share)))
        for (let i = 0; i < count; i++) {
          const [edge] = red.splice(Math.floor(Math.random() * red.length), 1)
          edge.healAt = now + i * HEAL_STAGGER_MS
        }
        // Improvements arriving while the note is still up add to it.
        note.students = now - note.at < NOTE_MS ? note.students + gained : gained
        note.at = now
      }

      for (const edge of edges) {
        const { a, b } = edge
        const near = (at[a].near + at[b].near) / 2
        let clash = edge.clash
        if (edge.healAt !== undefined && now >= edge.healAt) {
          if (clash) {
            edge.clash = clash = false
            nodes[a].glow = nodes[b].glow = 1
          }
          const lit = 1 - (now - edge.healAt) / HEAL_MS
          if (lit > 0) {
            ctx.strokeStyle = good
            ctx.globalAlpha = lit * appear
            ctx.lineWidth = 1 + 2 * lit
            ctx.beginPath()
            ctx.moveTo(at[a].x, at[a].y)
            ctx.lineTo(at[b].x, at[b].y)
            ctx.stroke()
          }
        }
        ctx.strokeStyle = clash ? bad : accent
        ctx.globalAlpha = (clash ? 0.18 + 0.55 * near * near : 0.04 + 0.26 * near * near) * appear
        ctx.lineWidth = 0.5 + 0.7 * near
        ctx.beginPath()
        ctx.moveTo(at[a].x, at[a].y)
        ctx.lineTo(at[b].x, at[b].y)
        ctx.stroke()
      }

      if (!still && edges.length) {
        if (pulses.length < PULSES && Math.random() < dt * 6) {
          const { a, b } = edges[Math.floor(Math.random() * edges.length)]
          pulses.push({ from: a, to: b, t: 0, duration: 0.9 + Math.random() * 0.8 })
        }
        ctx.lineCap = 'round'
        for (let i = pulses.length - 1; i >= 0; i--) {
          const p = pulses[i]
          p.t += dt / p.duration
          if (p.t >= 1) {
            // The probe lights up where it lands and carries on to a neighbour.
            nodes[p.to].glow = 1
            const onward = links[p.to].filter((n) => n !== p.from)
            if (onward.length && Math.random() < 0.65) {
              Object.assign(p, { from: p.to, to: onward[Math.floor(Math.random() * onward.length)], t: 0 })
            } else pulses.splice(i, 1)
            continue
          }
          const from = at[p.from]
          const to = at[p.to]
          const head = ease(p.t)
          const hx = from.x + (to.x - from.x) * head
          const hy = from.y + (to.y - from.y) * head
          const tail = ease(Math.max(0, p.t - 0.3))
          const tx = from.x + (to.x - from.x) * tail
          const ty = from.y + (to.y - from.y) * tail
          if (Math.hypot(hx - tx, hy - ty) > 0.5) {
            const trail = ctx.createLinearGradient(tx, ty, hx, hy)
            trail.addColorStop(0, `${accent}00`)
            trail.addColorStop(1, accent)
            ctx.strokeStyle = trail
            ctx.globalAlpha = 0.9 * appear
            ctx.lineWidth = 1.8
            ctx.beginPath()
            ctx.moveTo(tx, ty)
            ctx.lineTo(hx, hy)
            ctx.stroke()
          }
          ctx.globalAlpha = appear
          ctx.drawImage(sprite, hx - 9, hy - 9, 18, 18)
        }
      }

      ctx.font = '11px "Segoe UI", sans-serif'
      // Back to front, so near courses cover far ones.
      const order = nodes.map((_, i) => i).sort((a, b) => at[a].near - at[b].near)
      for (const i of order) {
        const n = nodes[i]
        const p = at[i]
        const radius = n.size * p.scale * (0.75 + 0.35 * p.near) + 1.5 * n.glow
        const glow = radius * (6 + 5 * n.glow)
        ctx.globalAlpha = (0.15 + 0.6 * p.near + 0.25 * n.glow) * appear
        ctx.drawImage(sprite, p.x - glow / 2, p.y - glow / 2, glow, glow)
        ctx.globalAlpha = (0.3 + 0.7 * p.near) * appear
        ctx.fillStyle = accent
        ctx.beginPath()
        ctx.arc(p.x, p.y, radius, 0, Math.PI * 2)
        ctx.fill()
        // Only courses at the front are named, so labels never pile up.
        if (n.label && n.glow > 0.05 && p.near > 0.62) {
          ctx.globalAlpha = Math.min(1, n.glow * 1.6) * appear
          ctx.fillStyle = ink
          ctx.fillText(n.label, p.x + radius + 6, p.y + 4)
        }
        n.glow = Math.max(0, n.glow - dt * 0.7)
      }

      const shown = (now - note.at) / NOTE_MS
      if (shown < 1) {
        ctx.globalAlpha = Math.min(1, shown * 8, (1 - shown) * 3)
        ctx.fillStyle = good
        ctx.font = '600 13px "Segoe UI", sans-serif'
        ctx.textAlign = 'center'
        ctx.fillText(`−${note.students} ${note.students === 1 ? 'student' : 'students'} clashing`, width / 2, height - 10 - 6 * ease(shown))
        ctx.textAlign = 'start'
      }
      ctx.globalAlpha = 1
      if (!still) frame = requestAnimationFrame(draw)
    }
    frame = requestAnimationFrame(draw)
    return () => cancelAnimationFrame(frame)
  }, [graph])

  return <canvas ref={canvas} aria-hidden className="h-full w-full" />
}
