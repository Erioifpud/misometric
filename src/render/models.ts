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
  function part(t: number, lateral: number, length: number, width: number, y: number, top: number, color: number) {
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
  function pin(t: number, lateral: number, size: number, lit: boolean) {
    const y = 0.14 + size * 0.75
    part(t, lateral, 0.065, 0.065, 0.14, y, 0x75533d)
    part(t, lateral, size, size, y, y + size * 0.65, lit ? 0xdb604b : 0x884441)
  }
  pin(-0.28, 0, 0.14, comparator ? state.includes('mode=subtract') : powered)
  if (comparator) {
    pin(0.23, -0.22, 0.095, powered)
    pin(0.23, 0.22, 0.095, powered)
  } else {
    const delay = Number(state.match(/delay=([1-4])/)?.[1] ?? 1)
    pin(0.06 + (delay - 1) * 0.09, 0, 0.095, powered)
  }
  return { boxes, distant }
}

export function torch(state: string, name: string) {
  const boxes: Box[] = []
  const wall = name.includes('wall_torch')
  const [dx, dz] = facing(state)
  function part(offset: number, y: number, top: number, radius: number, color: number) {
    const x = 0.5 - dx * offset,
      z = 0.5 - dz * offset
    boxes.push([x - radius, y, z - radius, x + radius, top, z + radius, color])
  }
  if (wall) {
    // Step the shaft out from the support face towards the flame.
    for (let i = 0; i < 4; i++) part(0.43 - i * 0.08, 0.2 + i * 0.1, 0.36 + i * 0.1, 0.07, 0x996339)
  } else part(0, 0, 0.52, 0.07, 0x996339)
  const offset = wall ? 0.15 : 0,
    y = wall ? 0.64 : 0.5
  const red = name.startsWith('redstone'),
    soul = name.startsWith('soul')
  if (state.includes('lit=false')) part(offset, y, y + 0.12, 0.09, 0x603635)
  else {
    part(offset, y, y + 0.125, 0.1, red ? 0xd53b2d : soul ? 0x23b7cc : 0xf58a28)
    part(offset, y + 0.125, y + 0.2, 0.065, red ? 0xff9471 : soul ? 0x9efffc : 0xffef94)
  }
  return boxes
}
