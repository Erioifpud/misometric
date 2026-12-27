import legacy from 'minecraft-data/minecraft-data/data/pc/common/legacy.json'

const states: string[] = []
for (const [key, raw] of Object.entries(legacy.blocks)) {
  const [id, meta] = key.split(':').map(Number)
  const code = (id << 4) | meta
  const start = raw.indexOf('[')
  const state =
    start < 0
      ? raw
      : raw.slice(0, start + 1) +
        raw
          .slice(start + 1, -1)
          .split(',')
          .sort()
          .join(',') +
        ']'
  states[code] = state
}

export function legacyState(id: number, meta: number): string {
  if (!Number.isInteger(id) || id < 0 || id > 4095 || !Number.isInteger(meta) || meta < 0 || meta > 15) {
    throw new RangeError(`旧版方块编号或附加值越界：${id}:${meta}`)
  }
  return states[(id << 4) | meta] ?? `legacy:block_${id}[meta=${meta}]`
}
