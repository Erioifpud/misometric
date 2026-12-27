// Small, original face motifs in local 16×16 coordinates. (0,0) is top left
// when looking straight at the face. Nothing is stamped onto the other sides.
export interface Mark {
  x: number
  y: number
  w: number
  h: number
  color: number
}
export interface Faces {
  all?: Mark[]
  front?: Mark[]
  back?: Mark[]
  facing?: string
}

export function markings(name: string, state: string): Faces {
  const marks: Mark[] = []
  const rect = (x: number, y: number, w: number, h: number, color: number) =>
    marks.push({ x, y, w, h, color })
  if (name === 'target') {
    for (const inset of [1, 3, 5, 6]) {
      const size = 16 - 2 * inset
      const color = inset === 1 || inset === 5 ? 0xd44337 : 0xffecd5
      rect(inset, inset, size, size, color)
    }
    rect(7, 7, 2, 2, 0xb92e31)
    return { all: marks }
  }
  if (name === 'redstone_lamp') {
    const lit = state.includes('lit=true')
    for (const x of [1, 9])
      for (const y of [1, 9]) {
        rect(x, y, 6, 6, lit ? 0xf58428 : 0x874530)
        rect(x + 1, y + 1, 4, 4, lit ? 0xffdd68 : 0xa85b34)
        rect(x + 1, y + 1, 2, 2, lit ? 0xfff1ab : 0xc47746)
      }
    rect(6, 6, 4, 4, lit ? 0xffb43c : 0x613329)
    return { all: marks }
  }
  const facing = state.match(/facing=(\w+)/)?.[1] ?? 'north'
  const dark = 0x343341,
    rim = 0x636673
  rect(1, 1, 14, 14, 0xb3b2b2)
  rect(2, 2, 12, 1, 0xd1d1cd)
  if (name === 'observer') {
    for (const x of [3, 10]) {
      rect(x, 5, 3, 4, dark)
      rect(x, 5, 1, 1, 0xffd68d)
    }
    rect(5, 11, 6, 1, rim)
    const powered = state.includes('powered=true')
    return {
      facing,
      front: marks,
      back: [
        { x: 5, y: 5, w: 6, h: 6, color: dark },
        { x: 6, y: 6, w: 4, h: 4, color: powered ? 0xff4029 : 0x973433 },
        { x: 7, y: 6, w: 2, h: 1, color: powered ? 0xffce7f : 0xb55445 },
      ],
    }
  }
  const port = state.includes('triggered=true') ? 0x9a462d : dark
  if (name === 'dropper') {
    rect(3, 5, 10, 5, rim)
    rect(4, 6, 8, 3, port)
    rect(6, 9, 4, 3, port)
    rect(7, 12, 2, 1, rim)
  } else {
    rect(4, 3, 8, 10, rim)
    rect(3, 4, 10, 8, rim)
    rect(6, 4, 4, 8, port)
    rect(4, 6, 8, 4, port)
    rect(5, 5, 6, 6, port)
    rect(6, 10, 4, 1, 0x575562)
  }
  return { facing, front: marks }
}
