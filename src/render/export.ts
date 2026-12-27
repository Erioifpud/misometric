import type { Scene } from '../domain'
import { Frame } from './frame'
import { PngWriter } from './png'
import { Tile, type Tiles } from './tile'
import { shift, recommendedUnit, type View } from './view'
import { lowest, Silhouette } from './silhouette'
import { resolveSamples } from './sampling'
import { postProcess, postRadius } from './post'

const unit = recommendedUnit
const tileWidth = 512
const padding = 32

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
  const bounds = new Silhouette(turn)
  for (let i = 0; i < 256; i++) {
    const highest = tile.heights[i]
    if (highest < tile.low) continue
    bounds.include(tile.x + (i & 15), tile.z + (i >> 4), lowest(tile, i), highest)
  }
  return {
    tile,
    left: bounds.left * unit,
    right: bounds.right * unit,
    top: (bounds.top + originY) * unit,
    bottom: (bounds.bottom + originY) * unit,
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
  const g = view.graphics
  // Padding belongs to the finished image. Bleed is discarded after filtering.
  const margin = padding + (view.pixel && view.edge > 0 ? 1 : 0)
  const bleed = !view.pixel && (g.fxaa || g.glow || g.clarity) ? postRadius : 1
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
  const grid = view.pixel ? 1 : Math.sqrt(g.samples)
  for (let y = 0; y < height; y += bandHeight) {
    const h = Math.min(bandHeight, height - y)
    const band = extents.filter((e) => e.bottom >= top + y - bleed && e.top <= top + y + h + bleed)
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
        if (e.right < left + x - bleed || e.left > left + x + w + bleed) continue
        frame ??= new Frame(region, false, grid)
        frame.draw(e.tile, tiles)
        if (performance.now() - lastYield > 16) await yieldToViewer()
      }
      if (frame) {
        frame.finish()
        const pixels = grid === 1 ? frame.pixels : new Uint32Array(region.width * region.height)
        if (grid !== 1) resolveSamples(frame, grid, pixels, 0)
        postProcess(pixels, region.width, region.height, g, view.pixel)
        const bytes = new Uint8Array(pixels.buffer)
        for (let j = 0; j < h; j++) {
          const start = ((j + bleed) * region.width + bleed) * 4
          rows.set(bytes.subarray(start, start + w * 4), j * stride + 1 + 4 * x)
        }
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
