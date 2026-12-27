import { expect, it } from 'vitest'
import { Builder } from '../blueprint/builder'
import { validate } from '../mcp/tools'
import { Landscape } from './landscape'
import { Frame } from './frame'
import { Tile } from './tile'
import { balanced, type Graphics } from './graphics'
import { resolution, resolveSamples, type Raster } from './sampling'
import { defaults, type View } from './view'

const camera: View = { ...defaults, width: 128, height: 96, x: 0, y: 0, z: 0, unit: 19.25 }
async function render(graphics: Partial<Graphics>, motion = false, pixel = false) {
  const b = new Builder()
  b.region({ x: -1, y: 0, z: -1 }, { x: 2, y: 2, z: 2 })
  b.set(-1, 1, -1, 'minecraft:gold_block')
  b.set(0, 0, 0, 'minecraft:water')
  const landscape = new Landscape(b.scene('反射池', '蓝图'))
  await landscape.prepare()
  const frames: Raster[] = []
  await landscape.render(
    { ...camera, pixel, graphics: { ...balanced, ...graphics } },
    motion,
    1,
    () => false,
    (frame) => frames.push(frame),
  )
  return frames
}

it('开启快速初次渲染先出低清预览；关闭时直出指定比例的静态图', async () => {
  const quick = await render({ scale: 1.5, motionScale: 0.5, quick: true })
  expect(quick.map((f) => [f.width, f.height])).toEqual([
    [96, 72],
    [192, 144],
  ])
  const direct = await render({ scale: 1.5, quick: false })
  expect(direct).toHaveLength(1)
  expect(direct[0].pixels.every((p, i) => p === quick[1].pixels[i])).toBe(true)
  const low = await render({ scale: 0.5, quick: false })
  expect([low[0].width, low[0].height]).toEqual([64, 48])
})

it('1、4、9 个样本在相同分辨率保留不同的轮廓覆盖率', async () => {
  const levels = []
  for (const samples of [1, 4, 9] as const) {
    const [image] = await render({ samples, quick: false })
    const alpha = new Set(image.pixels.map((p) => p >>> 24))
    expect(image.width).toBe(camera.width)
    expect(alpha.has(0) && alpha.has(255)).toBe(true)
    levels.push(alpha.size)
  }
  expect(levels[0]).toBe(2)
  expect(levels[1]).toBeGreaterThan(levels[0])
  expect(levels[2]).toBeGreaterThan(levels[1])
})

it('高分辨率分条精绘和单帧等价，包含最后一条才可见的远端区块', async () => {
  const builder = new Builder()
  builder.region({ x: 0, y: 0, z: 0 }, { x: 101, y: 101, z: 101 })
  for (let y = 0; y <= 96; y++) builder.set(0, y, 0, y % 2 ? 'minecraft:oak_planks' : 'minecraft:stone')
  builder.set(100, 100, 100, 'minecraft:glass')
  const scene = builder.scene('剖面', '蓝图')
  const view = {
    ...camera,
    width: 1024,
    height: 700,
    y: 48,
    unit: 6.31,
    graphics: { ...balanced, samples: 9 as const, quick: false },
  }
  const landscape = new Landscape(scene)
  await landscape.prepare()
  let actual!: Raster
  await landscape.render(
    view,
    false,
    1,
    () => false,
    (frame) => (actual = frame),
  )
  const tiles = new Map<string, Tile>()
  for (const ref of scene.chunks)
    tiles.set(`${ref.x},${ref.z}`, new Tile(ref, await scene.load(ref), Infinity))
  const reference = new Frame(view, false, 3)
  for (const tile of tiles.values()) reference.draw(tile, tiles)
  reference.finish()
  const pixels = new Uint32Array(view.width * view.height)
  resolveSamples(reference, 3, pixels, 0)
  expect(pixels.every((p, i) => p === actual.pixels[i])).toBe(true)
})

it('透明样本只影响覆盖率，不能在有色轮廓上引入黑边', () => {
  const source = { width: 3, height: 3, pixels: new Uint32Array(9) }
  source.pixels[5] = 0x90429bee
  const result = new Uint32Array(1)
  resolveSamples(source, 3, result, 0)
  expect(result[0]).toBe(0x10429bee)
})

it('实时反射在移动预览里也能映出水边金块，切换像素风格后不被多重采样模糊', async () => {
  for (const pixel of [true, false]) {
    const settings: Partial<Graphics> = { reflections: 'water', reflectivity: 1, motionScale: 1 }
    const [off] = await render(settings, true, pixel)
    const [on] = await render({ ...settings, liveReflections: true }, true, pixel)
    const i = 38 * 128 + 64
    expect(on.pixels[i] & 255).toBeGreaterThan(off.pixels[i] & 255)
  }
  const [normal] = await render({ quick: false }, false, true)
  const [high] = await render({ scale: 1.5, samples: 9, fxaa: true, quick: false }, false, true)
  expect(high.width).toBe(normal.width)
  expect(high.pixels.every((v, i) => v === normal.pixels[i])).toBe(true)
  expect(resolution({ ...camera, width: 8192, height: 4096 }, 2).limited).toBe(true)
})

it('MCP 可批量修改光效但拒绝越界的采样、画质和非四向相机', () => {
  const graphics = {
    samples: 9,
    shadows: 'soft',
    rays: 8,
    ao: 'ray',
    reflections: 'materials',
    scale: 1.25,
    exposure: -0.5,
  }
  const command = validate('adjust_view', { graphics, direction: 'NE' })
  expect(command.args).toEqual({ graphics, direction: 'NE' })
  for (const invalid of [
    { samples: 3 },
    { exposure: Infinity },
    { rays: 5 },
    { distance: 17 },
    { scale: 0 },
    { unknown: true },
    {},
  ]) {
    expect(() => validate('adjust_view', { graphics: invalid })).toThrow()
  }
  expect(() => validate('adjust_view', { direction: 30 })).toThrow()
})
