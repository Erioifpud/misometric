import type { CompoundTag } from 'nbtify'

export type Nbt = CompoundTag
export interface InputFile {
  path: string
  size: number
  slice(start: number, end: number): Promise<Uint8Array>
}
export interface Section {
  y: number // section coordinate, increasing upwards
  palette: string[] // namespaced states, e.g. minecraft:oak_log[axis=y]
  indices?: Uint16Array // (y << 8) | (z << 4) | x, omitted for uniform sections
}
export interface ChunkRef {
  x: number
  z: number
}
export interface Point extends ChunkRef {
  y: number
}
export interface Scene {
  name: string
  format: string
  chunks: ChunkRef[]
  load(ref: ChunkRef): Promise<Section[]>
  spawn?: Point
  bounds?: { min: Point; max: Point } // inclusive; known for blueprints
}
