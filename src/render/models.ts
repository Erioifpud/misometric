import type { Box } from './material'

type Direction = [number, number]
export function facing(state: string): Direction {
  if (state.includes('facing=east')) return [1, 0]
  if (state.includes('facing=west')) return [-1, 0]
  if (state.includes('facing=south')) return [0, 1]
  return [0, -1]
}

export function circuit(state: string, comparator: boolean, [dx, dz]: Direction) {
  const boxes: Box[] = [[0, 0, 0, 1, 0.125, 1, comparator ? 0xccc9bf : 0xe0dcd1]]
  // Diode block states face the input. Negative offsets point to the output.
  function part(
    t: number,
    lateral: number,
    length: number,
    width: number,
    y: number,
    top: number,
    color: number,
  ) {
    const x = 0.5 + dx * t - dz * lateral,
      z = 0.5 + dz * t + dx * lateral
    const w = (dx ? length : width) / 2,
      d = (dx ? width : length) / 2
    boxes.push([x - w, y, z - d, x + w, top, z + d, color])
  }
  const track = 0x907c70
  part(0, 0, 0.8, 0.085, 0.125, 0.14, track)
  if (comparator) part(0.23, 0, 0.085, 0.54, 0.125, 0.14, track)
  const distant = boxes.slice()
  const powered = state.includes('powered=true')
  function lamp(t: number, lateral: number, size: number, lit: boolean) {
    part(t, lateral, size, size, 0.14, 0.14 + size * 0.65, lit ? 0xee5441 : 0x883c42)
  }
  lamp(-0.28, 0, 0.18, comparator ? state.includes('mode=subtract') : powered)
  if (comparator) {
    lamp(0.23, -0.22, 0.15, powered)
    lamp(0.23, 0.22, 0.15, powered)
  } else {
    const delay = Number(state.match(/delay=([1-4])/)?.[1] ?? 1)
    lamp(0.06 + (delay - 1) * 0.09, 0, 0.15, powered)
  }
  return { boxes, distant }
}

export function torch(state: string, name: string) {
  const boxes: Box[] = []
  const wall = name.includes('wall_torch')
  const [dx, dz] = facing(state)
  const offset = wall ? 0.15 : 0
  const x = 0.5 - dx * offset,
    z = 0.5 - dz * offset
  const y = wall ? 0.64 : 0.5
  function part(base: number, top: number, radius: number, color: number, lean?: Direction) {
    boxes.push([x - radius, base, z - radius, x + radius, top, z + radius, color, lean])
  }
  part(wall ? 0.2 : 0, y + 0.02, 0.07, 0x996339, wall ? [dx * 0.3, dz * 0.3] : undefined)
  const red = name.startsWith('redstone'),
    soul = name.startsWith('soul')
  if (state.includes('lit=false')) part(y, y + 0.12, 0.09, 0x603635)
  else {
    part(y, y + 0.125, 0.1, red ? 0xd53b2d : soul ? 0x23b7cc : 0xf58a28)
    part(y + 0.125, y + 0.2, 0.065, red ? 0xff9471 : soul ? 0x9efffc : 0xffef94)
  }
  return boxes
}
