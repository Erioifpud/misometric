import { expect, it } from 'vitest'
import { Frame } from './frame'
import { Tile } from './tile'
import { defaults } from './view'

function single(state: string, turn: number, unit: number, pixel = false, edge = 0.32) {
  const indices = new Uint16Array(4096)
  indices[0] = 1
  const tile = new Tile(
    { x: 0, z: 0 },
    [{ y: 0, palette: ['minecraft:air', `minecraft:${state}`], indices }],
    0,
  )
  const view = { ...defaults, turn, unit, pixel, edge, x: 0, y: 0, z: 0, width: 192, height: 192 }
  const frame = new Frame(view, false, 1)
  frame.draw(tile, new Map([['0,0', tile]]))
  frame.finish()
  return frame.pixels
}

it.each(['repeater', 'comparator'])('%s 的指示灯贴着底座，通电时变亮，远景不显示灯', (name) => {
  for (const pixel of [false, true]) {
    const on = single(`${name}[powered=true]`, 0, 64, pixel)
    const off = single(`${name}[powered=false]`, 0, 64, pixel)
    const lights = []
    for (let i = 0; i < on.length; i++) {
      if (on[i] !== off[i] && (on[i] & 255) > (off[i] & 255)) lights.push(Math.floor(i / 192) - 96)
    }
    // The repeater changes both inline lights; the comparator changes its
    // lateral pair, not the independent subtract-mode light at the output.
    const lampBases = name === 'repeater' ? [0.06, -0.28] : [0.23 + 0.22, 0.23 - 0.22]
    for (const offset of lampBases) {
      const base = (0.5 - 0.14 - offset / 2) * 64
      expect(lights.some((row) => row >= base && row < base + 5)).toBe(true)
    }
    const distant = single(`${name}[powered=false]`, 0, 5, pixel)
    expect(single(`${name}[powered=true]`, 0, 5, pixel).every((p, i) => p === distant[i])).toBe(true)
  }
})

it('墙上火把的柄在四个视角下从墙面沿直线延伸到灯头，不出现阶梯或断点', () => {
  for (let turn = 0; turn < 4; turn++) {
    const pixels = single('redstone_wall_torch[facing=east,lit=true]', turn, 80)
    const across = [1, 1, -1, -1][turn],
      forward = [1, -1, -1, 1][turn]
    for (let y = 0; y < 192; y++) {
      const t = (y + 0.5 - 96 - (-0.16 - 0.075 * forward) * 80) / ((0.46 - 0.15 * forward) * 80)
      if (t < 0.36 || t > 0.64) continue
      const x = 96 - across * (0.15 + 0.3 * t) * 80
      const row = pixels.subarray(y * 192, (y + 1) * 192)
      const start = row.findIndex(Boolean),
        end = row.findLastIndex(Boolean)
      expect(start).toBeGreaterThanOrEqual(0)
      expect(row.subarray(start, end + 1).every(Boolean)).toBe(true)
      expect(Math.abs((start + end + 1) / 2 - x)).toBeLessThan(1)
    }
    const lit = single('redstone_wall_torch[facing=east,lit=true]', turn, 32, true)
    const dark = single('redstone_wall_torch[facing=east,lit=false]', turn, 32, true)
    expect(lit.some((p, i) => (p & 255) > 220 && (dark[i] & 255) < 130)).toBe(true)
  }
})

it('卡通模式按剪影外扩一像素；关闭描边和远景不附加外圈', () => {
  const outlined = single('grass_block', 0, 16, true)
  const plain = single('grass_block', 0, 16, true, 0)
  for (let i = 0; i < plain.length; i++) {
    if (plain[i]) continue
    const neighbor = plain[i + 1] || plain[i - 1] || plain[i + 192] || plain[i - 192]
    if (!!outlined[i] !== !!neighbor) throw new Error(`轮廓越界或中断：${i % 192},${Math.floor(i / 192)}`)
  }
  expect(outlined[96 * 192 + 79] >>> 24).toBeGreaterThan(0)
  expect(single('grass_block', 0, 2, true, 1)).toEqual(single('grass_block', 0, 2, true, 0))
})
