import type { Connect } from './connections'
import type { Box, Material } from './material'
import { facing } from './models'
import { orient, part } from './parts'

// A closed north-facing door sits against the south edge. Work in that
// frame, measured from the hinge, then rotate the entire leaf as one.
function leaf(name: string, state: string, color: number, other = '') {
  const trap = name.endsWith('_trapdoor')
  const upper = state.includes('half=upper')
  const top = state.includes('half=top')
  const right = (state.includes('hinge=') ? state : other).includes('hinge=right')
  const open = (state.includes('open=') ? state : other).includes('open=true')
  const [dx, dz] = facing(state.includes('facing=') ? state : other)
  const wall = dx ? (dx > 0 ? 'west' : 'east') : dz > 0 ? 'north' : 'south'
  const boxes: Box[] = []
  function panel(x: number, y: number, w: number, h: number, paint = color, inset = 0) {
    const a = inset,
      b = 3 - inset
    let box: Box
    if (trap) {
      // The hinge stays at the back edge, on the floor or the ceiling.
      box = open
        ? part(x, top ? 16 - y : y, 13 + a, x + w, top ? 16 - y - h : y + h, 13 + b, paint)
        : part(x, top ? 16 - a : a, 16 - y, x + w, top ? 16 - b : b, 16 - y - h, paint)
    } else {
      box = open
        ? part(a, y, 16 - x, b, y + h, 16 - x - w, paint)
        : part(x, y, 13 + a, x + w, y + h, 13 + b, paint)
      if (right) [box[0], box[3]] = [1 - box[3], 1 - box[0]]
    }
    boxes.push(orient(box, wall))
  }

  const shadow = ((color >> 1) & 0x7f7f7f) + ((color >> 2) & 0x3f3f3f)
  const iron = 0x555261
  const latch = name.startsWith('iron_') ? iron : 0xffc45a
  // Split the stiles at the hardware so the fittings show on both faces.
  if (trap) {
    for (const x of [0, 13]) {
      panel(x, 0, 3, 2, iron)
      panel(x, 2, 3, 14)
    }
  } else {
    const hinge = upper ? 10 : 3
    panel(0, 0, 3, hinge)
    panel(0, hinge, 3, 3, iron)
    panel(0, hinge + 3, 3, 13 - hinge)
    if (upper) panel(13, 0, 3, 16)
    else {
      panel(13, 0, 3, 12)
      panel(13, 12, 3, 2, latch)
      panel(13, 14, 3, 2)
    }
  }
  panel(3, 0, 10, 3)
  panel(3, 13, 10, 3)
  if (name.startsWith('spruce_')) {
    // Planked shutters with a wrought iron strap.
    for (const y of [3, 9]) {
      panel(3, y, 3, 4, shadow, 0.5)
      panel(6, y, 4, 4)
      panel(10, y, 3, 4, shadow, 0.5)
    }
    panel(3, 7, 10, 2, iron)
  } else if (name.startsWith('acacia_')) {
    for (const y of [3, 7, 11]) panel(3, y, 10, 2)
  } else if ((!upper && !trap) || /^(dark_oak|crimson|warped|mangrove)_/.test(name)) {
    panel(3, 3, 4, 10, shadow, 0.5)
    panel(7, 3, 2, 10)
    panel(9, 3, 4, 10, shadow, 0.5)
  } else if (name.startsWith('birch_')) {
    panel(3, 3, 10, 10, 0xfff6d9, 0.5)
  } else {
    // Open lights, not painted panes: the view through them matters.
    panel(7, 3, 2, 10)
    panel(3, 7, 4, 2)
    panel(9, 7, 4, 2)
  }
  return boxes
}

function cauldron(name: string, state: string) {
  const boxes: Box[] = []
  const foot = 0x393948
  for (const x of [0, 12]) {
    for (const z of [0, 12]) {
      boxes.push(part(x, 0, z, x + 4, 3, z + 4, foot))
    }
  }
  boxes.push(part(0, 3, 0, 16, 4, 16, 0x292c3e))
  function ring(edge: number, y: number, top: number, color: number) {
    boxes.push(
      part(edge, y, edge, 16 - edge, top, 2, color),
      part(edge, y, 14, 16 - edge, top, 16 - edge, color),
      part(edge, y, 2, 2, top, 14, color),
      part(14, y, 2, 16 - edge, top, 14, color),
    )
  }
  ring(0.5, 4, 13, 0x494958)
  ring(0, 13, 16, 0x727686)
  // Before 1.17, water levels were stored on the otherwise empty cauldron.
  const lava = name === 'lava_cauldron'
  const level = lava ? 3 : Number(state.match(/level=([0-3])/)?.[1] ?? (name === 'cauldron' ? 0 : 1))
  if (level) {
    const fill = lava ? 0xff7625 : name === 'powder_snow_cauldron' ? 0xecf8ff : 0x37bed0
    boxes.push(part(2, 4, 2, 14, 6 + 3 * level, 14, fill))
  }
  return boxes
}

export function fittings(
  name: string,
  state: string,
  color: number,
): {
  boxes: Box[]
  distant?: Box[]
  connect?: Connect
} {
  if (name.endsWith('cauldron')) return { boxes: cauldron(name, state) }
  const boxes = leaf(name, state, color)
  // Legacy metadata divides the orientation and hinge between two cells.
  const upper = state.includes('half=upper')
  if (name.endsWith('_trapdoor') || (upper ? state.includes('facing=') : state.includes('hinge='))) {
    return { boxes }
  }
  const pairs = new WeakMap<Material, Box[]>()
  const connect: Connect = (at, x, y, z) => {
    const other = at(x, y + (upper ? -1 : 1), z)
    if (!other || other.name !== name) return boxes
    const cached = pairs.get(other)
    if (cached) return cached
    if (!other.state.includes(upper ? 'half=lower' : 'half=upper')) return boxes
    const joined = leaf(name, state, color, other.state)
    pairs.set(other, joined)
    return joined
  }
  return { boxes, connect }
}
