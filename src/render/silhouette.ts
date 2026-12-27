import type { Tile } from './tile'
import { cos, sin } from './view'

// Isometric support points in block units. A whole column has the same
// horizontal span; its two occupied ends determine the vertical silhouette.
export class Silhouette {
  left = Infinity
  right = -Infinity
  top = Infinity
  bottom = -Infinity
  readonly a: number
  readonly b: number
  constructor(turn: number) {
    this.a = cos[turn] - sin[turn]
    this.b = cos[turn] + sin[turn]
  }

  include(x: number, z: number, low: number, high: number) {
    const px = this.b * x - this.a * z,
      py = (this.a * x + this.b * z) / 2
    this.left = Math.min(this.left, px - 1)
    this.right = Math.max(this.right, px + 1)
    this.top = Math.min(this.top, py - high - 1)
    this.bottom = Math.max(this.bottom, py - low + 1)
  }
}

export function lowest(tile: Tile, i: number) {
  for (const [sy, layer] of tile.layers) {
    const bits = layer.occupied[i]
    if (bits) return sy * 16 + 31 - Math.clz32(bits & -bits)
  }
  return Infinity
}
