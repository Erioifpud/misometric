import { Int16, type Tag } from 'nbtify'
import { legacyState } from '../decode/legacy'
import { maxBytes, readNbt } from '../decode/nbt'
import type { InputFile, Nbt, Point, Scene } from '../domain'
import { blockState, compound, integer } from '../world/tags'
import { Builder } from './builder'

const origin = { x: 0, y: 0, z: 0 }

function object(tag: Tag | undefined, field: string): Nbt {
  if (!compound(tag)) throw new Error(`蓝图缺少有效的 ${field} 复合标签`)
  return tag
}

function bytes(tag: Tag | undefined, field: string, length?: number) {
  if (
    !(tag instanceof Int8Array || tag instanceof Uint8Array) ||
    (length !== undefined && tag.length !== length)
  ) {
    throw new Error(`蓝图 ${field} 字节数组无效或长度错误`)
  }
  return tag
}

function vector(tag: Tag | undefined, field: string): Point {
  if (compound(tag)) return { x: integer(tag.x, field), y: integer(tag.y, field), z: integer(tag.z, field) }
  if (!(Array.isArray(tag) || tag instanceof Int32Array) || tag.length !== 3)
    throw new Error(`蓝图 ${field} 坐标无效`)
  return { x: integer(tag[0], field), y: integer(tag[1], field), z: integer(tag[2], field) }
}

function dimensions(root: Nbt, unsigned: boolean): Point {
  function axis(field: string) {
    const tag = root[field]
    const n = integer(tag, field)
    if (unsigned && tag instanceof Int16) return n & 0xffff
    if (n > 65535) throw new Error(`蓝图 ${field} 尺寸越界`)
    return n
  }
  return { x: axis('Width'), y: axis('Height'), z: axis('Length') }
}

function legacy(root: Nbt, out: Builder) {
  const min = {
    x: integer(root.WEOffsetX ?? 0, 'WEOffsetX'),
    y: integer(root.WEOffsetY ?? 0, 'WEOffsetY'),
    z: integer(root.WEOffsetZ ?? 0, 'WEOffsetZ'),
  }
  const box = out.region(min, dimensions(root, false))
  const blocks = bytes(root.Blocks, 'Blocks', box.volume)
  const data = root.Data === undefined ? undefined : bytes(root.Data, 'Data', box.volume)
  const add =
    root.AddBlocks === undefined ? undefined : bytes(root.AddBlocks, 'AddBlocks', Math.ceil(box.volume / 2))
  // MCEdit 2 stores even cells in the high nibble; WorldEdit uses the low one.
  const evenShift = root.WEOriginX !== undefined || root.WEOffsetX !== undefined ? 0 : 4
  const cache: string[] = []
  out.fill(box, (i) => {
    let id = blocks[i] & 255
    if (add) {
      const shift = i & 1 ? 4 - evenShift : evenShift
      id |= ((add[i >> 1] >> shift) & 15) << 8
    }
    const meta = data ? data[i] & 15 : 0
    return (cache[(id << 4) | meta] ??= legacyState(id, meta))
  })
  return 'MCEdit / WorldEdit · 1.12.2 及以前'
}

function spongeState(raw: string) {
  const start = raw.indexOf('[')
  if (start < 0) return blockState(raw)
  if (!raw.endsWith(']')) throw new Error('Sponge 方块属性缺少右括号')
  const Properties: Nbt = Object.create(null)
  const body = raw.slice(start + 1, -1)
  if (body)
    for (const pair of body.split(',')) {
      const split = pair.indexOf('=')
      const key = pair.slice(0, split)
      if (split < 1 || Object.hasOwn(Properties, key)) throw new Error('Sponge 方块属性无效或重复')
      Properties[key] = pair.slice(split + 1)
    }
  return blockState({ Name: raw.slice(0, start), Properties })
}

