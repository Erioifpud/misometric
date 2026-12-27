import type { ChunkRef, InputFile, Point } from '../domain'
import { fileNbt } from './region'
import { compound } from './tags'

export const overworld = 'minecraft:overworld'
const vanilla = [overworld, 'minecraft:the_nether', 'minecraft:the_end']
const labels = ['主世界', '下界', '末地']
export const dimensionName = (id: string) => labels[vanilla.indexOf(id)] ?? id
const rank = new Map(vanilla.map((id, i) => [id, i]))

const priority = { Anvil: 0, MCRegion: 1, Alpha: 2, MCC: 3, NBT: 4 }
export interface Source {
  file: InputFile
  directory: string
  format: keyof typeof priority
  modern: boolean
  position?: ChunkRef
}

interface World {
  level?: InputFile
  backup?: InputFile
  dimensions: Map<string, Source[]>
}

export function layout(files: InputFile[]) {
  const worlds = new Map<string, World>()
  function world(root: string): World {
    let item = worlds.get(root)
    if (!item) worlds.set(root, (item = { dimensions: new Map() }))
    return item
  }
  for (const file of files) {
    const path = file.path.replaceAll('\\', '/').replace(/^(?:\.\/)+/, '')
    if (/(?:^|\/)(?:__MACOSX\/|\._|\.\.(?:$|\/))|\0/.test(path)) continue
    const split = path.lastIndexOf('/') + 1
    const name = path.slice(split),
      directory = path.slice(0, split)
    if (/^level\.dat(?:_old)?$/i.test(name)) {
      world(directory)[/_old$/i.test(name) ? 'backup' : 'level'] = file
      continue
    }
    if (/(?:^|\/)(?:entities|poi|playerdata|players|data)\/$/i.test(directory)) continue
    const region = /^r\.(-?\d+)\.(-?\d+)\.mc[ra]$/i.exec(name)
    const alpha = /^c\.(-?[a-z0-9]+)\.(-?[a-z0-9]+)\.dat$/i.exec(name)
    const external = /^c\.(-?\d+)\.(-?\d+)\.mcc$/i.exec(name)
    const standalone = files.length === 1 || !directory
    let format: Source['format']
    if (region || (standalone && /\.mc[ra]$/i.test(name)))
      format = /\.mca$/i.test(name) ? 'Anvil' : 'MCRegion'
    else if (alpha) format = 'Alpha'
    else if (external || (standalone && /\.mcc$/i.test(name))) format = 'MCC'
    else if (standalone && /\.(?:dat|nbt)$/i.test(name)) format = 'NBT'
    else continue

    const coords = region ?? alpha ?? external
    const base = alpha ? 36 : 10
    const position = coords ? { x: parseInt(coords[1], base), z: parseInt(coords[2], base) } : undefined
    let parent = directory.replace(/(^|\/)region\/$/i, '$1')
    // Alpha shards by the low six bits of each coordinate, encoded in base 36.
    if (alpha && position) {
      const shard = `${(position.x & 63).toString(36)}/${(position.z & 63).toString(36)}/`
      if (parent === shard || parent.endsWith('/' + shard)) parent = parent.slice(0, -shard.length)
    }
    const modern = /(?:^|\/)dimensions\/([^/]+)\/(.+)\/$/.exec(parent)
    const legacy = /(?:^|\/)DIM(-?\d+)\/$/i.exec(parent)
    let dimension = overworld
    if (modern) dimension = `${modern[1]}:${modern[2]}`
    else if (legacy) {
      const id = Number(legacy[1])
      dimension = id === -1 ? vanilla[1] : id === 1 ? vanilla[2] : id === 0 ? overworld : `DIM${id}`
    }
    const match = modern ?? legacy
    const root = match ? parent.slice(0, match.index ? match.index + 1 : 0) : parent
    const { dimensions } = world(root)
    let sources = dimensions.get(dimension)
    if (!sources) dimensions.set(dimension, (sources = []))
    sources.push({ file, directory, format, position, modern: !!modern })
  }
  return [...worlds].sort(([a], [b]) => a.localeCompare(b))
}

export function orderedDimensions(world: World) {
  const dimensions = [...world.dimensions].sort(
    ([a], [b]) => (rank.get(a) ?? vanilla.length) - (rank.get(b) ?? vanilla.length) || a.localeCompare(b),
  )
  for (const [, sources] of dimensions) {
    // Resolve partial migrations one chunk at a time: prefer Anvil, then the newer path.
    sources.sort(
      (a, b) =>
        priority[a.format] - priority[b.format] ||
        Number(b.modern) - Number(a.modern) ||
        a.file.path.localeCompare(b.file.path),
    )
  }
  return dimensions
}

function position(value: unknown): Point | undefined {
  if (!(value instanceof Int32Array || Array.isArray(value)) || value.length !== 3) return
  const [x, y, z] = Array.from(value, (n) => (n instanceof Number ? n.valueOf() : n))
  if (Number.isSafeInteger(x) && Number.isSafeInteger(y) && Number.isSafeInteger(z)) return { x, y, z }
}

export async function metadata(world: World) {
  for (const file of [world.level, world.backup]) {
    if (!file) continue
    try {
      const { Data } = await fileNbt(file)
      if (!compound(Data)) continue
      const name = typeof Data.LevelName === 'string' ? Data.LevelName.trim() : undefined
      const spawn = compound(Data.spawn) ? Data.spawn : undefined
      const point = position(spawn?.pos) ?? position([Data.SpawnX, Data.SpawnY, Data.SpawnZ])
      let dimension = typeof spawn?.dimension === 'string' ? spawn.dimension : overworld
      if (!dimension.includes(':')) dimension = `minecraft:${dimension}`
      return { name, point, dimension }
    } catch {
      // Damaged optional metadata must not invalidate intact terrain.
    }
  }
}
