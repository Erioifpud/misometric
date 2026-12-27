import type { Box, Material } from './material'
import { PixelArt } from './pixel'
import { ordered } from './parts'
import { over } from './glass'
import type { Mark } from './faces'
import type { Tile, Tiles } from './tile'
import { cos, sin, type View } from './view'
import { Lighting } from './lighting'

const full: Box = [0, 0, 0, 1, 1, 1]
const compass = ['south', 'west', 'north', 'east']

// ImageData stores R,G,B,A bytes. Tint shadowed faces towards cool skylight
// instead of multiplying everything down towards black.
function tint(color: number, k: number) {
  const sky = Math.max(0, 1 - k)
  return (
    0xff000000 |
    Math.min(255, (color >> 16) * k + sky * 15) |
    (Math.min(255, ((color >> 8) & 255) * k + sky * 29) << 8) |
    (Math.min(255, (color & 255) * k + sky * 52) << 16)
  )
}

export class Frame {
  readonly pixels: Uint32Array<ArrayBuffer>
  private readonly depth: Int32Array
  private readonly u: number
  private readonly c: number
  private readonly s: number
  private readonly left: number
  private readonly right: number
  private readonly art?: PixelArt
  private deferred?: Map<number, { draw: (i: number, depth: number) => void; i: number }[]>
  readonly width: number
  readonly height: number
  constructor(
    private v: View,
    private coarse: boolean,
    ratio: number,
    width = Math.ceil(v.width * ratio),
    height = Math.ceil(v.height * ratio),
    private centerY = height / 2,
  ) {
    this.width = width
    this.height = height
    this.u = v.unit * ratio
    this.pixels = new Uint32Array(this.width * this.height)
    this.depth = new Int32Array(this.pixels.length).fill(-2147483648)
    this.c = cos[v.turn]
    this.s = sin[v.turn]
    // Sun directions are numbered clockwise, camera turns counterclockwise.
    const light = (v.sun + v.turn) % 4
    this.left = [0.88, 0.81, 0.63, 0.68][light]
    this.right = [0.62, 0.86, 0.91, 0.71][light]
    if (v.pixel) this.art = new PixelArt(this, this.depth, v.unit, v.edge, this.left, this.right, coarse)
  }

  // Rasterize one projected face from a corner and its two edge vectors.
  private quad(
    x: number,
    y: number,
    ax: number,
    ay: number,
    bx: number,
    by: number,
    depth: number,
    ink: number,
  ) {
    const det = ax * by - ay * bx
    const x0 = Math.max(0, Math.floor(x + Math.min(0, ax) + Math.min(0, bx)))
    const x1 = Math.min(this.width, Math.ceil(x + Math.max(0, ax) + Math.max(0, bx)))
    const y0 = Math.max(0, Math.floor(y + Math.min(0, ay) + Math.min(0, by)))
    const y1 = Math.min(this.height, Math.ceil(y + Math.max(0, ay) + Math.max(0, by)))
    for (let j = y0; j < y1; j++) {
      const dy = j + 0.5 - y
      for (let i = x0; i < x1; i++) {
        const dx = i + 0.5 - x
        const a = (dx * by - dy * bx) / det,
          b = (dy * ax - dx * ay) / det
        if (a < 0 || b < 0 || a > 1 || b > 1) continue
        const index = j * this.width + i
        if (this.depth[index] > depth) continue
        this.depth[index] = depth
        this.pixels[index] = ink
      }
    }
  }

  private stamp(
    marks: Mark[] | undefined,
    depth: number,
    light: number,
    x: number,
    y: number,
    dx: number,
    dy: number,
    ex: number,
    ey: number,
  ) {
    if (!marks) return
    for (const mark of marks) {
      this.quad(
        x + dx * mark.x + ex * mark.y,
        y + dy * mark.x + ey * mark.y,
        dx * mark.w,
        dy * mark.w,
        ex * mark.h,
        ey * mark.h,
        depth,
        tint(mark.color, light),
      )
    }
  }

