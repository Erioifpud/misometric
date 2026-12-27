import type { View } from './view'

export interface Raster {
  width: number
  height: number
  pixels: Uint32Array<ArrayBuffer>
}

// Keep the CSS camera unchanged when changing output resolution. Pixel art at
// block scale is a 1:1 grid; a distant overview benefits from supersampling.
export function resolution(view: View, ratio: number, moving = false) {
  const { width, height, graphics: g } = view
  const crisp = view.pixel && view.unit >= 4
  const scale = crisp ? 1 : ratio * g.scale
  const requested = moving ? scale * g.motionScale : scale
  const limit = moving ? 2_100_000 : 8_400_000
  const factor = Math.min(requested, Math.sqrt(limit / (width * height)))
  return {
    width: Math.ceil(width * factor),
    height: Math.ceil(height * factor),
    factor,
    grid: moving || crisp ? 1 : Math.sqrt(g.samples),
    limited: factor < requested,
  }
}

// Resolve in premultiplied alpha. Adjacent transparent texels must not leak
// black into edges, especially around panes and the silhouette of an export.
export function resolveSamples(source: Raster, grid: number, output: Uint32Array, start: number) {
  const { width, height, pixels } = source
  const count = grid * grid
  for (let y = 0; y < height; y += grid) {
    for (let x = 0; x < width; x += grid) {
      let r = 0,
        g = 0,
        b = 0,
        alpha = 0
      for (let dy = 0; dy < grid; dy++) {
        const row = (y + dy) * width + x
        for (let i = row; i < row + grid; i++) {
          const color = pixels[i],
            a = color >>> 24
          alpha += a
          r += (color & 255) * a
          g += ((color >> 8) & 255) * a
          b += ((color >> 16) & 255) * a
        }
      }
      output[start++] = alpha
        ? Math.round(r / alpha) |
          (Math.round(g / alpha) << 8) |
          (Math.round(b / alpha) << 16) |
          (Math.round(alpha / count) << 24)
        : 0
    }
  }
}
