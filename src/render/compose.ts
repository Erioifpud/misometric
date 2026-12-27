import type { Point } from '../domain'
import type { Material } from './material'
import { lowest, Silhouette } from './silhouette'
import type { Tile } from './tile'
import { lightX, lightZ, maxUnit, shift, type View } from './view'

interface Surface extends Point {
  block: Material
}

// A world has no intrinsic object boundary. Find a connected feature near the
// frame centre, rather than fitting an entire dimension or bedrock.
const built =
  /(?:planks|brick|concrete|wool|glass|terracotta|redstone|piston|repeater|comparator|rail|door|observer|dispenser|dropper|lever|lamp|torch|stairs|slab|fence|chest|lantern)/

function subject(points: Surface[], view: View, radius: number) {
  const side = radius * 2 + 1
  const levels = Int32Array.from(points, (p) => p.y).sort()
  const floor = levels[Math.floor(points.length * 0.15)]
  // Keep raised structures separate from low paths and wiring that can span
  // an entire city. On flatter ground material cues are more informative.
  const relief = levels[Math.floor(points.length * 0.9)] - floor
  const threshold = relief >= 12 ? floor + relief * 0.42 : floor + 1
  const grid = new Int32Array(side * side)
  const centerX = Math.round(view.x),
    centerZ = Math.round(view.z)
  for (let i = 0; i < points.length; i++) {
    const { x, y, z, block } = points[i]
    if (y > threshold || (relief < 12 && built.test(block.name)))
      grid[(z - centerZ + radius) * side + x - centerX + radius] = i + 1
  }
  let best = -Infinity,
    selected: Surface[] = []
  for (let start = 0; start < grid.length; start++) {
    if (!grid[start]) continue
    const group: Surface[] = []
    const queue = [start]
    group.push(points[grid[start] - 1])
    grid[start] = 0
    let nearest = Infinity,
      features = 0
    for (let i = 0; i < queue.length; i++) {
      const index = queue[i],
        p = group[i]
      nearest = Math.min(nearest, Math.hypot(p.x - view.x, p.z - view.z))
      if (built.test(p.block.name)) features++
      const x = index % side
      // Bridge a one-cell gap (doorways, rows of parallel wiring).
      for (let dz = -2; dz <= 2; dz++)
        for (let dx = Math.max(-x, -2); dx <= Math.min(2, side - 1 - x); dx++) {
          const next = index + dz * side + dx
          if (!grid[next]) continue
          queue.push(next)
          group.push(points[grid[next] - 1])
          grid[next] = 0
        }
    }
    const score = (Math.log1p(group.length) + 2 * Math.log1p(features)) / (1 + nearest / 9)
    if (score > best) {
      best = score
      selected = group
    }
  }
  // For open terrain use a patch of surface, not a randomly isolated tree.
  if (!selected.length || best < 1)
    selected = points.filter((p) => Math.abs(p.x - view.x) <= 22 && Math.abs(p.z - view.z) <= 22)
  return { points: selected.length ? selected : points, floor }
}

interface Evaluation {
  view: View
  score: number
}

// Extents are exact even for sparse blueprints. Limit the more expensive
// visibility and shadow probes to a deterministic sample of their surface.
export class Composition {
  private readonly bounds = [0, 1, 2, 3].map((turn) => new Silhouette(turn))
  private readonly samples: Surface[] = []
  private readonly heights = new Map<number, Map<number, Int32Array>>()
  private region?: Surface[]
  private columns = 0
  private seed = 73
  private low = Infinity
  private high = -Infinity
  constructor(
    private view: View,
    private radius: number,
  ) {}

  private include(x: number, z: number, bottom: number, top: number) {
    for (const projection of this.bounds) projection.include(x, z, bottom, top)
    this.low = Math.min(this.low, bottom)
    this.high = Math.max(this.high, top)
  }

  add(tile: Tile) {
    let row = this.heights.get(tile.x / 16)
    if (!row) this.heights.set(tile.x / 16, (row = new Map()))
    row.set(tile.z / 16, tile.heights)
    for (let i = 0; i < 256; i++) {
      const y = tile.heights[i]
      if (y < tile.low) continue
      const x = tile.x + (i & 15),
        z = tile.z + (i >> 4)
      if (
        this.radius &&
        (Math.abs(x - Math.round(this.view.x)) > this.radius ||
          Math.abs(z - Math.round(this.view.z)) > this.radius)
      )
        continue
      let index = this.columns++
      if (!this.radius) {
        this.include(x, z, lowest(tile, i), y)
        if (index >= 8192) {
          this.seed = (Math.imul(1664525, this.seed) + 1013904223) >>> 0
          index = Math.floor((this.seed / 4294967296) * this.columns)
          if (index >= 8192) continue
        }
      }
      const layer = tile.layers.get(Math.floor(y / 16))!
      const block = layer.palette[layer.indices?.[i + 256 * (y & 15)] ?? 0]!
      this.samples[index] = { x, y, z, block }
    }
  }

  private height(x: number, z: number) {
    return (
      this.heights.get(Math.floor(x / 16))?.get(Math.floor(z / 16))?.[(x & 15) + 16 * (z & 15)] ?? -Infinity
    )
  }

