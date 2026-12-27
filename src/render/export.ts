import type { Scene } from '../domain'
import { Frame } from './frame'
import { PngWriter } from './png'
import { Tile, type Tiles } from './tile'
import { cos, sin, shift, recommendedUnit, type View } from './view'

const unit = recommendedUnit
const tileWidth = 512
const padding = 32
const bleed = 1 // Keep the four neighbours used by the pixel-art outline pass.

interface Extent {
  tile: Tile
  left: number
  right: number
  top: number
  bottom: number
}

// Project the highest and lowest occupied cell of each column. Schematic
// selections often include large empty margins or separated Litematica regions.
function project(tile: Tile, turn: number, originY: number): Extent {
  const a = cos[turn] - sin[turn],
    b = cos[turn] + sin[turn]
  let left = Infinity,
    right = -Infinity,
    top = Infinity,
    bottom = -Infinity
  for (let i = 0; i < 256; i++) {
    const highest = tile.heights[i]
    if (highest < tile.low) continue
    const x = tile.x + (i & 15),
      z = tile.z + (i >> 4)
    const px = (b * x - a * z) * unit
    const py = ((a * x + b * z) / 2 + originY) * unit
    left = Math.min(left, px - unit)
    right = Math.max(right, px + unit)
    top = Math.min(top, py - (highest + 1) * unit)
    for (const [sy, layer] of tile.layers) {
      const bits = layer.occupied[i]
      if (!bits) continue
      const lowest = sy * 16 + 31 - Math.clz32(bits & -bits)
      bottom = Math.max(bottom, py - (lowest - 1) * unit)
      break
    }
  }
  return { tile, left, right, top, bottom }
}

// Copy only the interior. The smooth style renders at 2×; average in
// premultiplied alpha so translucent outer pixels don't develop black fringes.
function composite(frame: Frame, rows: Uint8Array, stride: number, offset: number, scale: number) {
  const { width, height, pixels } = frame
  const bytes = new Uint8Array(pixels.buffer)
  for (let y = bleed * scale; y < height - bleed * scale; y += scale, offset += stride) {
    const start = y * width + bleed * scale
    if (scale === 1) {
      rows.set(bytes.subarray(start * 4, (start + width - 2 * bleed) * 4), offset)
      continue
    }
    for (let p = start, out = offset; p < start + width - 4; p += 2, out += 4) {
      const a = pixels[p],
        b = pixels[p + 1],
        c = pixels[p + width],
        d = pixels[p + width + 1]
      if (!(a | b | c | d)) continue
      // The smooth rasterizer has only opaque or empty samples.
      const count = (a >>> 31) + (b >>> 31) + (c >>> 31) + (d >>> 31)
      rows[out] = ((a & 255) + (b & 255) + (c & 255) + (d & 255)) / count
      rows[out + 1] = (((a >> 8) & 255) + ((b >> 8) & 255) + ((c >> 8) & 255) + ((d >> 8) & 255)) / count
      rows[out + 2] = (((a >> 16) & 255) + ((b >> 16) & 255) + ((c >> 16) & 255) + ((d >> 16) & 255)) / count
      rows[out + 3] = Math.round((255 * count) / 4)
    }
  }
}

export async function blueprintPng(
  scene: Scene,
  view: View,
  signal: AbortSignal,
  progress: (percent: number) => void,
) {
  if (!scene.bounds) throw new Error('全貌导出仅适用于蓝图')
  const tiles: Tiles = new Map()
  const extents: Extent[] = []
  let left = Infinity,
    right = -Infinity,
    top = Infinity,
    bottom = -Infinity
  let lastYield = performance.now(),
    reported = -1
  function update(percent: number) {
    if (reported !== percent) {
      reported = percent
      progress(percent)
    }
    signal.throwIfAborted()
  }
  async function yieldToViewer() {
    await new Promise((resolve) => setTimeout(resolve, 0))
    lastYield = performance.now()
    signal.throwIfAborted()
  }
  update(0)
  // Section arrays are shared with the read-only blueprint. Heights are local:
  // a concurrent viewport cut must never slice the export or vice versa.
  const originY = scene.bounds.min.y
  for (const ref of scene.chunks) {
    const tile = new Tile(ref, await scene.load(ref), Infinity)
    const bounds = project(tile, view.turn, originY)
    tiles.set(`${ref.x},${ref.z}`, tile)
    extents.push(bounds)
    left = Math.min(left, bounds.left)
    right = Math.max(right, bounds.right)
    top = Math.min(top, bounds.top)
    bottom = Math.max(bottom, bounds.bottom)
    update(Math.floor((5 * extents.length) / scene.chunks.length))
    if (performance.now() - lastYield > 16) await yieldToViewer()
  }
  if (!Number.isFinite(left)) throw new Error('蓝图中没有可见方块')
  const margin = padding + (view.pixel && view.edge > 0 ? bleed : 0)
  left -= margin
  top -= margin
  const width = right + margin - left,
    height = bottom + margin - top
  if (width * height > 1_000_000_000)
    throw new Error(`全貌尺寸 ${width} × ${height} 超过 10 亿像素，请缩小蓝图范围`)
  const png = new PngWriter(width, height)
  const stride = width * 4 + 1 // leading zero selects PNG filter None for each row
  const bandHeight = Math.max(1, Math.min(256, Math.floor((8 * 1024 * 1024) / stride)))
  const rows = new Uint8Array(stride * Math.min(height, bandHeight))
  const scale = view.pixel ? 1 : 2
  for (let y = 0; y < height; y += bandHeight) {
    const h = Math.min(bandHeight, height - y)
    const band = extents.filter((e) => e.bottom >= top + y && e.top <= top + y + h)
    if (y) rows.fill(0, 0, h * stride)
    for (let x = 0; x < width; x += tileWidth) {
      const w = Math.min(tileWidth, width - x)
      const region: View = {
        ...view,
        x: 0,
        y: originY,
        z: 0,
        unit,
        cut: Infinity,
        width: w + 2 * bleed,
        height: h + 2 * bleed,
      }
      shift(region, left + x + w / 2, top + y + h / 2)
      let frame: Frame | undefined
      for (const e of band) {
        if (e.right < left + x || e.left > left + x + w) continue
        frame ??= new Frame(region, false, scale)
        frame.draw(e.tile, tiles)
        if (performance.now() - lastYield > 16) await yieldToViewer()
      }
      if (frame) {
        frame.finish()
        composite(frame, rows, stride, 1 + 4 * x, scale)
      }
      update(5 + Math.floor((94 * (y + (h * 0.85 * (x + w)) / width)) / height))
      if (performance.now() - lastYield > 16) await yieldToViewer()
    }
    for (let start = 0; start < h * stride; start += 262144) {
      const end = Math.min(start + 262144, h * stride)
      png.write(rows.subarray(start, end))
      update(5 + Math.floor((94 * (y + h * 0.85 + (0.15 * end) / stride)) / height))
      if (performance.now() - lastYield > 16) await yieldToViewer()
    }
  }
  const blob = png.finish()
  update(100)
  return blob
}
