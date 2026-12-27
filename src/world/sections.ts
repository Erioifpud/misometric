import type { Tag } from 'nbtify'
import { legacyState } from '../decode/legacy'
import type { Nbt, Section } from '../domain'
import { blockState, compound, integer } from './tags'

// Read native 32-bit halves of each NBT long instead of doing BigInt math per block.
const lowLane = new Uint8Array(new Uint32Array([1]).buffer)[0] === 1 ? 0 : 1

function paletted(y: number, entries: Tag | undefined, data: Tag | undefined): Section {
  if (!Array.isArray(entries) || !entries.length || entries.length > 4096)
    throw new Error(`区段 Y=${y} 的调色板大小无效`)
  const palette = entries.map(blockState)
  if (palette.length === 1 && data === undefined) return { y, palette }
  if (!(data instanceof BigInt64Array || data instanceof BigUint64Array))
    throw new Error(`区段 Y=${y} 缺少方块索引`)

  // Before 1.16 entries could straddle longs. The exact array size identifies
  // the layout even in chunks missing DataVersion; equal sizes imply equal layouts.
  const bits = Math.max(4, Math.ceil(Math.log2(palette.length)))
  const padded = data.length === Math.ceil(4096 / Math.floor(64 / bits))
  if (!padded && data.length !== 64 * bits) throw new Error(`区段 Y=${y} 的方块索引长度错误：${data.length}`)
  const words = new Uint32Array(data.buffer, data.byteOffset, data.length * 2)
  if (palette.length === 1) {
    if (words.some((word) => word !== 0)) throw new Error(`区段 Y=${y} 的方块索引超出调色板`)
    return { y, palette }
  }
  const mask = (1 << bits) - 1
  const indices = new Uint16Array(4096)
  let bit = 0,
    uniform = true
  for (let i = 0; i < 4096; i++, bit += bits) {
    if (padded && (bit & 63) + bits > 64) bit = (bit + 63) & ~63
    const lane = bit >>> 5,
      shift = bit & 31
    let index = words[lane ^ lowLane] >>> shift
    if (shift + bits > 32) index |= words[(lane + 1) ^ lowLane] << (32 - shift)
    index &= mask
    if (index >= palette.length) throw new Error(`区段 Y=${y} 的方块索引 ${index} 超出调色板，偏移 ${i}`)
    indices[i] = index
    if (index !== indices[0]) uniform = false
  }
  return uniform ? { y, palette: [palette[indices[0]]] } : { y, palette, indices }
}

function bytes(value: Tag | undefined, field: string, length?: number) {
  if (
    !(value instanceof Int8Array || value instanceof Uint8Array) ||
    (length !== undefined && value.length !== length)
  ) {
    throw new Error(`无效的 ${field} 字节数组`)
  }
  return value
}

function append(out: Section[], section: Section) {
  const { palette } = section
  if (
    palette.every(
      (name) => name === 'minecraft:air' || name === 'minecraft:cave_air' || name === 'minecraft:void_air',
    )
  )
    return
  out.push(section)
}

function numeric(out: Section[], source: Nbt, y?: number) {
  const flat = y === undefined
  const blocks = bytes(source.Blocks, 'Blocks', flat ? undefined : 4096)
  if (flat && blocks.length !== 32768 && blocks.length !== 65536)
    throw new Error(`旧版区块 Blocks 长度无效：${blocks.length}`)
  const height = blocks.length / 256
  const add = source.Add === undefined ? undefined : bytes(source.Add, 'Add', blocks.length / 2)
  const data = source.Data === undefined ? undefined : bytes(source.Data, 'Data', blocks.length / 2)
  for (let base = 0; base < height; base += 16) {
    const palette: string[] = []
    const lookup = new Map<number, number>()
    const byState = new Map<string, number>()
    let indices: Uint16Array | undefined
    for (let i = 0; i < 4096; i++) {
      // Alpha/MCRegion store complete X,Z,Y columns; Anvil already uses Y,Z,X.
      const offset = flat ? ((i & 15) * 16 + ((i >> 4) & 15)) * height + base + (i >> 8) : i
      const shift = (offset & 1) * 4
      let id = blocks[offset] & 255
      if (add) id |= ((add[offset >> 1] >>> shift) & 15) << 8
      const meta = data ? (data[offset >> 1] >>> shift) & 15 : 0
      const code = (id << 4) | meta
      let index = lookup.get(code)
      if (index === undefined) {
        const state = legacyState(id, meta)
        index = byState.get(state)
        if (index === undefined) {
          index = palette.push(state) - 1
          byState.set(state, index)
        }
        lookup.set(code, index)
      }
      if (index) {
        indices ??= new Uint16Array(4096)
        indices[i] = index
      }
    }
    append(out, { y: y ?? base / 16, palette, indices })
  }
}

export function sections(root: Nbt): Section[] {
  const level = root.Level ?? root
  if (!compound(level)) throw new Error('区块 Level 不是复合标签')
  const out: Section[] = []
  if (level.Blocks !== undefined) {
    numeric(out, level)
    return out
  }
  const list = level.sections ?? level.Sections
  if (!Array.isArray(list)) throw new Error('未找到地形区段列表')
  const seen = new Set<number>()
  for (const section of list) {
    if (!compound(section)) throw new Error('无效的地形区段')
    const y = integer(section.Y, '区段 Y')
    if (y < -128 || y > 127 || seen.has(y)) throw new Error(`区段 Y=${y} 越界或重复`)
    seen.add(y)
    if (section.Blocks !== undefined) {
      numeric(out, section, y)
    } else if (section.block_states !== undefined) {
      const states = section.block_states
      if (!compound(states)) throw new Error(`区段 Y=${y} 的 block_states 无效`)
      append(out, paletted(y, states.palette, states.data))
    } else if (section.Palette !== undefined || section.BlockStates !== undefined) {
      append(out, paletted(y, section.Palette, section.BlockStates))
    }
    // Light- and biome-only sections have no terrain.
  }
  return out.sort((a, b) => a.y - b.y)
}
