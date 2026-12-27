import { expect, it } from 'vitest'
import { gzipSync, zipSync } from 'fflate'
import { Int16, write } from 'nbtify'
import { catalog } from '../catalog'
import { Landscape } from './landscape'
import { defaults, shift } from './view'
import { Frame } from './frame'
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
    let result!: Frame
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
