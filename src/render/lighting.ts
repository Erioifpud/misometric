import { over } from './glass'
import type { Box, Material } from './material'
import { cos, sin, lightX, lightZ, type View } from './view'

interface Ray {
  columns: { x: number; z: number; first: number; last: number; radius: number }[]
  slopeX: number
  slopeZ: number
}

// All rays start at the centre of a top face. Walk X/Z boundaries once per
// direction, grouping the crossed voxels so a height check can skip a column.
// Enter both axes at a corner: a voxel touched only at its edge casts no shadow.
function ray(dx: number, dy: number, dz: number): Ray {
  const columns: Ray['columns'] = []
  const ax = Math.abs(dx),
    az = Math.abs(dz)
  let x = 0,
    z = 0
  for (;;) {
    const tx = (x + 0.5) / ax,
      tz = (z + 0.5) / az
    if (tx <= tz) x++
    if (tz <= tx) z++
    const first = 1 + Math.floor(Math.min(tx, tz) * dy)
    const radius = Math.max(x, z, first)
    if (radius > 16) break
    const last = Math.ceil(Math.min((x + 0.5) / ax, (z + 0.5) / az) * dy)
    columns.push({ x: Math.sign(dx) * x, z: Math.sign(dz) * z, first, last, radius })
  }
  return { columns, slopeX: dy / dx, slopeZ: dy / dz }
}

let diagonal: Ray | undefined
let sun: Ray[] | undefined
let sky: Ray[] | undefined

// Intersect model parts rather than treating slabs, open doors and panes as
// full cubes. The ray parameter is height above the reflecting/receiving face.
function intersect(
  boxes: Box[],
  x: number,
  y: number,
  z: number,
  slopeX: number,
  slopeZ: number,
  color: number,
) {
  let nearest = Infinity,
    hit = -1
  for (const box of boxes) {
    const x0 = (x + box[0] - 0.5) * slopeX,
      x1 = (x + box[3] - 0.5) * slopeX
    const z0 = (z + box[2] - 0.5) * slopeZ,
      z1 = (z + box[5] - 0.5) * slopeZ
    const start = Math.max(Math.min(x0, x1), Math.min(z0, z1), y - 1 + box[1])
    if (start < nearest && start < Math.min(Math.max(x0, x1), Math.max(z0, z1), y - 1 + box[4])) {
      nearest = start
      hit = box[6] ?? color
    }
  }
  return hit
}

const polished =
  /^(?:iron_block|gold_block|netherite_block|(?:waxed_)?(?:(?:exposed|weathered|oxidized)_)?(?:cut_)?copper(?:_block)?)$/

export class Lighting {
  constructor(
    private view: View,
    private coarse: boolean,
    private at: (x: number, y: number, z: number) => Material | undefined,
    private elevation: (x: number, z: number) => number,
  ) {}

  private trace(
    x: number,
    y: number,
    z: number,
    path: Ray,
    sx: number,
    sz: number,
    distance: number,
    mode: 'shadow' | 'ao' | 'reflection',
  ) {
    let light = 1,
      occlusion = 0,
      reflected = 0
    for (const step of path.columns) {
      if (step.radius > distance) break
      const dx = sx * step.x,
        dz = sz * step.z
      const last = Math.min(step.last, distance, this.elevation(x + dx, z + dz) - y)
      for (let dy = step.first; dy <= last; dy++) {
        const m = this.at(x + dx, y + dy, z + dz)
        if (!m) continue
        let color = m.color
        if (m.boxes) {
          // At the outermost cell a connection lookup could leave the 3×3 tile neighbourhood.
          const boxes = (step.radius < 16 && m.connect?.(this.at, x + dx, y + dy, z + dz)) || m.boxes
          color = intersect(boxes, dx, dy, dz, sx * path.slopeX, sz * path.slopeZ, color)
          if (color < 0) continue
        }
        const opacity = m.opacity ?? 255
        if (mode === 'reflection') {
          const behind = color | (opacity << 24)
          reflected = reflected ? over(behind, reflected, reflected >>> 24) : behind
          if (reflected >>> 24 === 255) return reflected & 0xffffff
        } else {
          const blocked = light * (opacity / 255)
          occlusion += mode === 'ao' ? blocked * (1 - (Math.max(step.radius, dy) - 1) / distance) : blocked
          light -= blocked
          if (!light) return occlusion
        }
      }
    }
    return mode === 'reflection' ? (reflected ? reflected & 0xffffff : -1) : occlusion
  }

