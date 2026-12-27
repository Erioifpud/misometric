import type { Box, Material } from './material'
import type { Connect } from './connections'
import { part } from './parts'

const cache: Box[][] = []
function shape(mask: number) {
  if (cache[mask]) return cache[mask]
  const parts: Box[] = []
  if (mask & 3) parts.push(part(mask & 1 ? 0 : 7, 0, 7, mask & 2 ? 16 : 9, 16, 9))
  if (!(mask & 3)) parts.push(part(7, 0, mask & 4 ? 0 : 7, 9, 16, mask & 8 ? 16 : 9))
  else {
    if (mask & 4) parts.push(part(7, 0, 0, 9, 16, 7))
    if (mask & 8) parts.push(part(7, 0, 9, 9, 16, 16))
  }
  return (cache[mask] = parts)
}

function joins(m?: Material) {
  return (
    m &&
    ((!m.boxes && m.name !== 'water' && m.name !== 'lava') ||
      m.name.endsWith('glass') ||
      m.name.endsWith('glass_pane'))
  )
}
const connect: Connect = (at, x, y, z) =>
  shape(
    (joins(at(x - 1, y, z)) ? 1 : 0) |
      (joins(at(x + 1, y, z)) ? 2 : 0) |
      (joins(at(x, y, z - 1)) ? 4 : 0) |
      (joins(at(x, y, z + 1)) ? 8 : 0),
  )

export function panes(state: string) {
  const mask =
    (state.includes('west=true') ? 1 : 0) |
    (state.includes('east=true') ? 2 : 0) |
    (state.includes('north=true') ? 4 : 0) |
    (state.includes('south=true') ? 8 : 0)
  return { boxes: shape(mask), connect: /(west|east|north|south)=/.test(state) ? undefined : connect }
}

// Straight-alpha RGBA, including when both the background and foreground
// are translucent. Preserve the original pigment when drawing into empty PNG.
export function over(bg: number, fg: number, opacity: number) {
  const behind = ((bg >>> 24) * (255 - opacity)) / 255
  if (!behind) return (fg & 0xffffff) | (opacity << 24)
  const alpha = opacity + behind
  const weight = opacity / alpha
  const r = (bg & 255) * (1 - weight) + (fg & 255) * weight
  const g = ((bg >>> 8) & 255) * (1 - weight) + ((fg >>> 8) & 255) * weight
  const b = ((bg >>> 16) & 255) * (1 - weight) + ((fg >>> 16) & 255) * weight
  return Math.round(r) | (Math.round(g) << 8) | (Math.round(b) << 16) | (Math.round(alpha) << 24)
}