  selectRegion() {
    if (!this.samples.length) return false
    const { points, floor } = subject(this.samples, this.view, this.radius)
    this.region = points
    let touches = false
    for (const { x, y, z } of points) {
      this.include(x, z, Math.min(y, floor), y)
      if (Math.max(Math.abs(x - this.view.x), Math.abs(z - this.view.z)) >= this.radius - 2) touches = true
    }
    return touches
  }

  result() {
    if (!this.samples.length)
      throw new Error(
        this.radius ? '附近没有可见地形，请移到建筑附近或提高剖切高度' : '剖切范围内没有可见方块',
      )
    const points = this.region ?? this.samples
    let best: Evaluation | undefined
    // Ties preserve the current orientation, including symmetric models.
    for (let offset = 0; offset < 4; offset++) {
      const candidate = this.evaluate((this.view.turn + offset) % 4, points)
      if (!best || candidate.score > best.score + 1e-6) best = candidate
    }
    return best!.view
  }

  private evaluate(turn: number, points: Surface[]): Evaluation {
    const { a, b, left, right, top, bottom } = this.bounds[turn]
    const w = right - left,
      h = bottom - top
    const { width, height, pixel } = this.view
    const usableWidth = width * (this.radius ? 0.78 : 0.88),
      usableHeight = Math.max(height * 0.55, height - 184) * (this.radius ? 0.87 : 1)
    let unit = Math.min(maxUnit, usableWidth / w, usableHeight / h)
    if (pixel && unit >= 8) unit = Math.floor(unit / 2) * 2
    let total = 0,
      visible = 0,
      leftWall = 0,
      rightWall = 0,
      detail = 0,
      front = 0,
      brightness = 0
    const shadows = [0, 0, 0, 0]
    for (const { x, y, z, block } of points) {
      const emphasis = block.faces || block.ports || block.glow ? 4 : built.test(block.name) ? 3 : 1
      total += emphasis
      // Along this orthographic ray one diagonal step lifts the sightline
      // by exactly one block. Tall foreground walls hide rear detail.
      let hidden = false
      for (let k = 1; k <= 12; k++) {
        if (this.height(x + a * k, z + b * k) >= y + k) {
          hidden = true
          break
        }
      }
      if (hidden) continue
      visible += emphasis
      const sideX = Math.min(4, y - this.height(x + a, z)),
        sideZ = Math.min(4, y - this.height(x, z + b))
      const horizontal = block.faces?.facing
      const door = block.name.endsWith('_door') ? block.state.match(/facing=(\w+)/)?.[1] : undefined
      const facing = horizontal ?? door
      const showX = facing === (a > 0 ? 'east' : 'west') && sideX > 0
      const showZ = facing === (b > 0 ? 'south' : 'north') && sideZ > 0
      if (facing && facing !== 'up' && facing !== 'down') detail++
      if (showX || showZ) front++
      const wallX = Math.max(0, sideX) + (showX ? 5 : 0)
      const wallZ = Math.max(0, sideZ) + (showZ ? 5 : 0)
      leftWall += turn % 2 ? wallX : wallZ
      rightWall += turn % 2 ? wallZ : wallX
      const rgb = block.color
      brightness += (emphasis * ((rgb >> 16) * 0.25 + ((rgb >> 8) & 255) * 0.6 + (rgb & 255) * 0.15)) / 255
      for (let sun = 0; sun < 4; sun++)
        for (let k = 1; k <= 8; k++) {
          if (this.height(x + lightX[sun] * k, z + lightZ[sun] * k) >= y + k) {
            shadows[sun] += emphasis * (1 - k * 0.064)
            break
          }
        }
    }
    const weight = Math.max(1, visible)
    const bias = (leftWall - rightWall) / (leftWall + rightWall + 1)
    // Side light on the dominant facade gives depth. Prefer some relief but
    // penalise burying large portions of the subject in cast shadow.
    let sunlight = -Infinity,
      sun = 0
    for (let i = 0; i < 4; i++) {
      const light = (i + turn) % 4
      const separation = [0.26, 0.05, 0.28, 0.03][light]
      const sideLight = [bias, 0, -bias, 0][light]
      const score = separation + 0.18 * sideLight - Math.abs(shadows[i] / weight - 0.16) * 0.8
      if (score > sunlight) {
        sunlight = score
        sun = i
      }
    }
    const shade = Math.max(
      0.42,
      Math.min(0.96, 0.6 + (brightness / weight) * 0.57 - (shadows[sun] / weight) * 0.42),
    )
    const view: View = {
      ...this.view,
      x: 0,
      y: (this.low + this.high) / 2,
      z: 0,
      turn,
      unit: 1,
      sun,
      shade: Math.round(shade * 100) / 100,
    }
    // Invert in block units; scaling large world coordinates by the fractional
    // display zoom first introduces avoidable rounding at pixel boundaries.
    shift(view, (left + right) / 2, (top + bottom) / 2 + view.y)
    view.unit = unit
    const coverage = ((w * unit) / usableWidth) * ((h * unit) / usableHeight)
    // Reward readable block size as well as coverage: a diagonal bridge can
    // fill the short axis of the frame while becoming almost a single line.
    const score =
      visible / total +
      coverage * 0.38 +
      Math.log(unit) * 0.18 +
      (front / Math.max(1, detail)) * 0.34 +
      sunlight * 0.24
    return { score, view }
  }
}
