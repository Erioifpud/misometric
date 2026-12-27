import type { ChunkRef, Point, Scene } from '../domain'
import { balanced, type Graphics } from './graphics'

export interface View extends Point {
  width: number
  height: number
  unit: number
  turn: number
  cut: number
  shade: number
  pixel: boolean
  edge: number
  sun: number
  graphics: Graphics
}
export type Info = Pick<Scene, 'name' | 'format' | 'bounds'> & {
  center: Point
  midX: number
  midZ: number
  span: number
  count: number
  bottom: number
  top: number
}
export const recommendedUnit = 16
export const maxUnit = 160
export const lightX = [-1, 1, 1, -1],
  lightZ = [1, 1, -1, -1]
export const directions = ['东南', '西南', '西北', '东北']
export const defaults = {
  turn: 0,
  cut: Infinity,
  shade: 0.84,
  edge: 0.32,
  sun: 0,
  pixel: false,
  graphics: balanced,
}
export const cos = [1, 0, -1, 0],
  sin = [0, 1, 0, -1]

export function shift(v: View, dx: number, dy: number) {
  const a = (dy + dx / 2) / v.unit,
    b = (dy - dx / 2) / v.unit
  v.x += a * cos[v.turn] - b * sin[v.turn]
  v.z += a * sin[v.turn] + b * cos[v.turn]
}

export function fit(info: Info, width: number, height: number) {
  const { bounds, span } = info
  const vertical = bounds ? bounds.max.y - bounds.min.y + 1 : Math.min(96, span * 0.25)
  return Math.min(48, (width * 0.88) / span, (height * 0.83) / (span * 0.5 + vertical))
}

export function distance(c: ChunkRef, x: number, z: number) {
  return (c.x * 16 + 7.5 - x) ** 2 + (c.z * 16 + 7.5 - z) ** 2
}
