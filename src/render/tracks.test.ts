import { expect, it } from 'vitest'
import { material, type Box } from './material'
import { tracks } from './tracks'

const directions = ['west', 'east', 'north', 'south']

// Sample the contact profile on one block boundary, in sixteenths of a block.
function edge(boxes: Box[], side: string) {
  const axis = side === 'west' || side === 'east' ? 0 : 2
  const low = side === 'west' || side === 'north'
  return boxes
    .filter((b) => (low ? b[axis] === 0 : b[axis + 3] === 1))
    .map(([x, y, z, a, b, c, , , slope]) => {
      const rise = Math.max(0, (low ? -1 : 1) * (slope?.[axis === 0 ? 0 : 1] ?? 0))
      return [(axis ? x : z) * 16, (axis ? a : c) * 16, (y + rise) * 16, (b + rise) * 16]
    })
    .sort(([a], [b]) => a - b)
}

it.each(['north_east', 'north_west', 'south_east', 'south_west'])(
  '%s 弯道两端与直轨对齐，内外轨分离',
  (shape) => {
    const { boxes } = tracks('rail', `rail[shape=${shape}]`)
    const straight = edge(tracks('rail', 'rail[shape=north_south]').boxes, 'south')
    expect(straight.map(([a, b]) => [a, b])).toEqual([
      [2, 4],
      [12, 14],
    ])
    for (const side of directions) expect(edge(boxes, side)).toEqual(shape.includes(side) ? straight : [])
    const across = (t: number) => {
      const x = (shape.endsWith('east') ? 16 - t : t) / 16
      const z = (shape.startsWith('south') ? 16 - t : t) / 16
      return boxes.some(([a, y, b, c, , d]) => y > 0 && a <= x && x < c && b <= z && z < d)
    }
    expect([2.5, 5.5, 9.5].map(across)).toEqual([true, false, true])
  },
)

it.each(directions)('坡道只向 %s 升高，轨面及供电部件不越界', (side) => {
  for (const name of ['rail', 'powered_rail', 'detector_rail', 'activator_rail']) {
    const { boxes } = tracks(name, `${name}[shape=ascending_${side},powered=true]`)
    for (const [x, y, z, a, b, c, , , slope] of boxes) {
      const [gx, gz] = slope!
      const maxY = b + Math.max(gx * a, gx * (x - 1), gz * c, gz * (z - 1))
      expect(x >= 0 && x < a && a <= 1 && y >= 0 && y < b && maxY <= 1 && z >= 0 && z < c && c <= 1).toBe(
        true,
      )
    }
    const opposite = directions[directions.indexOf(side) ^ 1]
    expect(Math.max(...edge(boxes, side).map((b) => b[3]))).toBe(16)
    expect(Math.max(...edge(boxes, opposite).map((b) => b[3]))).toBeLessThan(2)
  }
})

it('旧绊线只连接同层绊线及朝向自己的钩，附着后与钩在边界等高', () => {
  const wire = tracks('tripwire', 'tripwire[attached=true]')
  const hook = material('minecraft:tripwire_hook[attached=true,facing=west]')
  const boxes = wire.connect!(
    (x, y, z) => {
      if (y !== -22) return
      if (x === 16 || x === 14) return hook
      if (z === -1) return material('minecraft:tripwire[attached=true]')
    },
    15,
    -22,
    0,
  )
  expect(edge(boxes, 'west')).toEqual([])
  expect(edge(boxes, 'south')).toEqual([])
  expect(edge(boxes, 'north')).toEqual(edge(boxes, 'east'))
  expect(edge(boxes, 'east')).toHaveLength(1)
  expect(edge(boxes, 'east')).toEqual(edge(hook!.boxes!, 'west'))
})

it('现代绊线保留存档的连接方向；未附着的钩仅在正前方有线时垂线', () => {
  const state = 'minecraft:tripwire[attached=false,north=true,south=false,east=false,west=false]'
  const wire = tracks('tripwire', state)
  expect(directions.filter((side) => edge(wire.boxes, side).length)).toEqual(['north'])
  const hook = tracks('tripwire_hook', 'tripwire_hook[facing=south,attached=false]')
  const loose = hook.connect!(() => undefined, 0, 0, 0)
  const linked = hook.connect!((x, y, z) => (z === 1 && !x && !y ? material(state) : undefined), 0, 0, 0)
  expect(edge(loose, 'south')).toEqual([])
  expect(edge(linked, 'south')).toEqual(edge(wire.boxes, 'north'))
})
