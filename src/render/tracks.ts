import type { Connect } from './connections'
import type { Box } from './material'
import { orient, part } from './parts'

const steel = 0xced5d7
const timber = 0x996039
const cord = 0xc1bfb6
const sides = [
  ['west', -1, 0, 'east'],
  ['east', 1, 0, 'west'],
  ['north', 0, -1, 'south'],
  ['south', 0, 1, 'north'],
] as const

// All strings meet the hook at the same height, even when only one segment trips.
function stringHeight(attached: boolean) {
  return attached ? 2 : 0.5
}

const strings: Box[][] = []
function stringShape(mask: number, attached: boolean, powered: boolean) {
  const key = mask | (attached ? 16 : 0) | (powered ? 32 : 0)
  if (strings[key]) return strings[key]
  const y = stringHeight(attached)
  const boxes = [part(7.5, y - 0.5, 7.5, 8.5, y + 0.5, 8.5, powered ? 0xf38569 : cord)]
  if (mask & 1) boxes.push(part(0, y - 0.5, 7.5, 7.5, y + 0.5, 8.5, cord))
  if (mask & 2) boxes.push(part(8.5, y - 0.5, 7.5, 16, y + 0.5, 8.5, cord))
  if (mask & 4) boxes.push(part(7.5, y - 0.5, 0, 8.5, y + 0.5, 7.5, cord))
  if (mask & 8) boxes.push(part(7.5, y - 0.5, 8.5, 8.5, y + 0.5, 16, cord))
  return (strings[key] = boxes)
}

function string(state: string, attached: boolean, powered: boolean) {
  let explicit = 0,
    mask = 0
  for (let i = 0; i < sides.length; i++) {
    const direction = sides[i][0]
    if (state.includes(`${direction}=`)) explicit |= 1 << i
    if (state.includes(`${direction}=true`)) mask |= 1 << i
  }
  const boxes = stringShape(mask, attached, powered)
  if (explicit === 15) return { boxes }
  const connect: Connect = (at, x, y, z) => {
    let connections = mask
    for (let i = 0; i < sides.length; i++) {
      if (explicit & (1 << i)) continue
      const [, dx, dz, opposite] = sides[i]
      const neighbor = at(x + dx, y, z + dz)
      if (
        neighbor?.name === 'tripwire' ||
        (neighbor?.name === 'tripwire_hook' && neighbor.state.includes(`facing=${opposite}`))
      ) {
        connections |= 1 << i
      }
    }
    return stringShape(connections, attached, powered)
  }
  return { boxes, connect }
}

function hook(state: string, attached: boolean, powered: boolean) {
  const direction = sides.find(([face]) => state.includes(`facing=${face}`)) ?? sides[2]
  const [face, dx, dz] = direction
  const h = powered ? 1.5 : attached ? 2.5 : 6
  const boxes = [
    part(6, 1, 0, 10, 9, 2, timber),
    part(7, 6.5, 2, 9, 8, 2.5, powered ? 0xff5037 : 0x626169),
    part(6.5, 3, 2, 9.5, 6, 4, 0xbb874c),
    part(7, Math.min(h - 1, 4), 4, 9, Math.max(h + 1, 5), 6, 0x88532e),
    part(7, h - 1, 6, 9, h + 1, 8, 0xc79050),
    part(5.5, h - 0.5, 8, 10.5, h + 0.5, 9, steel),
    part(5.5, h - 0.5, 9, 6.5, h + 0.5, 12, steel),
    part(9.5, h - 0.5, 9, 10.5, h + 0.5, 12, steel),
    part(5.5, h - 0.5, 12, 10.5, h + 0.5, 13, steel),
  ].map((box) => orient(box, face))
  const y = stringHeight(attached)
  const linked = boxes.concat([orient(part(7.5, y - 0.5, 13, 8.5, y + 0.5, 16, cord), face)])
  if (h > y + 0.5) linked.push(orient(part(7.5, y + 0.5, 13, 8.5, h + 0.5, 14, cord), face))
  if (attached) return { boxes: linked }
  const connect: Connect = (at, x, y, z) => (at(x + dx, y, z + dz)?.name === 'tripwire' ? linked : boxes)
  return { boxes, connect }
}

