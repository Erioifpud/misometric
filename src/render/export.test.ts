import { crc32, inflateSync } from 'node:zlib'
import { expect, it } from 'vitest'
import { Builder } from '../blueprint/builder'
import { Frame } from './frame'
import { defaults } from './view'
import { Tile } from './tile'
import { blueprintPng } from './export'
import { balanced } from './graphics'
import { Landscape } from './landscape'
import type { Raster } from './sampling'

async function decode(blob: Blob) {
  const png = Buffer.from(await blob.arrayBuffer())
  expect(png.subarray(0, 8).toString('hex')).toBe('89504e470d0a1a0a')
  const width = png.readUInt32BE(16),
    height = png.readUInt32BE(20)
  const parts = []
  for (let i = 8; i < png.length;) {
    const end = i + 8 + png.readUInt32BE(i)
    expect(crc32(png.subarray(i + 4, end))).toBe(png.readUInt32BE(end))
    if (png.toString('ascii', i + 4, i + 8) === 'IDAT') parts.push(png.subarray(i + 8, end))
    i = end + 4
  }
  const data = inflateSync(Buffer.concat(parts))
  const stride = width * 4 + 1
  expect(data.length).toBe(height * stride)
  const pixels = Buffer.alloc(width * height * 4)
  for (let i = 0; i < height; i++) {
    if (data[i * stride] !== 0) throw new Error('unexpected PNG row filter')
    data.copy(pixels, i * width * 4, i * stride + 1, (i + 1) * stride)
  }
  return { width, height, pixels }
}

const view = { ...defaults, x: 410, y: -90, z: 506, cut: -90, width: 128, height: 64, unit: 2, pixel: true }

it('各方向的全貌拼接与单帧逐像素一致，不受视口、空白选区与剖切影响', async () => {
  const builder = new Builder()
  builder.region({ x: -50, y: -30, z: -40 }, { x: 100, y: 60, z: 80 })
  for (let x = -17; x <= 16; x++)
    for (let z = -8; z <= 10; z++) {
      builder.set(x, -3, z, 'minecraft:grass_block')
      builder.set(
        x,
        1,
        z,
        x === -17 || z === -8 || z === 10 || x === 16 ? 'minecraft:stone_bricks' : 'minecraft:redstone_wire',
      )
      if (x === 2 && z === 2) builder.set(x, 1, z, 'minecraft:redstone_wall_torch[facing=north]')
      if (x === 1) builder.set(x, 0, z, 'minecraft:glass')
    }
  const scene = builder.scene('跨区块', '蓝图')
  const tiles = new Map<string, Tile>()
  for (const ref of scene.chunks)
    tiles.set(`${ref.x},${ref.z}`, new Tile(ref, await scene.load(ref), Infinity))
  for (let turn = 0; turn < 4; turn++) {
    const progress: number[] = []
    const blob = await blueprintPng(scene, { ...view, turn }, new AbortController().signal, (p) =>
      progress.push(p),
    )
    expect(progress[0]).toBe(0)
    expect(progress.at(-1)).toBe(100)
    expect(progress.every((p, i) => !i || p > progress[i - 1])).toBe(true)
    const { width, height, pixels } = await decode(blob)
    expect([width, height]).toEqual([914, 570])
    const frame = new Frame(
      { ...defaults, pixel: true, x: -0.5, y: -1, z: 1, width, height, unit: 16, turn },
      false,
      1,
    )
    for (const tile of tiles.values()) frame.draw(tile, tiles)
    frame.finish()
    expect(pixels.equals(Buffer.from(frame.pixels.buffer))).toBe(true)
  }
})

it.each([false, true])('单方块宽 32 px，四边恰好各留 32 px 透明空间，像素模式 %s', async (pixel) => {
  const builder = new Builder()
  builder.region({ x: -32, y: 11, z: -93 }, { x: 1, y: 1, z: 1 })
  builder.set(-32, 11, -93, 'minecraft:diamond_block')
  const blob = await blueprintPng(
    builder.scene('方块', '蓝图'),
    { ...view, pixel },
    new AbortController().signal,
    () => {},
  )
  const { width, height, pixels } = await decode(blob)
  let minX = width,
    minY = height,
    maxX = -1,
    maxY = -1
  for (let i = 0; i < width * height; i++) {
    if (!pixels[4 * i + 3]) continue
    minX = Math.min(minX, i % width)
    maxX = Math.max(maxX, i % width)
    minY = Math.min(minY, Math.floor(i / width))
    maxY = Math.max(maxY, Math.floor(i / width))
  }
  expect([minX, minY, width - 1 - maxX, height - 1 - maxY]).toEqual([32, 32, 32, 32])
  expect(width).toBe(pixel ? 98 : 96)
})

