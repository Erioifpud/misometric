import type { ChunkRef, Scene } from '../domain'
import { Frame } from './frame'
import { type Raster, resolution, resolveSamples } from './sampling'
import { postProcess } from './post'
import { Composition } from './compose'
import { Tile, type Tiles } from './tile'
import { cos, distance, sin, type Info, type View } from './view'

const memoryLimit = 120 * 1024 ** 2
function pause() {
  const { promise, resolve } = Promise.withResolvers<void>()
  setTimeout(resolve, 0)
  return promise
}

export class Landscape {
  private tiles: Tiles = new Map()
  private bytes = 0
  private failed = new Set<ChunkRef>()
  warning = ''
  info!: Info
  constructor(readonly scene: Scene) {}

  private async read(ref: ChunkRef, cut: number) {
    if (this.failed.has(ref)) return
    const key = `${ref.x},${ref.z}`
    let tile = this.tiles.get(key)
    if (tile) {
      tile.slice(cut)
      this.tiles.delete(key)
    } else {
      try {
        const sections = await this.scene.load(ref)
        tile = new Tile(ref, sections, cut)
      } catch (error) {
        this.failed.add(ref)
        this.warning = error instanceof Error ? error.message : String(error)
        return
      }
      this.bytes += tile.bytes
    }
    this.tiles.set(key, tile)
    while (this.bytes > memoryLimit || this.tiles.size > 40000) {
      const [key, old] = this.tiles.entries().next().value!
      this.tiles.delete(key)
      this.bytes -= old.bytes
    }
    return tile
  }

  async prepare(): Promise<Info> {
    const { scene } = this
    const { bounds, chunks, spawn } = scene
    let minX = Infinity,
      maxX = -Infinity,
      minZ = Infinity,
      maxZ = -Infinity
    for (const { x, z } of chunks) {
      minX = Math.min(minX, x * 16)
      maxX = Math.max(maxX, x * 16 + 15)
      minZ = Math.min(minZ, z * 16)
      maxZ = Math.max(maxZ, z * 16 + 15)
    }
    if (!chunks.length) throw new Error('场景没有可用的区块')
    const midX = (minX + maxX) / 2,
      midZ = (minZ + maxZ) / 2
    let x = midX,
      z = midZ,
      y = 64,
      span = maxX - minX + maxZ - minZ + 2
    let bottom = -64,
      top = 319
    if (bounds) {
      const { min, max } = bounds
      x = (min.x + max.x) / 2
      y = (min.y + max.y) / 2
      z = (min.z + max.z) / 2
      span = max.x - min.x + max.z - min.z + 2
      bottom = min.y
      top = max.y
    } else {
      const focus = spawn ?? { x, z }
      const refs = [...chunks].sort((a, b) => distance(a, focus.x, focus.z) - distance(b, focus.x, focus.z))
      let valid = false
      for (const ref of refs) {
        const tile = await this.read(ref, Infinity)
        if (!tile) continue
        const heights = tile.heights.filter((h) => h >= tile.low).sort()
        if (!heights.length) continue
        y = heights[heights.length >> 1]
        x = ref.x * 16 + 7.5
        z = ref.z * 16 + 7.5
        top = Math.max(tile.high, top)
        bottom = Math.min(tile.low, bottom)
        valid = true
        break
      }
      if (!valid) throw new Error(this.warning || '场景中没有可见方块')
    }
    this.info = {
      name: scene.name,
      format: scene.format,
      bounds,
      span,
      midX,
      midZ,
      count: chunks.length,
      center: { x, y, z },
      bottom,
      top,
    }
    return this.info
  }

  async compose(view: View, cancelled: () => boolean) {
    const cx = Math.floor(Math.round(view.x) / 16),
      cz = Math.floor(Math.round(view.z) / 16)
    // Start local. If the selected structure hits the search boundary, reuse
    // cached chunks and include a wider ring. Never load the entire dimension.
    let radius = this.scene.bounds ? 0 : 48
    let start = performance.now()
    for (;;) {
      const subject = new Composition(view, radius)
      const refs = radius
        ? this.scene.chunks.filter(
            (ref) => Math.max(Math.abs(ref.x - cx), Math.abs(ref.z - cz)) <= radius / 16,
          )
        : this.scene.chunks
      for (let i = 0; i < refs.length; i += 8) {
        const tiles = await Promise.all(refs.slice(i, i + 8).map((ref) => this.read(ref, view.cut)))
        if (cancelled()) return
        for (const tile of tiles) if (tile) subject.add(tile)
        if (performance.now() - start > 16) {
          await pause()
          if (cancelled()) return
          start = performance.now()
        }
      }
      if (!radius || !subject.selectRegion() || radius >= 96) return subject.result()
      radius *= 2
    }
  }