// A north-west bend: concentric quarter circles, mirrored at the 45° sleeper.
function bend(shape: string) {
  const boxes: Box[] = []
  function strip(x: number, z: number, width: number, depth: number, tie = false) {
    const a = shape.endsWith('east') ? 16 - x - width : x
    const b = shape.startsWith('south') ? 16 - z - depth : z
    boxes.push(part(a, tie ? 0 : 0.75, b, a + width, tie ? 0.75 : 1.75, b + depth, tie ? timber : steel))
  }
  strip(1, 1, 14, 2, true)
  strip(1, 3, 2, 12, true)
  for (let i = 3; i <= 9; i += 2) {
    strip(i, i, 2, 2, true)
    strip(i + 2, i, 2, 2, true)
    strip(i, i + 2, 2, 2, true)
  }
  strip(11, 11, 1, 1, true)
  for (const radius of [3, 13]) {
    const corner = Math.round(radius / Math.SQRT2)
    for (let i = 0; i < corner - 1; i++) {
      const offset = (i + 0.5) ** 2
      const inner = Math.round(Math.sqrt((radius - 1) ** 2 - offset))
      const outer = Math.round(Math.sqrt((radius + 1) ** 2 - offset))
      strip(i, inner, 1, outer - inner)
      strip(inner, i, outer - inner, 1)
    }
    strip(corner - 1, corner - 1, 2, 2)
  }
  return { boxes }
}

function rail(name: string, state: string, powered: boolean) {
  const shape = state.match(/shape=([a-z_]+)/)?.[1] ?? 'north_south'
  const slope = shape.startsWith('ascending_')
  if (!slope && shape !== 'north_south' && shape !== 'east_west') return bend(shape)
  const face = slope ? shape.slice('ascending_'.length) : shape === 'east_west' ? 'east' : 'south'
  const boxes: Box[] = []
  // A common shear keeps the rails, plates and sleepers on one continuous plane.
  const rise = slope ? (16 - 1.75) / 16 : 0
  function run(x: number, end: number, z: number, stop: number, bottom: number, top: number, color: number) {
    const box = orient(part(x, bottom, z, end, top, stop, color), face)
    if (slope)
      box[8] = [
        face === 'east' ? rise : face === 'west' ? -rise : 0,
        face === 'south' ? rise : face === 'north' ? -rise : 0,
      ]
    boxes.push(box)
  }
  for (const z of [1, 7, 13]) run(1, 15, z, z + 2, 0, 0.75, z === 7 ? 0xae7440 : timber)
  const metal = name === 'powered_rail' ? 0xffcb42 : steel
  run(2, 4, 0, 16, 0.75, 1.75, metal)
  run(12, 14, 0, 16, 0.75, 1.75, metal)
  const red = powered ? 0xff4430 : 0x832c2c
  if (name === 'powered_rail') {
    run(4, 5, 0, 16, 0.75, 1.5, red)
    run(11, 12, 0, 16, 0.75, 1.5, red)
    run(6, 10, 7, 9, 0.75, 1.5, red)
  } else if (name === 'detector_rail') {
    run(5, 11, 5, 11, 0.75, 1.25, red)
    run(6, 10, 6, 10, 1.25, powered ? 1.5 : 1.75, 0xabacae)
  } else if (name === 'activator_rail') {
    for (const z of [1, 7, 13]) run(4, 12, z, z + 2, 0.75, 1.25, red)
    run(7, 9, 0, 16, 1.25, 1.75, powered ? 0xff9a57 : 0x573839)
  }
  return { boxes }
}

export function tracks(name: string, state: string): { boxes: Box[]; distant?: Box[]; connect?: Connect } {
  const powered = state.includes('powered=true')
  const attached = state.includes('attached=true')
  if (name === 'tripwire') return string(state, attached, powered)
  if (name === 'tripwire_hook') return hook(state, attached, powered)
  return rail(name, state, powered)
}
