import { readNbt } from '../decode/nbt'
import type { ChunkRef, InputFile, Nbt } from '../domain'
import { compound, integer } from './tags'

const sector = 4096
export const slotOf = (x: number, z: number) => (x & 31) + (z & 31) * 32

export async function fileNbt(file: InputFile, compression?: number) {
  if (file.size > 32 * 1024 * 1024) throw new Error('单个 NBT 文件超过 32 MiB')
  return readNbt(await file.slice(0, file.size), compression)
}

export function chunkPosition(root: Nbt): ChunkRef | undefined {
  const level = root.Level ?? root
  if (
    !compound(level) ||
    level.xPos === undefined ||
    level.zPos === undefined ||
    (level.Blocks === undefined && level.sections === undefined && level.Sections === undefined)
  )
    return
  return { x: integer(level.xPos, 'xPos'), z: integer(level.zPos, 'zPos') }
}

export async function regionNbt(file: InputFile, loc: number, external?: InputFile) {
  const offset = (loc >>> 8) * sector
  const bytes = await file.slice(offset, offset + (loc & 255) * sector)
  if (bytes.length < 5) throw new Error('区块头被截断')
  const length = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength).getUint32(0)
  if (length < 1 || length + 4 > bytes.length) throw new Error('区块数据长度超出分配的扇区')
  const compression = bytes[4] & 127
  if (compression < 1 || compression > 4) throw new Error(`不支持的区块压缩类型：${compression}`)
  if (bytes[4] & 128) {
    if (length !== 1) throw new Error('外置区块同时包含内联数据')
    if (!external) throw new Error('缺少对应的外置 .mcc 文件，请打开所在的完整目录')
    return fileNbt(external, compression)
  }
  if (length === 1) throw new Error('区块内容为空')
  return readNbt(bytes.subarray(5, 4 + length), compression)
}

export async function indexRegion(file: InputFile) {
  if (file.size < 2 * sector) throw new Error('区域头不足 8192 字节')
  // The second sector only holds timestamps, which the viewer doesn't need.
  const bytes = await file.slice(0, sector)
  if (bytes.length !== sector) throw new Error('区域索引被截断')
  const header = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength)
  const locations = new Uint32Array(1024)
  const slots: number[] = []
  let invalid = false
  for (let i = 0; i < 1024; i++) {
    const loc = header.getUint32(i * 4)
    if (!loc) continue
    const offset = loc >>> 8,
      count = loc & 255
    if (offset < 2 || !count || (offset + count) * sector > file.size) {
      invalid = true
      continue
    }
    locations[i] = loc
    slots.push(i)
  }
  // Reject both sides of an overlap, including intervals nested in a longer one.
  slots.sort((a, b) => locations[a] - locations[b])
  let owner = 0,
    end = 0
  for (const slot of slots) {
    const loc = locations[slot]
    const offset = loc >>> 8,
      next = offset + (loc & 255)
    if (offset < end) {
      locations[slot] = locations[owner] = 0
      invalid = true
    }
    if (next > end) {
      end = next
      owner = slot
    }
  }
  if (invalid && !locations.some(Boolean)) throw new Error('区块扇区重叠、越界或长度无效')
  return locations
}

// Only renamed files need a payload read to establish their origin.
export async function inferOrigin(file: InputFile, locations: Uint32Array): Promise<ChunkRef> {
  for (let slot = 0; slot < locations.length; slot++) {
    if (!locations[slot]) continue
    try {
      const position = chunkPosition(await regionNbt(file, locations[slot]))
      if (position && slotOf(position.x, position.z) === slot) {
        return { x: Math.floor(position.x / 32), z: Math.floor(position.z / 32) }
      }
    } catch {
      // A damaged or external chunk cannot identify an unnamed region.
    }
  }
  throw new Error('无法推断区域坐标，请使用 r.<X>.<Z>.mca 或 r.<X>.<Z>.mcr 文件名')
}
