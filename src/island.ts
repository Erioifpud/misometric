import type { Scene, Section } from './domain'

// A small, deterministic voxel landscape. It goes through the same cut, lighting
// and projection as imported scenes; no downloaded textures or preview bitmap.
export function island(): Scene {
  let seed = 52
  const random = () => (seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0) / 4294967296
  const pick = (...list: string[]) => list[Math.floor(random() * list.length)]
  const blocks = new Map<number, Uint16Array>()
  const palette = ['minecraft:air']
  const ids = new Map<string, number>()
  function put(x: number, y: number, z: number, name: string) {
    if (x < 0 || x >= 64 || z < 0 || z >= 64 || y < 0) return
    const key = (x >> 4) + (z >> 4) * 4 + (y >> 4) * 16
    let data = blocks.get(key)
    if (!data) blocks.set(key, (data = new Uint16Array(4096)))
    let id = ids.get(name)
    if (!id) ids.set(name, (id = palette.push('minecraft:' + name) - 1))
    data[(x & 15) + (z & 15) * 16 + (y & 15) * 256] = id
  }
  function box(x: number, y: number, z: number, w: number, h: number, d: number, name: string) {
    for (let i = 0; i < w; i++)
      for (let j = 0; j < d; j++) for (let k = 0; k < h; k++) put(x + i, y + k, z + j, name)
  }
  const river = (z: number) => 30 + 2.7 * Math.sin(z / 4) + Math.max(0, 30 - z) ** 2 / 12
  const heights = new Uint8Array(4096)
  const trees = [
    [6, 9, 16],
    [8, 18, 19],
    [5, 24, 12],
    [6, 32, 15],
    [11, 38, 12],
    [15, 41, 9],
    [20, 43, 6],
    [12, 7, 12],
    [18, 6, 17],
    [24, 8, 13],
    [29, 8, 19],
    [34, 6, 14],
    [37, 11, 11],
    [43, 12, 15],
    [47, 14, 9],
    [31, 17, 8],
    [44, 25, 9],
    [49, 28, 15],
    [45, 32, 12],
    [48, 38, 10],
    [43, 42, 7],
    [39, 44, 5],
  ]
  for (let z = 2; z <= 49; z++)
    for (let x = 2; x <= 53; x++) {
      const r = Math.hypot(Math.max(0, Math.abs(x - 27) - 15), Math.max(0, Math.abs(z - 25) - 13))
      if (r > 10.7 + Math.sin(x * 1.4 + z) * 0.8 + random() * 1.6) continue
      const bank = Math.abs(x - river(z)) - (4.8 + Math.cos(z * 0.45))
      const hill = Math.max(0, 14 - z) * 0.41 + Math.max(0, 12 - x) * 0.5 + Math.max(0, x - 42) * 0.48
      let y = Math.round(
        11.5 + hill + Math.sin(x * 0.4 + z * 0.2) * 0.6 + Math.cos(z * 0.4) * 0.6 + random() * 0.45,
      )
      if (x >= 10 && x <= 28 && z >= 12 && z <= 29) y = 13
      y = Math.min(y, 9 + Math.max(0, Math.round(bank * 0.73 + random() * 0.65)))
      if (bank < 0) y = 8
      heights[x + z * 64] = y
      const bottom = Math.floor(1 + random() * 2.5 + Math.sin(x / 3 + z / 5) * 1.1)
      for (let j = bottom; j <= y; j++) {
        const layer = j + Math.sin(x * 0.4) * 0.6 + random() * 0.8
        put(
          x,
          j,
          z,
          j === y
            ? y === 8
              ? 'water'
              : y === 9
                ? pick('sand', 'sand', 'gravel')
                : pick('grass_block', 'grass_block', 'moss_block')
            : j >= y - 2
              ? 'dirt'
              : layer < 4
                ? pick('deepslate', 'basalt')
                : layer < 6
                  ? 'tuff'
                  : pick('stone', 'stone', 'andesite', 'cobblestone', 'tuff'),
        )
      }
      if (y === 8) {
        if (z >= 46 || x >= 50) {
          for (let j = 1; j < 8; j++) put(x, j, z, 'water')
          if (z === 49 && random() > 0.3) put(x, 1, z + 1, 'ice')
        } else if (random() < 0.045) put(x, 9, z, 'lily_pad')
        continue
      }
      if (
        (Math.abs(x - 18 + 2 * Math.sin(z / 4)) <= 1.5 && z > 23) ||
        (Math.abs(z - 34) < 1.6 && x >= 18 && x < 44)
      ) {
        put(x, y, z, pick('dirt_path', 'dirt_path', 'sandstone', 'gravel'))
      } else if (random() < 0.065) {
        put(
          x,
          y + 1,
          z,
          y === 9 || random() < 0.25
            ? 'cobblestone_slab'
            : pick('dandelion', 'poppy', 'oxeye_daisy', 'pink_tulip', 'short_grass'),
        )
      }
    }
  for (const [x, z, h] of trees) {
    const y = heights[x + z * 64]
    if (!y) continue
    box(x, y, z, 1, h, 1, 'spruce_log')
    for (let i = 3; i <= h + 1; i++) {
      const size = Math.min(4.3, (h + 1 - i) * 0.23 + 0.96 - (i % 3) * 0.6)
      for (let a = -4; a <= 4; a++)
        for (let b = -4; b <= 4; b++) {
          if (a === 0 && b === 0 ? i < h : Math.hypot(a, b) > size + random() * 0.6) continue
          put(
            x + a,
            y + i,
            z + b,
            i < h * 0.46
              ? 'spruce_leaves'
              : i > h * 0.83
                ? 'birch_leaves'
                : pick('oak_leaves', 'spruce_leaves', 'oak_leaves'),
          )
        }
    }
  }
  // Timber framing, inset panes, deep tiled gables and a stone chimney.
  const beam = 'dark_oak_log'
  function cottage(x: number, z: number, radius: number, depth: number, y: number) {
    const front = z + depth - 1
    for (let a = -radius; a <= radius; a++) {
      const rise = radius - Math.abs(a)
      box(x + a, 9, z, 1, y - 9, depth, 'stone_bricks')
      box(x + a, y, z, 1, 6 + rise, depth, 'smooth_sandstone')
      box(x + a, y + 5, z, 1, 1, depth, beam)
      if (Math.abs(a) === radius || a === 0) box(x + a, y, z, 1, 6 + rise, depth, beam)
    }
    for (let i = 0; i < depth; i += 5) box(x + radius, y, z + i, 1, 6, 1, beam)
    for (let i = 2; i < depth - 1; i += 5) {
      box(x + radius, y + 2, z + i, 1, 2, 2, 'glowstone')
      box(x + radius + 1, y + 1, z + i - 1, 1, 1, 4, 'spruce_slab')
    }
    for (const a of [-radius + 2, radius - 3]) {
      box(x + a, y + 2, front, 2, 2, 1, 'glowstone')
      box(x + a - 1, y + 1, front + 1, 4, 1, 1, 'spruce_slab')
    }
    box(x - 1, y, front, 3, 4, 1, 'spruce_planks')
    box(x - 2, y + 4, front + 1, 5, 1, 2, beam)
    box(x - 1, y + 7, front, 3, 2, 1, 'glowstone')
    for (let a = -radius - 2; a <= radius + 2; a++) {
      const roof = y + 6 + radius - Math.abs(a)
      box(x + a, roof - 1, z - 2, 1, 1, depth + 4, beam)
      for (let i = -2; i < depth + 2; i++)
        put(
          x + a,
          roof,
          z + i,
          a === 0 ? 'brick_slab' : pick('bricks', 'bricks', 'red_terracotta', 'orange_terracotta'),
        )
    }
    box(x + 2, y + radius + 3, z + 2, 2, 6, 2, 'stone_bricks')
    box(x + 2, y + radius + 9, z + 2, 2, 1, 2, beam)
  }
  cottage(18, 14, 6, 12, 14)
  // A footbridge with raised rails, lamps and a little fenced garden.
  for (let x = 22; x <= 40; x++) {
    const y = x >= 25 && x <= 37 ? 13 : 12
    box(x, y, 32, 1, 1, 5, 'oak_planks')
    for (const z of [32, 36]) {
      if ((x - 23) % 4 === 0) {
        box(x, 6, z, 1, y - 3, 1, 'spruce_log')
        put(x, y + 3, z, 'lantern')
      } else put(x, y + 1, z, 'oak_fence')
    }
  }
  for (let x = 9; x <= 26; x++) if (x < 16 || x > 20) put(x, heights[x + 29 * 64] + 1, 29, 'oak_fence')
  for (let i = 0; i < 27; i++) {
    const x = Math.floor(random() * 6 + 37),
      z = Math.floor(random() * 4 + 36)
    put(x, heights[x + z * 64] + 1, z, pick('pumpkin', 'oak_leaves', 'dandelion'))
  }
  const chunks = Array.from({ length: 16 }, (_, i) => ({ x: i % 4, z: i >> 2 }))
  return {
    name: '云杉溪谷',
    format: '示例场景',
    chunks,
    bounds: { min: { x: 2, y: 0, z: 2 }, max: { x: 53, y: 37, z: 50 } },
    async load({ x, z }) {
      const sections: Section[] = []
      for (let y = 0; y < 3; y++) {
        const indices = blocks.get(x + 4 * z + 16 * y)
        if (indices) sections.push({ y, palette, indices })
      }
      return sections
    },
  }
}