  async render(
    view: View,
    coarse: boolean,
    ratio: number,
    cancelled: () => boolean,
    emit: (frame: Raster, done: number, total: number, final: boolean) => void,
  ) {
    const { x, z, turn, width, height, unit, cut } = view
    const a = cos[turn] - sin[turn],
      b = cos[turn] + sin[turn]
    const { bottom, top } = this.info
    const refs: ChunkRef[] = []
    const index = new Map<string, ChunkRef>()
    const limit = height / (2 * unit) + 9
    for (const ref of this.scene.chunks) {
      const dx = ref.x * 16 + 7.5 - x,
        dz = ref.z * 16 + 7.5 - z
      const lateral = Math.abs(b * dx - a * dz) - width / (2 * unit) - 17
      const cy = (a * dx + b * dz) / 2 + view.y
      const vertical = Math.max(bottom - cy, cy - Math.min(cut, top)) - limit
      // Retain one full ring outside the frustum for rays and connections.
      if (lateral > 32 || vertical > 16) continue
      index.set(`${ref.x},${ref.z}`, ref)
      if (lateral <= 0 && vertical <= 0) refs.push(ref)
    }
    refs.sort((p, q) => distance(p, x, z) - distance(q, x, z))
    const target = resolution(view, ratio, coarse)
    const { width: outW, height: outH, grid, factor } = target
    const quick = !coarse && view.graphics.quick
    const previewSize = resolution(view, ratio, true)
    const pages = new Map<string, ChunkRef[]>()
    // The central page comes first. One chunk of overlap supplies occluders
    // and shadows without retaining an entire save while fitting to the window.
    for (const ref of refs) {
      const page = `${Math.round((ref.x - x / 16) / 12)},${Math.round((ref.z - z / 16) / 12)}`
      const list = pages.get(page)
      if (list) list.push(ref)
      else pages.set(page, [ref])
    }
    // Resolve one horizontal strip at a time. Even 9 samples on a 4K window
    // must not allocate a full 75 MP colour/depth pair. The camera centre is
    // shared across strips, so fractional zoom never introduces a seam.
    const strip = grid === 1 ? outH : Math.max(1, Math.floor(5_000_000 / (outW * grid * grid)))
    const output = grid === 1 ? undefined : new Uint32Array(outW * outH)
    let start = performance.now(),
      next = start + 100,
      first = true
    const batches = Array.from(pages.values(), (page) => {
      const required = new Set(page)
      for (const ref of page) {
        for (let dz = -1; dz <= 1; dz++)
          for (let dx = -1; dx <= 1; dx++) {
            const neighbor = index.get(`${ref.x + dx},${ref.z + dz}`)
            if (neighbor) required.add(neighbor)
          }
      }
      // The first pass learns the real projected bounds. Subsequent strips
      // skip pages wholly outside them, including pages evicted by the LRU.
      return { page, load: [...required], top: Infinity, bottom: -Infinity }
    })
    for (let row = 0; row < outH; row += strip) {
      const rows = Math.min(strip, outH - row)
      const frame = new Frame(view, coarse, factor * grid, outW * grid, rows * grid, (outH / 2 - row) * grid)
      let done = 0
      for (const batch of batches) {
        const { page, load } = batch
        if (row && (batch.bottom < row || batch.top >= row + rows)) {
          done += page.length
          continue
        }
        const visible: Tiles = new Map()
        for (let i = 0; i < load.length; i += 8) {
          if (cancelled()) return
          const tiles = await Promise.all(load.slice(i, i + 8).map((ref) => this.read(ref, cut)))
          if (cancelled()) return
          for (const tile of tiles)
            if (tile && tile.low <= cut) visible.set(`${tile.x / 16},${tile.z / 16}`, tile)
          const loaded = Math.min(i + 8, page.length)
          if (
            quick &&
            !row &&
            !done &&
            visible.size &&
            ((first && loaded === page.length) || (loaded < page.length && performance.now() >= next))
          ) {
            const preview = new Frame(view, true, previewSize.factor)
            for (const tile of visible.values()) preview.draw(tile, visible)
            preview.finish()
            emit(preview, loaded, refs.length, false)
            first = false
            next = performance.now() + 450
          }
          if (performance.now() - start > 28) {
            await pause()
            start = performance.now()
          }
        }
        for (const ref of page) {
          const tile = visible.get(`${ref.x},${ref.z}`)
          if (tile) {
            const cy =
              ((a * (tile.x + 7.5 - x) + b * (tile.z + 7.5 - z)) / 2 + view.y) * unit * factor + outH / 2
            const firstY = cy - (Math.min(cut, tile.high) + 9) * unit * factor
            const lastY = cy - (tile.low - 9) * unit * factor
            if (!row) {
              batch.top = Math.min(batch.top, firstY)
              batch.bottom = Math.max(batch.bottom, lastY)
            }
            if (firstY < row + rows && lastY >= row) frame.draw(tile, visible)
          }
          if (performance.now() - start > 32) {
            await pause()
            if (cancelled()) return
            start = performance.now()
          }
        }
        done += page.length
        if (quick && done < refs.length && performance.now() >= next) {
          if (output) resolveSamples(frame, grid, output, row * outW)
          emit(
            output ? { pixels: output, width: outW, height: outH } : frame,
            Math.floor((refs.length * row) / outH + (done * rows) / outH),
            refs.length,
            false,
          )
          next = performance.now() + 600
        }
      }
      if (cancelled()) return
      frame.finish()
      if (output) resolveSamples(frame, grid, output, row * outW)
      if (row + rows < outH) {
        await pause()
        if (cancelled()) return
        continue
      }
      const final = output ? { pixels: output, width: outW, height: outH } : frame
      if (!coarse) postProcess(final.pixels, outW, outH, view.graphics, view.pixel)
      emit(final, refs.length, refs.length, true)
    }
  }
}
