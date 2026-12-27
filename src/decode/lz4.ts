// Java uses the lz4-java LZ4Block stream, not the standard LZ4 frame format.
const p1 = 0x9e3779b1,
  p2 = 0x85ebca77,
  p3 = 0xc2b2ae3d,
  p4 = 0x27d4eb2f,
  p5 = 0x165667b1
const rotate = (v: number, n: number) => (v << n) | (v >>> (32 - n))
const round = (v: number, lane: number) => Math.imul(rotate(v + Math.imul(lane, p2), 13), p1)

// StreamingXXHash32.asChecksum() uses the low 28 bits with the LZ4Block seed.
function checksum(block: Uint8Array) {
  const view = new DataView(block.buffer, block.byteOffset, block.length)
  const seed = 0x9747b28c
  let i = 0,
    hash = seed + p5
  if (block.length >= 16) {
    let a = seed + p1 + p2,
      b = seed + p2,
      c = seed,
      d = seed - p1
    for (; i + 16 <= block.length; i += 16) {
      a = round(a, view.getUint32(i, true))
      b = round(b, view.getUint32(i + 4, true))
      c = round(c, view.getUint32(i + 8, true))
      d = round(d, view.getUint32(i + 12, true))
    }
    hash = rotate(a, 1) + rotate(b, 7) + rotate(c, 12) + rotate(d, 18)
  }
  hash += block.length
  for (; i + 4 <= block.length; i += 4) {
    hash = Math.imul(rotate(hash + Math.imul(view.getUint32(i, true), p3), 17), p4)
  }
  for (; i < block.length; i++) hash = Math.imul(rotate(hash + Math.imul(block[i], p5), 11), p1)
  hash = Math.imul(hash ^ (hash >>> 15), p2)
  hash = Math.imul(hash ^ (hash >>> 13), p3)
  return (hash ^ (hash >>> 16)) & 0x0fffffff
}

function expand(input: Uint8Array, output: Uint8Array) {
  let src = 0,
    dst = 0
  function length(n: number) {
    if (n === 15) {
      let extra: number
      do {
        if (src >= input.length) throw new Error('LZ4 长度字段截断')
        extra = input[src++]
        n += extra
      } while (extra === 255)
    }
    return n
  }
  while (src < input.length) {
    const token = input[src++]
    const literals = length(token >>> 4)
    if (src + literals > input.length || dst + literals > output.length) throw new Error('LZ4 字面量越界')
    output.set(input.subarray(src, src + literals), dst)
    src += literals
    dst += literals
    if (src === input.length) break
    if (src + 2 > input.length) throw new Error('LZ4 偏移字段截断')
    const offset = input[src] | (input[src + 1] << 8)
    src += 2
    const end = dst + length(token & 15) + 4
    if (!offset || offset > dst || end > output.length) throw new Error('LZ4 匹配范围越界')
    // Back-references can overlap the bytes being written.
    for (; dst < end; dst++) output[dst] = output[dst - offset]
  }
  if (dst !== output.length) throw new Error('LZ4 解压长度不符')
}

export function decodeLz4(bytes: Uint8Array, limit: number) {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.length)
  let total = 0,
    end = 0
  // Validate the entire chain before allocating a single contiguous NBT buffer.
  for (;;) {
    if (
      end + 21 > bytes.length ||
      view.getUint32(end) !== 0x4c5a3442 ||
      view.getUint32(end + 4) !== 0x6c6f636b
    ) {
      throw new Error('LZ4Block 标头错误或截断')
    }
    const token = bytes[end + 8],
      method = token & 0xf0
    const packed = view.getUint32(end + 9, true),
      size = view.getUint32(end + 13, true)
    if (
      (method !== 0x10 && method !== 0x20) ||
      (method === 0x10 && packed !== size) ||
      size > 1 << (10 + (token & 15)) ||
      end + 21 + packed > bytes.length
    )
      throw new Error('LZ4Block 数据块无效')
    if (!packed || !size) {
      if (packed || size || view.getUint32(end + 17) || end + 21 !== bytes.length)
        throw new Error('LZ4Block 结束标记错误')
      break
    }
    total += size
    if (total > limit) throw new Error('LZ4Block 解压大小超过安全上限')
    end += 21 + packed
  }
  const output = new Uint8Array(total)
  let dst = 0
  for (let i = 0; i < end;) {
    const packed = view.getUint32(i + 9, true),
      size = view.getUint32(i + 13, true)
    const block = output.subarray(dst, dst + size),
      input = bytes.subarray(i + 21, i + 21 + packed)
    if ((bytes[i + 8] & 0xf0) === 0x10) block.set(input)
    else expand(input, block)
    if (checksum(block) !== view.getUint32(i + 17, true)) throw new Error('LZ4Block 校验失败')
    i += 21 + packed
    dst += size
  }
  return output
}
