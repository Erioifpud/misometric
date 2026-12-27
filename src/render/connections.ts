import type { Box, Material } from './material'

type Lookup = (x: number, y: number, z: number) => Material | undefined
export type Connect = (at: Lookup, x: number, y: number, z: number) => Box[]

// Low nibble: horizontal arms. High nibble: wire also climbs this face.
const sides = [
  ['west', -1, 0, 1],
  ['east', 1, 0, 2],
  ['north', 0, -1, 4],
  ['south', 0, 1, 8],
] as const
const wires: Box[][] = []
const fences: Box[][] = []
function shape(mask: number, wire: boolean) {
  const cache = wire ? wires : fences
  if (cache[mask]) return cache[mask]
  const boxes: Box[] = []
  if (wire) {
    const a = 0.41,
      b = 1 - a,
      h = 0.035
    if (mask & 3) boxes.push([mask & 1 ? 0 : a, 0, a, mask & 2 ? 1 : b, h, b])
    if (mask & 12) boxes.push([a, 0, mask & 4 ? 0 : a, b, h, mask & 8 ? 1 : b])
    if (mask & 16) boxes.push([0, 0, a, h, 1, b])
    if (mask & 32) boxes.push([1 - h, 0, a, 1, 1, b])
    if (mask & 64) boxes.push([a, 0, 0, b, 1, h])
    if (mask & 128) boxes.push([a, 0, 1 - h, b, 1, 1])
  } else {
    boxes.push([0.375, 0, 0.375, 0.625, 1, 0.625])
    for (const y of [0.375, 0.75]) {
      if (mask & 3) boxes.push([mask & 1 ? 0 : 0.625, y, 0.4375, mask & 2 ? 1 : 0.375, y + 0.1875, 0.5625])
      if (mask & 12) boxes.push([0.4375, y, mask & 4 ? 0 : 0.625, 0.5625, y + 0.1875, mask & 8 ? 1 : 0.375])
    }
  }
  return (cache[mask] = boxes)
}

function wireAt(at: Lookup, x: number, y: number, z: number) {
  let mask = 0
  for (const [, dx, dz, bit] of sides) {
    const side = at(x + dx, y, z + dz)
    if (side && side.ports & bit) mask |= bit
    else if (side && at(x + dx, y + 1, z + dz)?.name === 'redstone_wire') {
      const above = at(x, y + 1, z)
      if (!above || above.boxes) mask |= bit | (bit << 4)
    } else if ((!side || side.boxes) && at(x + dx, y - 1, z + dz)?.name === 'redstone_wire') mask |= bit
  }
  // Legacy dust forms a cross in isolation and a straight run at a dead end.
  if (!mask) mask = 15
  else if (!(mask & 3)) mask |= 12
  else if (!(mask & 12)) mask |= 3
  return shape(mask, true)
}

function fenceAt(this: Material, at: Lookup, x: number, y: number, z: number) {
  let mask = 0
  for (const [, dx, dz, bit] of sides) {
    const side = at(x + dx, y, z + dz)
    if (!side) continue
    if (side.name.endsWith('_fence')) {
      if ((side.name === 'nether_brick_fence') === (this.name === 'nether_brick_fence')) mask |= bit
    } else if (!side.boxes && !/water|lava|leaves|glass|ice/.test(side.name)) mask |= bit
  }
  return shape(mask, false)
}

export function connections(state: string, wire: boolean) {
  let mask = 0
  for (const [name, , , bit] of sides) {
    if (state.includes(`${name}=up`)) mask |= bit | (bit << 4)
    else if (state.includes(`${name}=${wire ? 'side' : 'true'}`)) mask |= bit
  }
  const explicit = /(?:west|east|north|south)=/.test(state)
  return { boxes: shape(mask, wire), connect: explicit ? undefined : wire ? wireAt : fenceAt }
}
