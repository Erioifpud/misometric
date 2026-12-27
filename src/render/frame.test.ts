import { expect, it } from 'vitest'
import { gzipSync, zipSync } from 'fflate'
import { Int16, write } from 'nbtify'
import { catalog } from '../catalog'
import { blueprint } from '../blueprint'
import { Builder } from '../blueprint/builder'
import type { Scene } from '../domain'
import { Landscape } from './landscape'
import { defaults, shift } from './view'
import { Frame } from './frame'
import type { Raster } from './sampling'
import { Tile } from './tile'

it('ZIP 内的悬空蓝图：切除上层后露出下层，四个方向旋转不改变中心和空气间隙', async () => {
  const size = new Int16(1)
  const raw = await write({
    Width: size,
    Length: size,
    Height: new Int16(5),
    Blocks: Int8Array.of(41, 0, 0, 0, 57),
    Data: new Int8Array(5),
  })
  const data = zipSync({ '建筑/双层.schematic': gzipSync(raw) })
  const { entries } = await catalog([
    {
      path: '建筑.zip',
      size: data.length,
      async slice(a, b) {
        return data.subarray(a, b)
      },
    },
  ])
  const scene = new Landscape(await entries[0].open())
  const { center } = await scene.prepare()
  const view = { ...defaults, ...center, width: 80, height: 160, unit: 12 }
  async function render() {
    let result!: Raster
    await scene.render(
      view,
      false,
      1,
      () => false,
      (frame, _done, _total, final) => {
        if (final) result = frame
      },
    )
    const pixel = (y: number) =>
      result.pixels[
        Math.floor(result.width / 2) +
          Math.floor(result.height * (0.5 - (y * view.unit) / view.height)) * result.width
      ]
    return [pixel(-2), pixel(0), pixel(2)]
  }
  for (let turn = 0; turn < 4; turn++) {
    view.turn = turn
    const [gold, gap, diamond] = await render()
    expect(gold & 255).toBeGreaterThan((gold >> 16) & 255)
    expect((diamond >> 16) & 255).toBeGreaterThan(diamond & 255)
    expect(gap).toBe(0)
    view.cut = 0
    const [exposed, air, removed] = await render()
    expect([air, removed]).toEqual([0, 0])
    expect(exposed & 255).toBeGreaterThan(gold & 255)
    view.cut = Infinity
    shift(view, 60, 64)
    shift(view, -60, -64)
    expect(view.x).toBeCloseTo(center.x)
    expect(view.z).toBeCloseTo(center.z)
  }
})

it('旧蓝图的红石线跨负区块转弯、爬升，四个视角与显式连接一致', async () => {
  const raw = await write({
    Width: new Int16(2),
    Length: new Int16(2),
    Height: new Int16(2),
    WEOffsetX: -1,
    WEOffsetY: -1,
    WEOffsetZ: -1,
    Blocks: Int8Array.of(55, 55, 0, 1, 0, 0, 0, 55),
    Data: Int8Array.of(15, 14, 7, 0, 0, 0, 0, 0),
  })
  const legacy = await blueprint({ path: '转角.schematic', size: raw.length, slice: async () => raw })
  const out = new Builder()
  out.region({ x: -1, y: -1, z: -1 }, { x: 2, y: 2, z: 2 })
  out.set(-1, -1, -1, 'minecraft:redstone_wire[east=side,north=none,power=15,south=none,west=side]')
  out.set(0, -1, -1, 'minecraft:redstone_wire[east=none,north=none,power=14,south=up,west=side]')
  out.set(0, -1, 0, 'minecraft:stone')
  out.set(0, 0, 0, 'minecraft:redstone_wire[east=none,north=side,power=0,south=side,west=none]')
  const explicit = out.scene('转角', '结构')
  async function render(scene: Scene, turn: number) {
    const view = { ...defaults, turn, width: 128, height: 128, x: -0.5, y: -0.5, z: -0.5, unit: 24 }
    const frame = new Frame(view, false, 1)
    const tiles = new Map<string, Tile>()
    for (const ref of scene.chunks)
      tiles.set(`${ref.x},${ref.z}`, new Tile(ref, await scene.load(ref), Infinity))
    for (const tile of tiles.values()) frame.draw(tile, tiles)
    return frame.pixels
  }
  for (let turn = 0; turn < 4; turn++) {
    const pixels = await render(legacy, turn)
    expect(pixels.some((pixel) => (pixel & 255) > 2 * ((pixel >> 8) & 255))).toBe(true)
    expect(pixels).toEqual(await render(explicit, turn))
  }
})

it.each(['repeater', 'comparator'])('远景的 %s 保留底座，不产生红点', (name) => {
  const tile = new Tile({ x: 0, z: 0 }, [{ y: 0, palette: [`minecraft:${name}[powered=true]`] }], 0)
  const tiles = new Map([['0,0', tile]])
  for (const unit of [5, 24]) {
    const frame = new Frame({ ...defaults, x: 7, y: 0, z: 7, width: 96, height: 96, unit }, false, 2)
    frame.draw(tile, tiles)
    expect(frame.pixels.some(Boolean)).toBe(true)
    expect(frame.pixels.some((p) => (p & 255) > 2 * ((p >> 8) & 255))).toBe(unit === 24)
  }
})

it('缩小时边缘强度不引入额外的暗线', () => {
  const view = { ...defaults, x: 0, y: 0, z: 0, width: 48, height: 48, unit: 2 }
  const tile = new Tile({ x: 0, z: 0 }, [{ y: 0, palette: ['minecraft:grass_block'] }], 0)
  const tiles = new Map([['0,0', tile]])
  const frame = (edge: number) => {
    const image = new Frame({ ...view, edge }, false, 2)
    image.draw(tile, tiles)
    return image.pixels
  }
  const normal = frame(0)
  expect(normal.some(Boolean)).toBe(true)
  expect(frame(1)).toEqual(normal)
})
