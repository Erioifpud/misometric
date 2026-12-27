import { expect, it } from 'vitest'
import { legacyState } from '../decode/legacy'
import { material, type Box } from './material'

function shape(state: string) {
  return material(`minecraft:${state}`)!.boxes!
}

function at(boxes: Box[], x: number, y: number, z: number) {
  return boxes.find(
    ([x0, y0, z0, x1, y1, z1]) =>
      x0 * 16 <= x && x1 * 16 > x && y0 * 16 <= y && y1 * 16 > y && z0 * 16 <= z && z1 * 16 > z,
  )
}

function bounds(boxes: Box[]) {
  function span(a: 0 | 1 | 2, b: 3 | 4 | 5) {
    return [Math.min(...boxes.map((box) => box[a] * 16)), Math.max(...boxes.map((box) => box[b] * 16))]
  }
  return [span(0, 3), span(1, 4), span(2, 5)]
}

it('左右门扇绕各自的铰链打开，上半扇透空，下半扇为实心嵌板', () => {
  for (const hinge of ['left', 'right']) {
    for (const half of ['lower', 'upper']) {
      const door = `oak_door[facing=north,hinge=${hinge},half=${half}`
      const closed = shape(`${door},open=false]`)
      expect(bounds(closed)).toEqual([
        [0, 16],
        [0, 16],
        [13, 16],
      ])
      expect(!!at(closed, 5, 5, 14)).toBe(half === 'lower')
      const open = shape(`${door},open=true]`)
      expect(bounds(open)).toEqual([hinge === 'left' ? [0, 3] : [13, 16], [0, 16], [0, 16]])
    }
  }
})

it('跨区段的旧门从相邻半扇补齐朝向、开闭和铰链，同一附加值可配不同半扇', () => {
  for (const open of [true, false]) {
    const lower = material(legacyState(64, open ? 4 : 0))!
    for (const hinge of ['left', 'right']) {
      const upper = material(legacyState(64, hinge === 'right' ? 9 : 8))!
      const pair = (x: number, y: number, z: number) => {
        if (x === 3 && z === 7) return y === 0 ? upper : y === -1 ? lower : undefined
      }
      const door = `oak_door[facing=east,hinge=${hinge},open=${open}`
      expect(lower.connect!(pair, 3, -1, 7)).toEqual(shape(`${door},half=lower]`))
      expect(upper.connect!(pair, 3, 0, 7)).toEqual(shape(`${door},half=upper]`))
    }
  }
})

it('活板门区分顶装和底装，打开时始终贴在朝向的背面', () => {
  for (const half of ['top', 'bottom']) {
    const door = `iron_trapdoor[half=${half},facing=east`
    const closed = shape(`${door},open=false]`)
    expect(bounds(closed)).toEqual([[0, 16], half === 'top' ? [13, 16] : [0, 3], [0, 16]])
    expect(at(closed, 5, half === 'top' ? 14 : 1, 5)).toBeUndefined()
    expect(bounds(shape(`${door},open=true]`))).toEqual([
      [0, 3],
      [0, 16],
      [0, 16],
    ])
  }
  expect(bounds(material(legacyState(96, 6))!.boxes!)).toEqual([
    [13, 16],
    [0, 16],
    [0, 16],
  ])
})

it('空锅有锅脚、锅底和内腔；水与细雪有三档液面，旧版水位等价，熔岩始终满锅', () => {
  const empty = shape('cauldron')
  expect(at(empty, 1, 1, 1)).toBeDefined()
  expect(at(empty, 8, 1, 8)).toBeUndefined()
  expect(at(empty, 8, 3, 8)).toBeDefined()
  expect(at(empty, 8, 4, 8)).toBeUndefined()
  expect(at(empty, 1, 15, 8)).toBeDefined()
  expect(material(legacyState(118, 0))!.boxes).toEqual(empty)
  const lava = at(shape('lava_cauldron'), 8, 14, 8)!
  expect(lava[4]).toBe(15 / 16)
  for (const level of [1, 2, 3]) {
    const water = shape(`water_cauldron[level=${level}]`)
    expect(material(legacyState(118, level))!.boxes).toEqual(water)
    const surface = at(water, 8, 5, 8)!
    const snow = at(shape(`powder_snow_cauldron[level=${level}]`), 8, 5, 8)!
    expect(surface[4]).toBe((6 + 3 * level) / 16)
    expect(snow[4]).toBe(surface[4])
    expect(new Set([surface[6], snow[6], lava[6]]).size).toBe(3)
  }
})