it.each([true, false])('玻璃、黏液和蜂蜜的本色与透明度保留到 PNG；像素风格 %s', async (pixel) => {
  for (const name of ['glass', 'red_stained_glass', 'honey_block', 'slime_block']) {
    const builder = new Builder()
    builder.region({ x: 0, y: 0, z: 0 }, { x: 1, y: 1, z: 1 })
    builder.set(0, 0, 0, `minecraft:${name}`)
    const blob = await blueprintPng(
      builder.scene('透明', '结构'),
      { ...view, pixel },
      new AbortController().signal,
      () => {},
    )
    const { width, height, pixels } = await decode(blob)
    const i = ((height / 2 - 8) * width + width / 2) * 4
    const [r, g, b, a] = pixels.subarray(i, i + 4)
    expect(a).toBeGreaterThan(0)
    expect(a).toBeLessThan(255)
    if (name === 'glass') expect(b).toBeGreaterThan(r)
    if (name === 'slime_block') expect(g).toBeGreaterThan(r)
    if (name === 'honey_block') expect(r > g && g > b).toBe(true)
    if (name === 'red_stained_glass') expect(r).toBeGreaterThan(g * 2)
  }
})

it('跨区块两层玻璃按远近叠色，能看见后方红石灯，绘制顺序不影响结果', async () => {
  const project = async (lit: boolean, reverse: boolean) => {
    const builder = new Builder()
    builder.region({ x: -1, y: -1, z: -1 }, { x: 3, y: 3, z: 3 })
    builder.set(-1, -1, -1, `minecraft:redstone_lamp[lit=${lit}]`)
    builder.set(0, 0, 0, 'minecraft:blue_stained_glass')
    builder.set(1, 1, 1, 'minecraft:glass')
    const scene = builder.scene('透光', '结构')
    const tiles = new Map<string, Tile>()
    for (const ref of scene.chunks)
      tiles.set(`${ref.x},${ref.z}`, new Tile(ref, await scene.load(ref), Infinity))
    const frame = new Frame({ ...defaults, width: 96, height: 96, x: 0, y: 0, z: 0, unit: 32 }, false, 1)
    const order = Array.from(tiles.values())
    if (reverse) order.reverse()
    for (const tile of order) frame.draw(tile, tiles)
    frame.finish()
    return frame.pixels
  }
  const lit = await project(true, false),
    reversed = await project(true, true),
    dark = await project(false, false)
  expect(lit.every((p, i) => p === reversed[i])).toBe(true)
  const i = 32 * 96 + 48
  expect(lit[i] >>> 24).toBe(255)
  expect((lit[i] & 255) - (dark[i] & 255)).toBeGreaterThan(30)
})

it('全貌的九次采样、光追和后期在横纵拼缝与同尺寸视口一致', async () => {
  const builder = new Builder()
  builder.region({ x: 0, y: 0, z: 0 }, { x: 21, y: 4, z: 13 })
  for (let x = 0; x < 21; x++)
    for (let z = 0; z < 13; z++) {
      builder.set(x, 0, z, 'minecraft:water')
      if ((x + z) % 5 === 0) builder.set(x, 3, z, 'minecraft:glowstone')
      if ((x + z) % 5 === 2) builder.set(x, 1, z, 'minecraft:glass')
    }
  const scene = builder.scene('水道', '蓝图')
  const settings = {
    ...defaults,
    pixel: false,
    unit: 16,
    x: 10,
    y: 1.5,
    z: 6,
    width: 608,
    height: 400,
    graphics: {
      ...balanced,
      samples: 9 as const,
      quick: false,
      shadows: 'soft' as const,
      reflections: 'water' as const,
      fxaa: true,
      exposure: 0.1,
      glow: 0.6,
      clarity: 0.5,
    },
  }
  const { width, height, pixels } = await decode(
    await blueprintPng(scene, settings, new AbortController().signal, () => {}),
  )
  expect([width, height]).toEqual([settings.width, settings.height])
  const viewport = new Landscape(scene)
  await viewport.prepare()
  let final!: Raster
  await viewport.render(
    settings,
    false,
    1,
    () => false,
    (frame) => {
      final = frame
    },
  )
  expect(pixels.equals(Buffer.from(final.pixels.buffer))).toBe(true)
})

it('取消时终止拼接，不生成部分 PNG', async () => {
  const builder = new Builder()
  const region = builder.region({ x: 0, y: 0, z: 0 }, { x: 40, y: 1, z: 5 })
  builder.fill(region, () => 'minecraft:stone')
  const abort = new AbortController()
  await expect(
    blueprintPng(builder.scene('桥', '蓝图'), view, abort.signal, (p) => {
      if (p > 10) abort.abort()
    }),
  ).rejects.toMatchObject({ name: 'AbortError' })
})