  private decorate(block: Material, px: number, py: number, depth: number, light: number) {
    const { u, c, s, v } = this
    const { front, back, all, facing } = block.faces!
    const k = u / 16,
      turn = v.turn
    const top = all ?? (facing === 'up' ? front : facing === 'down' ? back : undefined)
    const left =
      all ?? (facing === compass[turn] ? front : facing === compass[(turn + 2) % 4] ? back : undefined)
    const right =
      all ??
      (facing === compass[(turn + 3) % 4] ? front : facing === compass[(turn + 1) % 4] ? back : undefined)
    this.stamp(
      top,
      depth,
      light * 1.055,
      px - s * u,
      py - ((1 + c) * u) / 2,
      (c + s) * k,
      ((c - s) * k) / 2,
      (s - c) * k,
      ((s + c) * k) / 2,
    )
    this.stamp(left, depth, light * (block.glow ? 0.95 : this.left), px - u, py - u / 2, k, k / 2, 0, k)
    this.stamp(right, depth, light * (block.glow ? 0.95 : this.right), px, py, k, -k / 2, 0, k)
  }

  // Orthographic projection has a useful ordering invariant: at equal X'+Z'
  // two distinct columns cannot overlap. Within a column we draw bottom up.
  private box(
    px: number,
    py: number,
    depth: number,
    box: Box,
    m: Material,
    light: number,
    seed: number,
    reflection: number,
  ) {
    const { u, c, s, width, height, pixels } = this
    const a = (box[0] + box[3] - 1) * 0.5,
      b = (box[2] + box[5] - 1) * 0.5
    const rx = (a * c + b * s) * u,
      rz = (b * c - a * s) * u
    const w = (c ? box[3] - box[0] : box[5] - box[2]) * u
    const d = (c ? box[5] - box[2] : box[3] - box[0]) * u
    const left = px + rx - rz - (w + d) * 0.5,
      right = left + w + d
    const back = py + (rx + rz) * 0.5 + (0.5 - box[4]) * u - (w + d) * 0.25
    const h = (box[4] - box[1]) * u
    const color = box[6] ?? m.color
    if (box[8]) {
      const [gx, gz] = box[8]
      const rise = ((gx > 0 ? box[0] : box[3] - 1) * gx + (gz > 0 ? box[2] : box[5] - 1) * gz) * u
      const ax = (c * gx + s * gz) * w,
        az = (c * gz - s * gx) * d
      const x = left + d
      const y = back - rise + Math.min(0, ax) + Math.min(0, az)
      const dy = w / 2 - ax,
        dz = d / 2 - az
      this.quad(x - d, y + dz, w, dy, 0, h, depth, tint(color, light * this.left))
      this.quad(x + w, y + dy, -d, dz, 0, h, depth, tint(color, light * this.right))
      this.quad(x, y, w, dy, -d, dz, depth, tint(color, light * 1.055))
      return
    }
    if (!box[7] && (back > height || back + (w + d) * 0.5 + h < 0 || left >= width || right <= 0)) return
    const reflected = reflection < 0 ? 0 : this.v.graphics.reflectivity
    if (this.art && !box[7] && !m.opacity) {
      this.art.box(depth, left, back, w, d, h, m, color, light, seed, reflection, reflected)
      return
    }
    let top = tint(color, light * 1.055)
    if (reflected) top = over(top, tint(reflection, 1), Math.round(reflected * 255))
    if (box[7]) {
      // Project a rotated square section perpendicular to the shaft. Both
      // visible sides share the same long edge, from the flame to the wall.
      const [dx, dz] = box[7]
      const across = ((c + s) * dx - (c - s) * dz) * u
      const forward = ((c - s) * dx + (c + s) * dz) * u
      const length = Math.hypot(h, forward)
      const sign = Math.sign(across * forward)
      const ax = (sign * w * h) / length,
        ay = (w * (h / 2 + forward)) / length
      const bx = -sign * w,
        by = w / 2
      const x = px + rx - rz + (ax + bx) / 2
      const y = back + (w + d) / 4 + (ay + by) / 2
      this.quad(
        x,
        y,
        -ax,
        -ay,
        -across,
        h - forward / 2,
        depth,
        tint(color, light * (ax > 0 ? this.left : this.right)),
      )
      this.quad(
        x,
        y,
        -bx,
        -by,
        -across,
        h - forward / 2,
        depth,
        tint(color, light * (bx > 0 ? this.left : this.right)),
      )
      this.quad(x, y, -ax, -ay, -bx, -by, depth, top)
      return
    }
    const bevel = this.coarse ? 0 : this.v.edge * Math.min(1, Math.max(0, (this.v.unit - 2) / 9))
    const highlight = bevel && !reflected ? tint(color, light * (1.055 + bevel * 0.14)) : top
    const lip = color !== m.side && !box[6] ? 0.25 * u : 0
    const glassEdge = m.opacity ? tint(color, light * 1.25) : 0
    const stroke = this.art ? 1 : Math.max(1, Math.floor(u / 18))
    const end = Math.min(width, Math.ceil(right - 0.5))
    let face = -1,
      side = 0,
      rim = 0,
      edge = 0
    for (let x = Math.max(0, Math.ceil(left - 0.5)); x < end; x++) {
      const t = x + 0.5 - left
      const y0 = back + Math.abs(t - d) * 0.5
      const y1 = back + (w + d - Math.abs(t - w)) * 0.5
      const start = Math.max(0, Math.ceil(y0 - 0.5)),
        mid = Math.ceil(y1 - 0.5)
      const stop = Math.min(height, Math.ceil(y1 + h - 0.5))
      const normal = t < w ? this.left : this.right
      if (face !== normal) {
        face = normal
        const sideLight = light * (m.glow ? 0.95 : normal)
        side = tint(box[6] ?? m.side, sideLight)
        rim = lip ? tint(color, sideLight) : side
        edge = bevel ? tint(lip ? color : (box[6] ?? m.side), sideLight * (1 - bevel * 0.26)) : rim
      }
      for (let y = start, i = y * width + x; y < stop; y++, i += width) {
        if (this.depth[i] > depth) continue
        this.depth[i] = depth
        const ink =
          y < mid ? (y === mid - 1 ? highlight : top) : y === mid ? edge : y < mid + lip ? rim : side
        if (!m.opacity) pixels[i] = ink
        else {
          const outline =
            u >= 5 &&
            (y + 0.5 - y0 < stroke ||
              Math.abs(y + 0.5 - y1) < stroke * 0.7 ||
              y + 0.5 > y1 + h - stroke ||
              (y >= mid && (t < stroke || Math.abs(t - w) < stroke * 0.55 || right - x - 0.5 < stroke)))
          const shine =
            u >= 10 &&
            y > mid &&
            y - mid < h * 0.45 &&
            Math.abs((t % u) + (y - mid) * 0.6 - u * 0.48) < stroke
          pixels[i] = over(
            pixels[i],
            shine ? 0xfff8ffff : outline ? glassEdge : ink,
            shine || outline ? Math.min(225, m.opacity + 85) : m.opacity,
          )
        }
      }
    }
  }

