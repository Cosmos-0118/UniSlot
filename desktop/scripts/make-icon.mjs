// Draws the original UniSlot mark (a week grid with one highlighted slot) as a 1024px PNG,
// the source image for `tauri icon`.
import { writeFileSync } from 'node:fs'
import { deflateSync, crc32 } from 'node:zlib'

const size = 1024
const pixels = Buffer.alloc((size * 4 + 1) * size)

function inRounded(x, y, left, top, width, height, radius) {
  const dx = Math.max(left + radius - x, 0, x - (left + width - radius))
  const dy = Math.max(top + radius - y, 0, y - (top + height - radius))
  return x >= left && x < left + width && y >= top && y < top + height && dx * dx + dy * dy <= radius * radius
}

const cells = []
for (let column = 0; column < 3; column++) {
  for (let row = 0; row < 3; row++) {
    cells.push({ x: 188 + column * 228, y: 188 + row * 228, accent: column === row })
  }
}

for (let y = 0; y < size; y++) {
  for (let x = 0; x < size; x++) {
    const offset = y * (size * 4 + 1) + 1 + x * 4
    if (!inRounded(x, y, 32, 32, 960, 960, 208)) continue
    const cell = cells.find((c) => inRounded(x, y, c.x, c.y, 192, 192, 44))
    const color = !cell ? [30, 58, 138] : cell.accent ? [52, 211, 153] : [226, 232, 240]
    pixels.set([...color, 255], offset)
  }
}

function chunk(type, data) {
  const body = Buffer.concat([Buffer.from(type), data])
  const head = Buffer.alloc(4)
  head.writeUInt32BE(data.length)
  const tail = Buffer.alloc(4)
  tail.writeUInt32BE(crc32(body))
  return Buffer.concat([head, body, tail])
}

const header = Buffer.alloc(13)
header.writeUInt32BE(size, 0)
header.writeUInt32BE(size, 4)
header.set([8, 6, 0, 0, 0], 8)
writeFileSync(
  process.argv[2] ?? 'app-icon.png',
  Buffer.concat([
    Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]),
    chunk('IHDR', header),
    chunk('IDAT', deflateSync(pixels)),
    chunk('IEND', Buffer.alloc(0)),
  ]),
)
