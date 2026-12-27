import type { ChunkRef, Point, Scene, Section } from '../domain'

interface Box {
  min: Point
  max: Point
  volume: number
}
interface Slice {
  indices: Uint16Array
  ids: Map<string, number>
}
const air = 'minecraft:air'

// Stream cells directly into occupied sections. An enclosing box can span large
// gaps between Litematica regions, and the source palette can exceed 16 bits.
export class Builder {
  private columns = new Map<number, Map<number, Map<number, Slice>>>()
  private bounds?: NonNullable<Scene['bounds']>
  private volume = 0
  private sections = 0
  private entries = 0

  region(min: Point, size: Point): Box {
    if (size.x <= 0 || size.y <= 0 || size.z <= 0) throw new Error('蓝图尺寸必须为正数')
    const volume = size.x * size.y * size.z
    this.volume += volume
    if (this.volume > 128 * 1024 * 1024) throw new Error('蓝图总体积超过安全上限')
    const max = { x: min.x + size.x - 1, y: min.y + size.y - 1, z: min.z + size.z - 1 }
    this.bounds ??= { min: { ...min }, max: { ...max } }
    for (const axis of ['x', 'y', 'z'] as const) {
      if (min[axis] < -2147483648 || max[axis] > 2147483647) throw new Error('蓝图坐标超出 32 位整数范围')
      this.bounds.min[axis] = Math.min(this.bounds.min[axis], min[axis])
      this.bounds.max[axis] = Math.max(this.bounds.max[axis], max[axis])
    }
    return { min, max, volume }
  }

  fill({ min, max }: Box, read: (index: number) => string | undefined) {
    let i = 0
    for (let y = min.y; y <= max.y; y++) {
      for (let z = min.z; z <= max.z; z++) {
        for (let x = min.x; x <= max.x; x++) this.set(x, y, z, read(i++))
      }
    }
  }

  set(x: number, y: number, z: number, state: string | undefined) {
    if (state === undefined) throw new Error(`坐标 (${x}, ${y}, ${z}) 的索引超出调色板`)
    const cx = x >> 4,
      cz = z >> 4,
      cy = y >> 4
    let row = this.columns.get(cx)
    let column = row?.get(cz)
    let section = column?.get(cy)
    const offset = ((y & 15) << 8) | ((z & 15) << 4) | (x & 15)
    if (state === air || state === 'minecraft:cave_air' || state === 'minecraft:void_air') {
      // Later regions replace earlier cells, including with air.
      if (section) section.indices[offset] = 0
      return
    }
    if (!section) {
      // A thin or sparse input can cost far more than its encoded volume.
      if (++this.sections > 16384) throw new Error('蓝图区段索引超过 128 MiB 安全上限')
      if (!row) this.columns.set(cx, (row = new Map()))
      if (!column) row.set(cz, (column = new Map()))
      section = { indices: new Uint16Array(4096), ids: new Map([[air, 0]]) }
      column.set(cy, section)
    }
    let id = section.ids.get(state)
    if (id === undefined) {
      id = section.ids.size
      if (id > 65535 || ++this.entries > 1_048_576) throw new Error('蓝图区段调色板超过安全上限')
      section.ids.set(state, id)
    }
    section.indices[offset] = id
  }

  scene(name: string, format: string): Scene {
    if (!this.bounds) throw new Error('蓝图缺少区域')
    const chunks = new Map<ChunkRef, Section[]>()
    for (const [x, row] of this.columns)
      for (const [z, column] of row) {
        const sections: Section[] = []
        for (const [y, { ids, indices }] of column) {
          const first = indices[0]
          if (indices.every((id) => id === first)) {
            if (!first) continue
            for (const [state, id] of ids) {
              if (id === first) {
                sections.push({ y, palette: [state] })
                break
              }
            }
          } else {
            sections.push({ y, palette: Array.from(ids.keys()), indices })
          }
        }
        if (sections.length)
          chunks.set(
            { x, z },
            sections.sort((a, b) => a.y - b.y),
          )
      }
    return {
      name,
      format,
      bounds: this.bounds,
      chunks: Array.from(chunks.keys()),
      async load(ref) {
        const sections = chunks.get(ref)
        if (!sections) throw new Error('蓝图中不存在此区块')
        return sections
      },
    }
  }
}
