import { expect, it } from 'vitest'
import { balanced, type Graphics } from './graphics'
import { Lighting } from './lighting'
import { material } from './material'
import { defaults } from './view'

type Cell = [x: number, y: number, z: number, state: string]

function scene(cells: Cell[], graphics: Partial<Graphics>, coarse = false) {
  const view = {
    ...defaults,
    x: 0,
    y: 0,
    z: 0,
    width: 64,
    height: 64,
    unit: 16,
    graphics: { ...balanced, ...graphics },
  }
  const light = new Lighting(
    view,
    coarse,
    (x, y, z) => {
      const cell = cells.find(([i, j, k]) => i === x && j === y && k === z)
      return cell && material(cell[3])
    },
    (x, z) => {
      let top = -Infinity
      for (const [i, j, k] of cells) if (i === x && k === z) top = Math.max(top, j)
      return top
    },
  )
  return { view, light }
}

it('经典阴影与接触遮蔽可独立关闭，悬空方块下方的空隙不遮光', () => {
  const { view, light } = scene(
    [
      [-1, 1, 1, 'stone'],
      [1, 1, 0, 'stone'],
      [0, 4, 1, 'stone'],
    ],
    { shadows: 'classic', ao: 'contact' },
  )
  const both = light.factor(0, 0, 0)
  view.graphics.shadows = 'off'
  const contact = light.factor(0, 0, 0)
  expect(both).toBeLessThan(contact)
  expect(contact).toBeLessThan(1)
  view.graphics.ao = 'off'
  expect(light.factor(0, 0, 0)).toBe(1)
  view.graphics.shadows = 'classic'
  expect(light.factor(0, 0, 0)).toBeLessThan(1)
  view.sun = 1
  expect(light.factor(0, 0, 0)).toBe(1)
  view.graphics.ao = 'contact'
  expect(light.factor(0, 0, 0)).toBe(contact)
  expect(light.factor(0, 0, 2)).toBe(1)
})

it('硬阴影沿日向穿过高架与下半砖，玻璃只挡住部分光线', () => {
  const factor = (state: string) => {
    const { light } = scene(
      [
        [-1, 5, 1, 'stone'],
        [-1, 1, 1, state],
      ],
      { shadows: 'hard', ao: 'off' },
    )
    return light.factor(0, 0, 0)
  }
  expect(factor('stone_slab[type=bottom]')).toBe(1)
  const glass = factor('glass')
  expect(glass).toBeLessThan(1)
  expect(factor('stone_slab[type=top]')).toBeLessThan(glass)
})

it('软阴影在点状遮挡后留下半影，光线距离外不投影', () => {
  const { view, light } = scene([[-3, 3, 3, 'stone']], { shadows: 'hard', ao: 'off', distance: 2 })
  expect(light.factor(0, 0, 0)).toBe(1)
  view.graphics.distance = 6
  const hard = light.factor(0, 0, 0)
  view.graphics.shadows = 'soft'
  view.graphics.rays = 1
  expect(light.factor(0, 0, 0)).toBe(hard)
  for (const rays of [4, 8] as const) {
    view.graphics.rays = rays
    const soft = light.factor(0, 0, 0)
    expect(soft).toBeGreaterThan(hard)
    expect(soft).toBeLessThan(1)
  }
})

it('光追遮蔽在阴影浓度为零时仍随半径和强度变化，不把整列视为实心', () => {
  const { view, light } = scene(
    [
      [1, 6, 0, 'stone'],
      [2, 1, 0, 'stone'],
    ],
    { ao: 'ray', aoRadius: 1, aoStrength: 1, rays: 4 },
  )
  view.shade = 0
  expect(light.factor(0, 0, 0)).toBe(1)
  view.graphics.aoRadius = 3
  const full = light.factor(0, 0, 0)
  view.graphics.aoStrength = 0.5
  expect(light.factor(0, 0, 0)).toBeGreaterThan(full)
  expect(light.factor(0, 0, 0)).toBeLessThan(1)
  view.graphics.aoStrength = 0
  expect(light.factor(0, 0, 0)).toBe(1)
})

it('水面随视角反射最近命中的方块，略过只擦到棱角的邻格', () => {
  const { view, light } = scene(
    [
      [0, 1, -1, 'stone'],
      [-1, 2, -1, 'gold_block'],
      [-2, 2, -2, 'stone'],
      [1, 1, -1, 'diamond_block'],
    ],
    { reflections: 'water' },
  )
  const water = material('water')!
  expect(light.reflection(water, 0, 0, 0)).toBe(material('gold_block')!.color)
  view.turn = 1
  expect(light.reflection(water, 0, 0, 0)).toBe(material('diamond_block')!.color)
  view.turn = 2
  expect(light.reflection(water, 0, 0, 0)).toBe(-1)
})

it('负高度的水面可以反射相邻区块最远一格而不越过距离限制', () => {
  const { view, light } = scene([[-16, -4, -16, 'diamond_block']], {
    reflections: 'water',
    distance: 15,
  })
  const water = material('water')!
  expect(light.reflection(water, 0, -20, 0)).toBe(-1)
  view.graphics.distance = 16
  expect(light.reflection(water, 0, -20, 0)).toBe(material('diamond_block')!.color)
})

it('实时反射只作用于所选材质，玻璃后的景物仍可见', () => {
  const { view, light } = scene(
    [
      [-1, 1, -1, 'glass'],
      [-2, 2, -2, 'gold_block'],
    ],
    { reflections: 'water', liveReflections: false },
    true,
  )
  const reflect = (name: string) => light.reflection(material(name)!, 0, 0, 0)
  expect(reflect('water')).toBe(-1)
  view.graphics.liveReflections = true
  const blue = reflect('water') & 255
  expect(blue).toBeGreaterThan(material('gold_block')!.color & 255)
  expect(blue).toBeLessThan(material('glass')!.color & 255)
  expect(reflect('glass')).toBe(-1)
  view.graphics.reflections = 'materials'
  expect(reflect('glass')).toBe(reflect('water'))
  expect(reflect('iron_block')).toBe(reflect('water'))
  expect(reflect('stone')).toBe(-1)
})
