import { Bot, Building2, Cog, Cpu, Dna, GraduationCap, HardHat, PenTool, Plane, Zap, type LucideIcon } from 'lucide-react'
import type { CSSProperties } from 'react'

/** One hue per day, Monday first. */
export const DAY_HUES = [255, 150, 310, 70, 205, 15]

/** Sets the hue used by the `.hue` class in styles.css. */
export const hue = (h: number) => ({ '--h': h }) as CSSProperties

// An icon and hue for each discipline, matched against the programme name. First match wins.
const DISCIPLINES: [RegExp, LucideIcon, number][] = [
  [/\bAI\b|\bML\b|Data|Artificial/i, Bot, 310],
  [/CSE|Computer|\bIT\b|Software/i, Cpu, 255],
  [/Arch/i, Building2, 70],
  [/Des\b|Design|\(ID\)/i, PenTool, 345],
  [/\bAE\b|Aero/i, Plane, 205],
  [/\bBT\b|Bio/i, Dna, 150],
  [/Civil|\bCE\b/i, HardHat, 15],
  [/\bECE\b|\bEEE\b|\bEIE\b|Electr/i, Zap, 110],
  [/\bME\b|Mech|Auto/i, Cog, 40],
]

export function DisciplineIcon({ program }: { program: string }) {
  const match = DISCIPLINES.find(([pattern]) => pattern.test(program))
  const Icon = match?.[1] ?? GraduationCap
  return <Icon size={15} style={hue(match?.[2] ?? 255)} className="hue shrink-0 text-(--tone)" />
}
