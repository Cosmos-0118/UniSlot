import type { CSSProperties } from 'react'
// 5x7 pixel glyphs; '#' is a lit pixel.
const GLYPHS: Record<string, string[]> = {
  U: ['#...#', '#...#', '#...#', '#...#', '#...#', '#...#', '.###.'],
  n: ['.....', '.....', '####.', '#...#', '#...#', '#...#', '#...#'],
  i: ['#', '.', '#', '#', '#', '#', '#'],
  S: ['.####', '#....', '#....', '.###.', '....#', '....#', '####.'],
  l: ['#.', '#.', '#.', '#.', '#.', '#.', '.#'],
  o: ['.....', '.....', '.###.', '#...#', '#...#', '#...#', '.###.'],
  t: ['.#..', '.#..', '####', '.#..', '.#..', '.#..', '..##'],
}

const PIXELS: { x: number; y: number; accent: boolean }[] = []
let width = 0
for (const [index, letter] of [...'UniSlot'].entries()) {
  const rows = GLYPHS[letter]
  rows.forEach((row, y) => {
    for (let x = 0; x < row.length; x++) if (row[x] === '#') PIXELS.push({ x: width + x, y, accent: index >= 3 })
  })
  width += rows[0].length + 1
}
width -= 1

/** The name in the title bar: its pixels drop into place, then a wave runs through now and then. */
export function PixelWordmark() {
  return (
    // One extra row above gives the hop room.
    <svg role="img" aria-label="UniSlot" viewBox={`0 -1 ${width} 8`} width={width * 2} height={16} shapeRendering="crispEdges">
      {PIXELS.map(({ x, y, accent }) => (
        <rect
          key={`${x}-${y}`}
          x={x}
          y={y}
          width={1}
          height={1}
          className="wordmark-pixel"
          // Drop-in runs bottom row first; the wave travels left to right.
          style={
            {
              '--pixel': accent ? 'var(--accent)' : 'var(--ink)',
              animationDelay: `${x * 18 + (6 - y) * 45}ms, ${1400 + x * 35}ms`,
            } as CSSProperties
          }
        />
      ))}
    </svg>
  )
}
