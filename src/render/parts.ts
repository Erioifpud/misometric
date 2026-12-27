import type { Box } from './material'
import { cos, sin } from './view'

// Redstone parts are specified on the block's 16 × 16 × 16 construction grid.
export function part(
  x0: number,
  y0: number,
  z0: number,
  x1: number,
  y1: number,
  z1: number,
  color?: number,
): Box {
  return [
    Math.min(x0, x1) / 16,
    Math.min(y0, y1) / 16,
    Math.min(z0, z1) / 16,
    Math.max(x0, x1) / 16,
    Math.max(y0, y1) / 16,
    Math.max(z0, z1) / 16,
    color,
  ]
}

// Local front is +Z. A face mounted on the floor has its local top towards north.
export function orient(box: Box, face: string): Box {
  const [x, y, z, X, Y, Z, color] = box
  switch (face) {
    case 'north':
      return [1 - X, y, 1 - Z, 1 - x, Y, 1 - z, color]
    case 'east':
      return [z, y, 1 - X, Z, Y, 1 - x, color]
    case 'west':
      return [1 - Z, y, x, 1 - z, Y, X, color]
    case 'up':
      return [x, z, 1 - Y, X, Z, 1 - y, color]
    case 'down':
      return [x, 1 - Z, y, X, 1 - z, Y, color]
    default:
      return box
  }
}

const orders = new WeakMap<Box[], Box[][]>()

// Parts within a cell share its column depth. Cache the painter order per
// model, not per block. A separating plane takes precedence over centroid.
export function ordered(boxes: Box[], turn: number) {
  if (boxes.length < 2) return boxes
  let variants = orders.get(boxes)
  if (!variants) orders.set(boxes, (variants = []))
  if (variants[turn]) return variants[turn]
  const dx = cos[turn] - sin[turn],
    dz = cos[turn] + sin[turn]
  const center = (b: Box) =>
    dx * (b[0] + b[3] - (b[7]?.[0] ?? 0)) + b[1] + b[4] + dz * (b[2] + b[5] - (b[7]?.[1] ?? 0))
  // A long rail or a cauldron wall can straddle the centre of another part.
  // Sort by actual occlusion constraints, not just the two part centres.
  const parts = boxes.slice().sort((a, b) => center(a) - center(b))
  const count = parts.length
  const before = new Uint8Array(count)
  const edges: number[][] = Array.from({ length: count }, () => [])
  for (let i = 0; i < count; i++)
    for (let j = 0; j < i; j++) {
      const a = parts[i],
        b = parts[j]
      if (a[7] || b[7]) continue
      const x = a[3] <= b[0] ? -dx : b[3] <= a[0] ? dx : 0
      const y = a[4] <= b[1] ? -1 : b[4] <= a[1] ? 1 : 0
      const z = a[5] <= b[2] ? -dz : b[5] <= a[2] ? dz : 0
      const near = x > 0 || y > 0 || z > 0,
        far = x < 0 || y < 0 || z < 0
      if (near === far) continue
      const first = far ? i : j,
        last = far ? j : i
      edges[first].push(last)
      before[last]++
    }
  const sorted: Box[] = []
  while (sorted.length < count) {
    const i = before.indexOf(0)
    if (i < 0) return (variants[turn] = parts)
    sorted.push(parts[i])
    before[i] = 255
    for (const j of edges[i]) before[j]--
  }
  return (variants[turn] = sorted)
}