function sponge(root: Nbt, out: Builder) {
  const version = integer(root.Version, 'Sponge Version')
  if (version < 1 || version > 3) throw new Error(`不支持 Sponge v${version}`)
  const min = root.Offset === undefined ? origin : vector(root.Offset, 'Offset')
  const box = out.region(min, dimensions(root, true))
  const blocks = version === 3 ? object(root.Blocks, 'Blocks') : root
  const entries = object(blocks.Palette, 'Sponge Palette')
  // Indices may be sparse. Never allocate by PaletteMax or the highest index.
  const palette = new Map<number, string>()
  for (const state in entries) {
    const id = integer(entries[state], 'Sponge Palette')
    if (id < 0 || id > 0x7fffffff || palette.has(id)) throw new Error('Sponge 调色板索引无效或重复')
    palette.set(id, spongeState(state))
  }
  const field = version === 3 ? 'Data' : 'BlockData'
  const data = bytes(blocks[field], field)
  let cursor = 0
  out.fill(box, () => {
    let id = 0
    for (let shift = 0; ; shift += 7) {
      if (cursor === data.length) throw new Error('Sponge 方块 VarInt 数据截断')
      const byte = data[cursor++] & 255
      if (shift === 28 && byte > 7) throw new Error('Sponge 方块 VarInt 超出非负整数范围')
      id |= (byte & 127) << shift
      if (byte < 128) return palette.get(id)
    }
  })
  if (cursor !== data.length) throw new Error('Sponge 方块数据多于声明的体积')
  return `Sponge v${version}`
}

function states(list: Tag | undefined) {
  if (!Array.isArray(list) || !list.length) throw new Error('蓝图缺少有效的方块调色板')
  return list.map(blockState)
}

const lowLane = new Uint8Array(Uint32Array.of(1).buffer)[0] ? 0 : 1

function litematica(root: Nbt, out: Builder) {
  const version = integer(root.Version, 'Litematica Version')
  const regions = object(root.Regions, 'Regions')
  for (const name in regions) {
    const region = object(regions[name], 'Region')
    const min = vector(region.Position, 'Position')
    const size = vector(region.Size, 'Size')
    // Size counts both corners. The packed stream always starts at the minimum.
    for (const axis of ['x', 'y', 'z'] as const) {
      if (size[axis] < 0) {
        min[axis] += size[axis] + 1
        size[axis] = -size[axis]
      }
    }
    const box = out.region(min, size)
    const palette = states(region.BlockStatePalette)
    const bits = Math.max(2, Math.ceil(Math.log2(palette.length)))
    const data = region.BlockStates
    if (!(data instanceof BigInt64Array) || data.length !== Math.ceil((box.volume * bits) / 64)) {
      throw new Error(`Litematica 区域 ${name} 的 BlockStates 无效或长度错误`)
    }
    // Unlike modern Anvil, indices straddle long boundaries without padding.
    const words = new Uint32Array(data.buffer, data.byteOffset, data.length * 2)
    const mask = (1 << bits) - 1
    out.fill(box, (i) => {
      const bit = i * bits,
        lane = bit >>> 5,
        shift = bit & 31
      let id = words[lane ^ lowLane] >>> shift
      if (shift + bits > 32) id |= words[(lane + 1) ^ lowLane] << (32 - shift)
      return palette[id & mask]
    })
  }
  return `Litematica v${version}`
}

function vanilla(root: Nbt, out: Builder) {
  const size = vector(root.size, 'size')
  out.region(origin, size)
  const palette = states(Array.isArray(root.palettes) ? root.palettes[0] : root.palette)
  if (!Array.isArray(root.blocks)) throw new Error('原版结构缺少 blocks 列表')
  for (const entry of root.blocks) {
    const block = object(entry, 'block')
    const { x, y, z } = vector(block.pos, 'pos')
    if (x < 0 || x >= size.x || y < 0 || y >= size.y || z < 0 || z >= size.z)
      throw new Error('原版结构方块坐标越界')
    out.set(x, y, z, palette[integer(block.state, 'state')])
  }
  return root.DataVersion === undefined
    ? '原版结构'
    : `原版结构 · DataVersion ${integer(root.DataVersion, 'DataVersion')}`
}

export async function blueprint(file: InputFile): Promise<Scene> {
  if (file.size > maxBytes) throw new Error(`蓝图文件超过 ${maxBytes / 1024 / 1024} MiB 安全上限`)
  const nbt = await readNbt(await file.slice(0, file.size))
  const root = nbt.Schematic === undefined ? nbt : object(nbt.Schematic, 'Schematic')
  const out = new Builder()
  let format: string
  if (root.Regions !== undefined) format = litematica(root, out)
  else if (root.size !== undefined && root.blocks !== undefined) format = vanilla(root, out)
  else if (root.Blocks instanceof Int8Array || root.Blocks instanceof Uint8Array) format = legacy(root, out)
  else if (root.BlockData !== undefined || root.Blocks !== undefined) format = sponge(root, out)
  else throw new Error('无法识别蓝图格式：需要 MCEdit、Sponge、Litematica 或原版结构')
  return out.scene(file.path.split(/[/\\]/).pop()!, format)
}
