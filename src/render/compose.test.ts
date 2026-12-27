import { expect, it } from 'vitest'
import { Builder } from '../blueprint/builder'
import type { Scene } from '../domain'
import { Landscape } from './landscape'
import { cos, defaults, sin, type View } from './view'

const original: View = { ...defaults, width: 1200, height: 800, x: 310, y: 10, z: -321, unit: 3 }
async function compose(builder: Builder, settings: Partial<View> = {}) {
  const scene = new Landscape(builder.scene('构图测试', '蓝图'))
  await scene.prepare()
  return (await scene.compose({ ...original, ...settings }, () => false))!
}

function project(view: View, x: number, y: number, z: number) {
  const a = cos[view.turn] - sin[view.turn],
    b = cos[view.turn] + sin[view.turn]
  return [
    ((x - view.x) * b - (z - view.z) * a) * view.unit,
    (((x - view.x) * a + (z - view.z) * b) / 2 + view.y - y) * view.unit,
  ]
}

it('忽略空选区，在负坐标居中高塔，剖切后重新取景并保留像素网格', async () => {
  const tower = new Builder()
  tower.region({ x: -128, y: -32, z: -64 }, { x: 256, y: 128, z: 128 })
  for (let y = -9; y < 61; y++) tower.set(-65, y, -17, 'minecraft:stone')
  const full = await compose(tower)
  const cut = await compose(tower, { cut: -3, pixel: true })
  expect(project(full, -65, 25.5, -17)).toEqual([0, 0])
  expect(full.unit * 71).toBeGreaterThan(560)
  expect(full.unit * 71).toBeLessThan(640)
  expect(cut.cut).toBe(-3)
  expect(cut.unit % 2).toBe(0)
  expect(cut.unit).toBeGreaterThan(70)
  expect(project(cut, -65, -6, -17)).toEqual([0, 0])
  await expect(compose(tower, { cut: -10 })).rejects.toThrow('没有可见方块')
})

it('长对角桥梁在横屏与竖屏选择不同观察轴，两端留在画面内', async () => {
  const bridge = new Builder()
  bridge.region({ x: -24, y: 0, z: -24 }, { x: 49, y: 1, z: 49 })
  for (let x = -24; x <= 24; x++) bridge.set(x, 0, x, 'minecraft:oak_planks')
  const wide = await compose(bridge, { width: 1600, height: 650 })
  const tall = await compose(bridge, { width: 500, height: 1000 })
  expect(wide.turn % 2).toBe(1)
  expect(tall.turn % 2).toBe(0)
  for (const v of [wide, tall])
    for (const end of [-24, 24]) {
      const [x, y] = project(v, end, 0, end)
      expect(Math.abs(x) + v.unit).toBeLessThan(v.width / 2)
      expect(Math.abs(y) + v.unit).toBeLessThan(v.height / 2 - 80)
    }
})

it('功能面朝向观察者，主光照亮该侧，暗材质使用更浅的阴影', async () => {
  const subject = new Builder()
  subject.region({ x: 0, y: 0, z: 0 }, { x: 1, y: 1, z: 1 })
  for (const [i, facing] of ['north', 'east', 'south', 'west'].entries()) {
    subject.set(0, 0, 0, `minecraft:dispenser[facing=${facing}]`)
    const view = await compose(subject, { turn: i })
    const a = cos[view.turn] - sin[view.turn],
      b = cos[view.turn] + sin[view.turn]
    const facesZ = facing === (b > 0 ? 'south' : 'north')
    expect(facesZ || facing === (a > 0 ? 'east' : 'west')).toBe(true)
    const left = view.turn % 2 ? !facesZ : facesZ
    expect((view.turn + view.sun) % 4).toBe(left ? 0 : 2)
  }
  subject.set(0, 0, 0, 'minecraft:black_wool')
  const dark = await compose(subject)
  subject.set(0, 0, 0, 'minecraft:white_wool')
  expect((await compose(subject)).shade).toBeGreaterThan(dark.shade)
})

it('在存档中只分析当前位置附近的建筑，而不是远处区块、地底或整片草地', async () => {
  const builder = new Builder()
  const ground = builder.region({ x: -48, y: 0, z: -48 }, { x: 97, y: 1, z: 97 })
  builder.fill(ground, () => 'minecraft:grass_block')
  const building = builder.region({ x: 6, y: 1, z: 1 }, { x: 9, y: 12, z: 9 })
  builder.fill(building, () => 'minecraft:bricks')
  builder.set(6, -32, 5, 'minecraft:bedrock')
  builder.set(500, 15, 0, 'minecraft:glass')
  const raw = builder.scene('城镇', '存档')
  const source: Scene = {
    ...raw,
    bounds: undefined,
    load(ref) {
      if (ref.x > 3) throw new Error('意外访问远处区块')
      return raw.load(ref)
    },
  }
  const scene = new Landscape(source)
  const view = (await scene.compose({ ...original, x: 0, y: 0, z: 0 }, () => false))!
  expect(project(view, 10, 6, 5)).toEqual([0, 0])
  expect(view.unit).toBeGreaterThan(20)
  expect(scene.warning).toBe('')
  expect(await scene.compose(view, () => true)).toBeUndefined()
})

it('跨出初始搜索范围的红石建筑会扩展取景，不被地面导线拉偏', async () => {
  const builder = new Builder()
  const ground = builder.region({ x: -96, y: 0, z: -96 }, { x: 193, y: 1, z: 193 })
  builder.fill(ground, () => 'minecraft:grass_block')
  const roof = builder.region({ x: -30, y: 30, z: -24 }, { x: 111, y: 1, z: 49 })
  builder.fill(roof, () => 'minecraft:blue_concrete')
  for (let x = 0; x < 96; x++) builder.set(x, 1, 0, 'minecraft:redstone_wire')
  const scene = new Landscape({ ...builder.scene('大楼', '存档'), bounds: undefined })
  const v = (await scene.compose({ ...original, x: 0, y: 0, z: 0 }, () => false))!
  expect(project(v, 25, 15, 0)).toEqual([0, 0])
  for (const x of [-30, 80])
    for (const z of [-24, 24])
      for (const y of [0, 30]) {
        const [px, py] = project(v, x, y, z)
        expect(Math.abs(px) + v.unit).toBeLessThan(v.width / 2)
        expect(Math.abs(py) + v.unit).toBeLessThan(v.height / 2 - 80)
      }
})
