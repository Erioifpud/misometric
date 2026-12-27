import type { Box } from './material'
import { facing } from './models'
import { orient, part } from './parts'

const finishes: Record<string, number> = {
  stone: 0x999ca4,
  polished_blackstone: 0x554f62,
  heavy_weighted: 0xd3dce1,
  light_weighted: 0xffcc49,
  oak: 0xdca564,
  spruce: 0x965f39,
  dark_oak: 0x694027,
  birch: 0xf1d59d,
  acacia: 0xd87549,
  cherry: 0xf2b7ae,
  jungle: 0xbf8054,
  mangrove: 0x993e35,
  pale_oak: 0xd8d4c9,
  bamboo: 0xe3c750,
  crimson: 0x97415e,
  warped: 0x318a87,
  iron: 0xc3cbd2,
  copper: 0xcc7956,
  exposed_copper: 0xb08669,
  weathered_copper: 0x70a58a,
  oxidized_copper: 0x48a28d,
}
export function finish(name: string, fallback: number) {
  const kind = name.replace(/^waxed_/, '').replace(/_(?:pressure_plate|button|door|trapdoor)$/, '')
  return finishes[kind] ?? fallback
}

export function control(name: string, state: string) {
  const on = state.includes('powered=true') || /power=[1-9]/.test(state)
  if (name.endsWith('_pressure_plate')) return [part(1, 0, 1, 15, on ? 0.5 : 1, 15)]
  const ceiling = state.includes('face=ceiling'),
    wall = state.includes('face=wall')
  const face = wall ? (state.match(/facing=(\w+)/)?.[1] ?? 'north') : ceiling ? 'down' : 'up'
  if (name.endsWith('_button')) return [orient(part(5, 5, 0, 11, 11, on ? 1 : 2), face)]

  const [dx, dz] = facing(state)
  const support = part(5, 4, 0, 11, 12, 3, 0x777982)
  const hinge = part(5.5, 6, 3, 10.5, 10, 5, 0x484850)
  const boxes: Box[] = [orient(support, face), orient(hinge, face)]
  // A wall lever pivots vertically; on the floor/ceiling the throw follows facing.
  const reach = wall ? 6 : on ? 5 : -5
  const x = 8 + dx * (wall ? -4 : 0),
    z = 8 + dz * (wall ? -4 : 0),
    y = wall ? 8 : ceiling ? 12 : 4
  const endX = x + dx * reach,
    endZ = z + dz * reach,
    endY = wall ? (on ? 3 : 13) : ceiling ? 4 : 12
  const [x0, y0, z0, x1, y1, z1] = y < endY ? [x, y, z, endX, endY, endZ] : [endX, endY, endZ, x, y, z]
  const shaft = part(x1 - 1.15, y0, z1 - 1.15, x1 + 1.15, y1, z1 + 1.15, 0xb77741)
  shaft[7] = [(x1 - x0) / 16, (z1 - z0) / 16]
  boxes.push(
    shaft,
    part(endX - 1.6, endY - 1.6, endZ - 1.6, endX + 1.6, endY + 1.6, endZ + 1.6, on ? 0xe75b38 : 0x513731),
  )
  return boxes
}

export function piston(name: string, state: string) {
  const face = state.match(/facing=(\w+)/)?.[1] ?? 'north'
  const sticky = name === 'sticky_piston' || state.includes('type=sticky')
  const head = name === 'piston_head' || name === 'moving_piston'
  const extended = state.includes('extended=true')
  const parts: Box[] = []
  if (!head) {
    parts.push(
      part(0, 0, 0, 16, 16, 9, 0x87868b),
      part(0, 0, 9, 16, 16, 11, 0x50545e),
      part(0, 0, 11, 16, 16, 12, 0xadaaa0),
    )
    if (extended) {
      parts.push(part(4, 4, 12, 12, 12, 13, 0x4e4341), part(6, 6, 13, 10, 10, 16, 0xbc8044))
    }
  } else {
    // The final quarter of the rod is inside the recessed base, not a third cell.
    parts.push(part(6, 6, state.includes('short=true') ? 4 : 0, 10, 10, 12, 0xc48b51))
  }
  if (head || !extended) {
    parts.push(part(0, 0, 12, 16, 16, 13, 0x885634), part(0, 0, 13, 16, 16, 15, 0xd79a55))
    const surface = sticky ? 0x96ce61 : 0xe4b975
    parts.push(part(2, 0, 15, 14, 16, 16, surface))
    for (const x of [0, 14]) {
      parts.push(part(x, 2, 15, x + 2, 14, 16, surface))
      for (const y of [0, 14]) parts.push(part(x, y, 15, x + 2, y + 2, 16, 0x666772))
    }
  }
  return parts.map((box) => orient(box, face))
}
