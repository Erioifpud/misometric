import { ReadCache } from '../decode/cache'
import type { ChunkRef, InputFile, Scene, Section } from '../domain'
import { dimensionName, layout, metadata, orderedDimensions, overworld, type Source } from './layout'
import { chunkPosition, fileNbt, indexRegion, inferOrigin, regionNbt, slotOf } from './region'
import { sections } from './sections'

interface Region {
  file: InputFile
  directory: string
  locations: Uint32Array
}

function checkPosition({ x, z }: ChunkRef) {
  if ((x | 0) !== x || (z | 0) !== z) throw new Error('区块坐标超出有效范围')
}

function fileError(file: InputFile, cause: unknown) {
  return new Error(`${file.path}：${cause instanceof Error ? cause.message : String(cause)}`, { cause })
}

async function terrain(sources: Source[], cache: ReadCache<ChunkRef, Section[]>) {
  const chunks: ChunkRef[] = []
  const formats = new Set<string>()
  // Keep a compact sector table per region, not a path or a loader per chunk.
  const regions = new Map<string, Region[]>()
  const directories = new Set<string>()
  const external = new Map<string, InputFile>()
  const loose = new Map<string, InputFile | Section[]>()
  let error: Error | undefined

  for (const { file, format, directory, position } of sources) {
    const before = chunks.length
    let identified = format !== 'NBT'
    try {
      if (format === 'Anvil' || format === 'MCRegion') {
        directories.add(directory)
        const locations = await indexRegion(file)
        const { x, z } = position ?? (await inferOrigin(file, locations))
        checkPosition({ x: x * 32, z: z * 32 })
        const key = `${x},${z}`
        const previous = regions.get(key)
        for (let slot = 0; slot < locations.length; slot++) {
          if (!locations[slot] || previous?.some((r) => r.locations[slot])) continue
          chunks.push({ x: x * 32 + (slot & 31), z: z * 32 + (slot >> 5) })
        }
        if (chunks.length > before) {
          const region = { file, directory, locations }
          if (previous) previous.push(region)
          else regions.set(key, [region])
        }
      } else if (format === 'MCC' && directories.has(directory)) {
        // Sidecars are authoritative only when the corresponding region points at one.
        if (position) external.set(`${directory}c.${position.x}.${position.z}.mcc`, file)
      } else {
        let ref = position
        let input: InputFile | Section[] = file
        if (!ref) {
          const initial = await fileNbt(file)
          ref = chunkPosition(initial)
          if (!ref) continue // e.g. structure templates and unrelated .dat files
          identified = true
          input = sections(initial)
        }
        checkPosition(ref)
        const { x, z } = ref,
          key = `${x},${z}`
        if (
          loose.has(key) ||
          regions.get(`${Math.floor(x / 32)},${Math.floor(z / 32)}`)?.some((r) => r.locations[slotOf(x, z)])
        )
          continue
        loose.set(key, input)
        chunks.push(ref)
      }
      if (chunks.length > before) formats.add(format)
    } catch (cause) {
      // A bad file shouldn't hide the rest of a directory. Generic NBT can be a blueprint.
      if (identified) error ??= fileError(file, cause)
    }
  }

  async function read({ x, z }: ChunkRef): Promise<Section[]> {
    const slot = slotOf(x, z)
    const region = regions.get(`${Math.floor(x / 32)},${Math.floor(z / 32)}`)?.find((r) => r.locations[slot])
    if (region) {
      const { file, directory, locations } = region
      const sidecar = external.size ? external.get(`${directory}c.${x}.${z}.mcc`) : undefined
      try {
        return sections(await regionNbt(file, locations[slot], sidecar))
      } catch (cause) {
        throw fileError(file, cause)
      }
    }
    const input = loose.get(`${x},${z}`)
    if (!input) throw new Error(`未找到区块 (${x}, ${z})`)
    if (Array.isArray(input)) return input
    try {
      return sections(await fileNbt(input))
    } catch (cause) {
      throw fileError(input, cause)
    }
  }

  const load = (ref: ChunkRef) => cache.get(ref, 1, () => read(ref))
  return { chunks, load, format: [...formats].join(' / '), error }
}

export async function worlds(files: InputFile[]): Promise<Scene[]> {
  const scenes: Scene[] = []
  const cache = new ReadCache<ChunkRef, Section[]>(128, 4)
  let failure: Error | undefined
  for (const [root, world] of layout(files)) {
    if (!world.dimensions.size) continue
    const info = await metadata(world)
    const title = info?.name || root.split('/').at(-2)
    for (const [dimension, sources] of orderedDimensions(world)) {
      const { chunks, load, format, error } = await terrain(sources, cache)
      failure ??= error
      if (!chunks.length) continue
      const label = dimensionName(dimension)
      const single = dimension === overworld && sources.length === 1 && !sources[0].directory
      const name = title ? `${title} · ${label}` : single ? sources[0].file.path : label
      const spawn = info?.dimension === dimension ? info.point : undefined
      scenes.push({ name, format, chunks, load, spawn })
    }
  }
  if (!scenes.length && failure) throw failure
  return scenes
}
