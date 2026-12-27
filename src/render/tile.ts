import type { ChunkRef, Section } from '../domain'
import { material, type Material } from './material'

export type Tiles = Map<string, Tile>
interface Layer {
  palette: (Material | undefined)[]
  indices?: Uint16Array
  occupied: Uint16Array
  solid: Uint16Array
}

// Each bit represents a Y level, so three masks reject buried blocks for a
// whole column of a section, without losing caves, bridges or stacked circuits.
const filled = new Uint16Array(256).fill(0xffff)
const empty = new Uint16Array(256)
export class Tile {
  readonly layers = new Map<number, Layer>()
  readonly heights = new Int32Array(256)
  translucent?: Uint8Array
  readonly x: number
  readonly z: number
  low = Infinity
  high = -Infinity
  bytes = this.heights.byteLength + 256
  private cut = NaN

  constructor(ref: ChunkRef, sections: Section[], cut: number) {
    this.x = ref.x * 16
    this.z = ref.z * 16
    for (const { y, palette, indices } of sections) {
      const entries = palette.map(material)
      if (!entries.some(Boolean)) continue
      let occupied = filled,
        solid = entries[0]?.boxes ? empty : filled
      if (!indices && entries[0]?.opacity) (this.translucent ??= new Uint8Array(256)).fill(1)
      if (indices) {
        occupied = new Uint16Array(256)
        solid = new Uint16Array(256)
        for (let j = 0; j < 4096; j++) {
          const m = entries[indices[j]]
          if (!m) continue
          const bit = 1 << (j >> 8)
          occupied[j & 255] |= bit
          if (!m.boxes) solid[j & 255] |= bit
          else if (m.opacity) (this.translucent ??= new Uint8Array(256))[j & 255] = 1
        }
        this.bytes += indices.byteLength + occupied.byteLength + solid.byteLength
      }
      this.layers.set(y, { palette: entries, indices, occupied, solid })
      this.low = Math.min(this.low, y * 16)
      this.high = Math.max(this.high, y * 16 + 15)
      this.bytes += entries.length * 8 + 128
    }
    this.slice(cut)
  }

  slice(cut: number) {
    if (cut === this.cut) return
    this.cut = cut
    this.heights.fill(-2147483648)
    for (const [sy, layer] of this.layers) {
      const base = sy * 16,
        limit = Math.min(15, cut - base)
      if (limit < 0) break
      const mask = (2 << limit) - 1
      for (let i = 0; i < 256; i++) {
        const bits = layer.occupied[i] & mask
        if (bits) this.heights[i] = base + 31 - Math.clz32(bits)
      }
    }
  }
}
