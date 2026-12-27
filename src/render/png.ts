import { Zlib } from 'fflate'

const crcTable = Uint32Array.from({ length: 256 }, (_, n) => {
  for (let i = 0; i < 8; i++) n = (n >>> 1) ^ (n & 1 ? 0xedb88320 : 0)
  return n
})

function chunk(type: string, data: Uint8Array) {
  const bytes = new Uint8Array(data.length + 12)
  const view = new DataView(bytes.buffer)
  view.setUint32(0, data.length)
  for (let i = 0; i < 4; i++) bytes[4 + i] = type.charCodeAt(i)
  bytes.set(data, 8)
  let crc = -1
  for (let i = 4; i < bytes.length - 4; i++) crc = (crc >>> 8) ^ crcTable[(crc ^ bytes[i]) & 255]
  view.setUint32(bytes.length - 4, ~crc)
  return bytes
}

// PNG accepts many IDAT chunks, but all scanlines must share one zlib stream.
// Keep compressed output only; neither the browser's canvas limit nor its GPU
// texture size should determine the dimensions of an exported blueprint.
export class PngWriter {
  private parts: BlobPart[] = [Uint8Array.of(137, 80, 78, 71, 13, 10, 26, 10)]
  private stream = new Zlib({ level: 3 }, (bytes) => {
    if (bytes.length) this.parts.push(chunk('IDAT', bytes))
  })

  constructor(width: number, height: number) {
    const header = new Uint8Array(13)
    const view = new DataView(header.buffer)
    view.setUint32(0, width)
    view.setUint32(4, height)
    header[8] = 8
    header[9] = 6 // 8-bit RGBA
    this.parts.push(chunk('IHDR', header))
  }

  write(rows: Uint8Array) {
    this.stream.push(rows)
  }

  finish() {
    this.stream.push(new Uint8Array(), true)
    this.parts.push(chunk('IEND', new Uint8Array()))
    return new Blob(this.parts, { type: 'image/png' })
  }
}