  finish() {
    // Only columns containing translucent blocks need back-to-front ordering.
    // Draw the entire column bottom-up so opaque parts above glass still win.
    if (this.deferred) {
      for (const depth of [...this.deferred.keys()].sort((a, b) => a - b)) {
        for (const { draw, i } of this.deferred.get(depth)!) draw(i, depth)
      }
      this.deferred = undefined
    }
    this.art?.outline()
  }

  draw(tile: Tile, tiles: Tiles) {
    const { v, u, c, s } = this
    const dx = tile.x - v.x,
      dz = tile.z - v.z
    let ox = this.width / 2 + ((c + s) * dx + (s - c) * dz) * u
    let oy = this.centerY + (((c - s) * dx + (s + c) * dz) * u) / 2
    if (this.art && u % 2 === 0) {
      ox = Math.round(ox)
      oy = Math.round(oy + v.y * u) - v.y * u
    }
    const stepX = c - s,
      stepZ = c + s
    const tx = tile.x / 16,
      tz = tile.z / 16
    const neighbors: (Tile | undefined)[] = []
    for (let z = -1; z <= 1; z++)
      for (let x = -1; x <= 1; x++) neighbors.push(tiles.get(`${tx + x},${tz + z}`))
    const near = (x: number, z: number) => neighbors[4 + (x >> 4) + 3 * (z >> 4)]
    const at = (x: number, y: number, z: number) => {
      if (y > v.cut) return
      const layer = near(x, z)?.layers.get(Math.floor(y / 16))
      return layer?.palette[layer.indices?.[(x & 15) + (z & 15) * 16 + (y & 15) * 256] ?? 0]
    }
    const elevation = (x: number, z: number) => near(x, z)?.heights[(x & 15) + (z & 15) * 16] ?? -Infinity
    const lighting = new Lighting(v, this.coarse, at, elevation)
    const reflect =
      v.graphics.reflections !== 'off' &&
      v.graphics.reflectivity > 0 &&
      (!this.coarse || v.graphics.liveReflections)
    const drawColumn = (i: number, depth: number) => {
      const x = i & 15,
        z = i >> 4,
        highest = tile.heights[i]
      const px = ox + (stepZ * x - stepX * z) * u
      const center = oy + ((stepX * x + stepZ * z) * u) / 2
      const py = center + (v.y - highest) * u
      if (px < -u || px >= this.width + u || py > this.height + u) return
      const seed = Math.imul(tile.x + x, 374761393) ^ Math.imul(tile.z + z, 668265263)
      const hash = Math.imul(seed ^ (seed >>> 13), 1274126177)
      const noise = 0.967 + (hash >>> 24) * 0.00026
      const light = this.coarse ? noise : noise * lighting.factor(x, highest, z)
      const ix = ((x + stepX) & 15) + z * 16,
        iz = x + ((z + stepZ) & 15) * 16
      const nx = near(x + stepX, z),
        nz = near(x, z + stepZ)
      const bottom = Math.max(tile.low, Math.floor(v.y + (center - this.height) / u) - 1)
      const top = Math.min(highest, Math.ceil(v.y + center / u) + 1)
      for (const [sy, layer] of tile.layers) {
        const base = sy * 16
        if (base > top) break
        if (base + 15 < bottom || !layer.occupied[i]) continue
        const mask = ((2 << Math.min(15, top - base)) - 1) & (0xffff << Math.max(0, bottom - base))
        const solid = layer.solid[i]
        const above = (solid >>> 1) | (((tile.layers.get(sy + 1)?.solid[i] ?? 0) & 1) << 15)
        const hidden =
          solid & above & (nx?.layers.get(sy)?.solid[ix] ?? 0) & (nz?.layers.get(sy)?.solid[iz] ?? 0)
        // A cut plane exposes the new top, even if a solid block was directly above it.
        const exposed = highest - base < 16 ? 1 << (highest - base) : 0
        let bits = layer.occupied[i] & mask & (~hidden | exposed)
        while (bits) {
          const dy = 31 - Math.clz32(bits & -bits)
          bits &= bits - 1
          const y = base + dy
          const block = layer.palette[layer.indices?.[i + dy * 256] ?? 0]!
          const cy = center + (v.y - y) * u
          const level = block.glow
            ? 1.1
            : y === highest
              ? light
              : noise *
                (1 - (v.graphics.shadows === 'off' ? 0 : v.shade) * Math.min(0.27, (highest - y) * 0.04))
          const reflection = reflect && y === highest ? lighting.reflection(block, x, y, z) : -1
          if (block.boxes) {
            const boxes =
              v.unit < 8 && block.distant ? block.distant : (block.connect?.(at, x, y, z) ?? block.boxes)
            for (const box of ordered(boxes, v.turn))
              this.box(px, cy, depth, box, block, level, hash + y, reflection)
          } else {
            this.box(px, cy, depth, full, block, level, hash + y, reflection)
            if (block.faces && u >= 4) this.decorate(block, px, cy, depth, level)
          }
        }
      }
    }
    const origin = stepX * (tile.x - Math.floor(v.x)) + stepZ * (tile.z - Math.floor(v.z))
    for (let i = 0; i < 256; i++) {
      if (tile.heights[i] < tile.low) continue
      const depth = origin + stepX * (i & 15) + stepZ * (i >> 4)
      if (tile.translucent?.[i]) {
        const queue = (this.deferred ??= new Map())
        let columns = queue.get(depth)
        if (!columns) queue.set(depth, (columns = []))
        columns.push({ draw: drawColumn, i })
      } else drawColumn(i, depth)
    }
  }
}