  private contact(x: number, y: number, z: number) {
    if (this.elevation(x, z) < y) return 0
    const m = this.at(x, y, z)
    return m ? (m.opacity ?? 255) / 255 : 0
  }

  factor(x: number, y: number, z: number) {
    if (this.coarse) return 1
    const { graphics: g, shade, sun: direction } = this.view
    let light = 1
    if (shade && g.shadows !== 'off') {
      const sx = lightX[direction],
        sz = lightZ[direction]
      if (g.shadows === 'classic') {
        let transmitted = 1
        for (let k = 1; k <= 8; k++) {
          const blocked = this.contact(x + sx * k, y + k, z + sz * k)
          if (!blocked) continue
          light -= shade * (1 - k * 0.064) * 0.35 * blocked * transmitted
          if (blocked === 1) break
          transmitted *= 1 - blocked
        }
      } else if (g.shadows === 'hard' || g.rays === 1) {
        light -= shade * 0.35 * this.trace(x, y, z, (diagonal ??= ray(1, 1, 1)), sx, sz, g.distance, 'shadow')
      } else {
        sun ??= [
          ray(8, 9, 10),
          ray(10, 9, 8),
          ray(10, 8, 10),
          ray(10, 12, 10),
          ray(8, 8, 10),
          ray(10, 8, 8),
          ray(8, 11, 10),
          ray(10, 11, 8),
        ]
        let blocked = 0
        for (let i = 0; i < g.rays; i++) blocked += this.trace(x, y, z, sun[i], sx, sz, g.distance, 'shadow')
        light -= (shade * 0.35 * blocked) / g.rays
      }
    }
    if (g.aoStrength && g.ao !== 'off') {
      if (g.ao === 'contact') {
        const blocked =
          this.contact(x + 1, y + 1, z) +
          this.contact(x - 1, y + 1, z) +
          this.contact(x, y + 1, z + 1) +
          this.contact(x, y + 1, z - 1)
        // Match the old contact term at the default shade and AO strength.
        light -= g.aoStrength * 0.0624 * blocked
      } else {
        sky ??= [
          ray(8, 4, 1),
          ray(-1, 4, 8),
          ray(-8, 4, -1),
          ray(1, 4, -8),
          ray(4, 5, 4),
          ray(-4, 5, 4),
          ray(-4, 5, -4),
          ray(4, 5, -4),
        ]
        let blocked = 0
        for (let i = 0; i < g.rays; i++) blocked += this.trace(x, y, z, sky[i], 1, 1, g.aoRadius, 'ao')
        light -= (g.aoStrength * 0.45 * blocked) / g.rays
      }
    }
    return light
  }

  reflection(block: Material, x: number, y: number, z: number) {
    const { graphics: g, turn } = this.view
    if (!g.reflectivity || g.reflections === 'off' || (this.coarse && !g.liveReflections)) return -1
    const name = block.name
    if (
      name !== 'water' &&
      name !== 'bubble_column' &&
      (g.reflections !== 'materials' ||
        !(name.endsWith('glass') || name.endsWith('glass_pane') || polished.test(name)))
    )
      return -1
    if (this.elevation(x, z) > y && this.at(x, y + 1, z)) return -1
    // The projection's camera vector is (c-s, 1, c+s). On a horizontal mirror
    // the incoming view ray keeps its horizontal motion and now rises.
    const c = cos[turn],
      s = sin[turn]
    return this.trace(x, y, z, (diagonal ??= ray(1, 1, 1)), s - c, -c - s, g.distance, 'reflection')
  }
}
