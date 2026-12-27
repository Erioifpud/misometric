import { expect, it } from 'vitest'
import { legacyState } from '../decode/legacy'
import { material, type Box } from './material'
import { Tile } from './tile'
import { defaults } from './view'
import { Frame } from './frame'

const directions = ['south', 'west', 'north', 'east', 'up', 'down']
const block = (name: string) => material(`minecraft:${name}`)!
function size(box: Box) {
  return [(box[3] - box[0]) * 16, (box[4] - box[1]) * 16, (box[5] - box[2]) * 16]
}

it('木质、石质、铁和金压力板边距相同，受压时下沉', () => {
  const paints = new Set<number>()
  for (const kind of ['stone', 'oak', 'spruce', 'polished_blackstone', 'light_weighted', 'heavy_weighted']) {
    const plate = `${kind}_pressure_plate`
    const raised = block(plate)
    paints.add(raised.color)
    expect(size(raised.boxes![0])).toEqual([14, 1, 14])
    const down = block(`${plate}[${kind.endsWith('weighted') ? 'power=15' : 'powered=true'}]`)
    expect(size(down.boxes![0])[1]).toBeLessThan(1)
  }
  expect(paints.size).toBe(6)
})

it('按钮贴着支撑面，按下后只改变厚度', () => {
  for (const [face, facing, axis, position] of [
    ['wall', 'west', 0, 1],
    ['wall', 'south', 2, 0],
    ['floor', 'east', 1, 0],
    ['ceiling', 'east', 1, 1],
  ] as const) {
    const state = `[face=${face},facing=${facing}`
    const stone = block(`stone_button${state},powered=false]`)
    const wood = block(`oak_button${state},powered=true]`)
    expect(stone.color).not.toBe(wood.color)
    for (const [m, d] of [
      [stone, 2],
      [wood, 1],
    ] as const) {
      const box = m.boxes![0]
      const expected = [6, 6, 6]
      expected[axis] = d
      expect(size(box)).toEqual(expected)
      expect(box[axis + position * 3]).toBe(position)
    }
  }
})

it('地面、墙面和天花板拉杆均绕基座拨动，木柄在两档之间反向倾斜', () => {
  for (const face of ['floor', 'wall', 'ceiling'])
    for (const facing of directions.slice(0, 4)) {
      const [off, on] = [false, true].map(
        (powered) => block(`lever[face=${face},facing=${facing},powered=${powered}]`).boxes!,
      )
      const axis = ['west', 'east'].includes(facing) ? 0 : 1
      const getLean = (parts: Box[]) => parts.find((b) => b[7])![7]![axis]
      expect(getLean(on) * getLean(off)).toBeLessThan(0)
      expect(on[0]).toEqual(off[0])
    }
})

it('六向伸出活塞与独立头部共用一根连续的 4×4 推臂，缩回时底座完整', () => {
  for (const facing of directions) {
    const axis = ['up', 'down'].includes(facing) ? 1 : ['east', 'west'].includes(facing) ? 0 : 2
    const positive = ['east', 'up', 'south'].includes(facing)
    const boxAt = (model: Box[], distance: number, offset: number) =>
      model.find((box) =>
        (
          [
            [0, 3],
            [1, 4],
            [2, 5],
          ] as const
        ).every(([i, end]) => {
          const p = (i === axis ? (positive ? distance : 16 - distance) : offset) / 16
          return box[i] <= p && p < box[end]
        }),
      )
    for (const sticky of [true, false]) {
      const base = sticky ? 'sticky_piston' : 'piston'
      const open = block(`${base}[facing=${facing},extended=true]`).boxes!
      const closed = block(`${base}[facing=${facing},extended=false]`).boxes!
      const head = block(`piston_head[facing=${facing},type=${sticky ? 'sticky' : 'normal'}]`).boxes!
      expect(boxAt(open, 14, 3)).toBeUndefined()
      expect(boxAt(closed, 14, 3)).toBeDefined()
      for (let i = 0; i < 32; i++) expect(boxAt(i < 16 ? open : head, (i % 16) + 0.5, 8)).toBeDefined()
      expect(boxAt(head, 3, 5.9)).toBeUndefined()
      expect(boxAt(head, 3, 6.1)).toBeDefined()
      const paint = boxAt(head, 15.5, 8)![6]!
      expect(paint).toBe(boxAt(closed, 15.5, 8)![6])
      expect(((paint >> 8) & 255) > paint >> 16).toBe(sticky)
    }
  }
  expect(material(legacyState(29, 13))!.boxes).toEqual(
    block('sticky_piston[facing=east,extended=true]').boxes,
  )
  expect(material(legacyState(34, 13))!.boxes).toEqual(block('piston_head[facing=east,type=sticky]').boxes)
})

