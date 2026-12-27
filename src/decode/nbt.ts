import { MUtf8Decoder } from 'mutf-8'
import { Float32, Int8, Int16, Int32, TAG, TAG_TYPE, type ListTag, type Tag } from 'nbtify'
import type { Nbt } from '../domain'
import { decodeLz4 } from './lz4'

export const maxBytes = 32 * 1024 * 1024

async function inflate(bytes: Uint8Array, format: 'gzip' | 'deflate') {
  // Even a single write to DecompressionStream can enqueue its entire expanded output.
  const buffer = bytes.buffer
  if (!(buffer instanceof ArrayBuffer)) throw new Error('不支持共享的 NBT 数据缓冲区')
  let offset = 0
  const input = new ReadableStream<Uint8Array<ArrayBuffer>>({
    pull(controller) {
      const length = Math.min(8192, bytes.length - offset)
      if (length === 0) return controller.close()
      controller.enqueue(new Uint8Array(buffer, bytes.byteOffset + offset, length))
      offset += length
    },
  })
  const reader = input.pipeThrough(new DecompressionStream(format)).getReader()
  const parts: Uint8Array[] = []
  let total = 0
  for (;;) {
    const { value, done } = await reader.read().catch((cause) => {
      throw new Error(`${format === 'gzip' ? 'GZip' : 'Zlib'} 解压失败，数据损坏或不完整`, { cause })
    })
    if (done) break
    total += value.length
    if (total > maxBytes) {
      await reader.cancel()
      throw new Error('NBT 解压大小超过 32 MiB 安全上限')
    }
    parts.push(value)
  }
  if (parts.length === 1) return parts[0]
  const output = new Uint8Array(total)
  let dst = 0
  for (const part of parts) {
    output.set(part, dst)
    dst += part.length
  }
  return output
}

/** Java save files use named, big-endian compounds, not network or Bedrock NBT. */
export async function readNbt(bytes: Uint8Array, compression?: number): Promise<Nbt> {
  if (bytes.length > maxBytes) throw new Error('NBT 输入大小超过 32 MiB 安全上限')
  if (compression === undefined) {
    if (bytes[0] === 0x1f && bytes[1] === 0x8b) compression = 1
    else if ((bytes[0] & 15) === 8 && ((bytes[0] << 8) + bytes[1]) % 31 === 0) compression = 2
    else if (bytes[0] === 0x4c && bytes[1] === 0x5a) compression = 4
    else compression = 3
  }
  switch (compression) {
    case 1:
      bytes = await inflate(bytes, 'gzip')
      break
    case 2:
      bytes = await inflate(bytes, 'deflate')
      break
    case 3:
      break
    case 4:
      bytes = decodeLz4(bytes, maxBytes)
      break
    default:
      throw new Error(`不支持区块压缩方式 ${compression}`)
  }
  return parse(bytes)
}

// Keep nbtify's exact tag types, but bound allocations *before* trusting array lengths.
function parse(bytes: Uint8Array): Nbt {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength)
  const decoder = new MUtf8Decoder('mutf-8', { fatal: true, ignoreBOM: true })
  let pos = 0,
    remaining = 500_000
  function take(length: number) {
    const start = pos
    if (length < 0 || pos + length > bytes.length) throw new Error(`NBT 长度错误或数据截断，偏移 ${pos}`)
    pos += length
    return start
  }
  function string() {
    const length = view.getUint16(take(2))
    const start = take(length)
    try {
      return decoder.decode(bytes.subarray(start, pos))
    } catch (cause) {
      throw new Error(`NBT 字符串编码错误，偏移 ${start}`, { cause })
    }
  }
  function compound(depth: number): Nbt {
    // NBT field names are arbitrary, including "__proto__" and "constructor".
    const result: Nbt = Object.create(null)
    for (;;) {
      const type = bytes[take(1)]
      if (type === TAG.END) return result
      const key = string()
      if (Object.hasOwn(result, key)) throw new Error(`NBT 字段重复，偏移 ${pos}`)
      result[key] = tag(type, depth + 1)
    }
  }
  function tag(type: TAG, depth: number): Tag {
    if (depth > 512 || --remaining < 0) throw new Error('NBT 嵌套深度或标签数超过安全上限')
    switch (type) {
      case TAG.BYTE:
        return new Int8(view.getInt8(take(1)))
      case TAG.SHORT:
        return new Int16(view.getInt16(take(2)))
      case TAG.INT:
        return new Int32(view.getInt32(take(4)))
      case TAG.LONG:
        return view.getBigInt64(take(8))
      case TAG.FLOAT:
        return new Float32(view.getFloat32(take(4)))
      case TAG.DOUBLE:
        return view.getFloat64(take(8))
      case TAG.STRING:
        return string()
      case TAG.COMPOUND:
        return compound(depth)
      case TAG.LIST: {
        const itemType = bytes[take(1)]
        const length = view.getInt32(take(4))
        if (length < 0 || length > remaining || itemType > TAG.LONG_ARRAY || (!itemType && length)) {
          throw new Error(`NBT 列表类型或长度无效，偏移 ${pos}`)
        }
        const list: ListTag<Tag> = []
        Object.defineProperty(list, TAG_TYPE, { value: itemType, writable: true, configurable: true })
        for (let i = 0; i < length; i++) list.push(tag(itemType, depth + 1))
        return list
      }
      case TAG.BYTE_ARRAY: {
        const length = view.getInt32(take(4))
        return new Int8Array(bytes.buffer, bytes.byteOffset + take(length), length)
      }
      case TAG.INT_ARRAY: {
        const length = view.getInt32(take(4)),
          start = take(length * 4)
        const array = new Int32Array(length)
        for (let i = 0; i < length; i++) array[i] = view.getInt32(start + i * 4)
        return array
      }
      case TAG.LONG_ARRAY: {
        const length = view.getInt32(take(4)),
          start = take(length * 8)
        const array = new BigInt64Array(length)
        for (let i = 0; i < length; i++) array[i] = view.getBigInt64(start + i * 8)
        return array
      }
      default:
        throw new Error(`未知 NBT 标签类型 ${type}，偏移 ${pos}`)
    }
  }
  if (bytes[take(1)] !== TAG.COMPOUND) throw new Error('NBT 根标签不是复合标签')
  string() // The root name isn't part of the compound.
  const root = compound(0)
  if (pos !== bytes.length) throw new Error(`NBT 末尾多出 ${bytes.length - pos} 字节`)
  return root
}