function render(state: string, turn: number, pixel: boolean) {
  const indices = new Uint16Array(4096)
  indices[0] = 1
  const tile = new Tile({ x: 0, z: 0 }, [{ y: 0, palette: ['minecraft:air', state], indices }], Infinity)
  const frame = new Frame(
    { ...defaults, width: 128, height: 128, x: 0, y: 0, z: 0, unit: 48, turn, pixel },
    false,
    1,
  )
  frame.draw(tile, new Map([['0,0', tile]]))
  frame.finish()
  return frame.pixels
}

it.each([false, true])('四个视角的设备面只跟随朝向，后方观察到侦测器输出，像素模式 %s', (pixel) => {
  for (let turn = 0; turn < 4; turn++) {
    const front = directions[turn],
      back = directions[(turn + 2) % 4]
    const left = 76 * 128 + 40,
      right = 76 * 128 + 88
    const sample = (state: string) => render('minecraft:' + state, turn, pixel)
    const a = sample(`dispenser[facing=${front}]`),
      b = sample(`dropper[facing=${front}]`)
    expect(a.some((p, i) => p !== b[i])).toBe(true)
    expect(a[left] & 255).toBeLessThan(sample(`dispenser[facing=${back}]`)[left] & 255)
    expect(a[right]).toBe(sample(`dispenser[facing=${back}]`)[right])
    const up = sample('dispenser[facing=up]'),
      down = sample('dispenser[facing=down]')
    expect(up[40 * 128 + 64] & 255).toBeLessThan(down[40 * 128 + 64] & 255)
    const lit = sample(`observer[facing=${back},powered=true]`),
      dark = sample(`observer[facing=${back},powered=false]`)
    expect(lit[left] & 255).toBeGreaterThan(dark[left] & 255)
    expect(lit[right]).toBe(dark[right])
  }
})

it('坡轨从低端连续升至高端，旋转后不出现断轨', () => {
  for (const face of directions.slice(0, 4)) {
    for (let turn = 0; turn < 4; turn++) {
      const pixels = render(`minecraft:rail[shape=ascending_${face}]`, turn, false)
      const coords = [0, 1, 2, 3].map((i) => directions[(turn + i) % 4])
      const forward = face === coords[0] || face === coords[3] ? 1 : -1
      const horizontal = face === coords[3] || face === coords[2] ? 1 : -1
      for (let step = 1; step < 16; step++) {
        const along = (step - 8) * 3
        for (const lateral of [-15, 15]) {
          const x = 64 + horizontal * along + lateral
          const y =
            64 + 24 + (forward * (along - horizontal * lateral)) / 2 - ((step * 14.25) / 16 + 1.75) * 3
          const i = Math.floor(y) * 128 + x
          expect(pixels[i] || pixels[i + 128] || pixels[i - 128]).toBeTruthy()
        }
      }
    }
  }
})

it.each([false, true])('红石灯亮灭和红白标靶在顶面、侧面可读，像素模式 %s', (pixel) => {
  const off = render(legacyState(123, 0), 0, pixel),
    on = render(legacyState(124, 0), 0, pixel)
  const target = render('minecraft:target', 0, pixel)
  for (const x of [40, 64, 88]) {
    const y = x === 64 ? 40 : 76
    const middle = y * 128 + x
    expect((on[middle] >> 8) & 255).toBeGreaterThan((off[middle] >> 8) & 255)
    const red = target[middle]
    expect(red & 255).toBeGreaterThan(2 * ((red >> 8) & 255))
    const white = target[(y + 12) * 128 + x]
    expect((white >> 8) & 255).toBeGreaterThan(100)
  }
})
