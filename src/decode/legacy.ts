import legacy from 'minecraft-data/minecraft-data/data/pc/common/legacy.json'

const states: string[] = []
for (const [key, raw] of Object.entries(legacy.blocks)) {
  const [id, meta] = key.split(':').map(Number)
  const code = (id << 4) | meta
  const start = raw.indexOf('[')
  // Numeric saves store power but not connections. The table's none/false
  // defaults are not explicit block states; leave these for the neighbours.
  if (id === 55) {
    states[code] = `minecraft:redstone_wire[power=${meta}]`
    continue
  }
  if (raw.includes('_fence[') || raw.includes('glass_pane[')) {
    states[code] = raw.slice(0, start)
    continue
  }
  // Old numeric doors split orientation across two cells. Discard only the
  // synthetic defaults so the model can pair the real metadata at draw time.
  const door = raw.includes('_door[')
  const upper = (meta & 8) !== 0
  const state =
    start < 0
      ? raw
      : raw.slice(0, start + 1) +
        raw
          .slice(start + 1, -1)
          .split(',')
          .filter((field) => {
            if (id === 132) return !/^(east|west|south|north)=/.test(field)
            if (door) return !(upper ? /^(facing|open)=/ : /^(hinge|powered)=/).test(field)
            return true
          })
          .sort()
          .join(',') +
        ']'
  states[code] = state
}

export function legacyState(id: number, meta: number): string {
  if (!Number.isInteger(id) || id < 0 || id > 4095 || !Number.isInteger(meta) || meta < 0 || meta > 15) {
    throw new RangeError(`旧版方块编号或附加值越界：${id}:${meta}`)
  }
  // WorldEdit can leave stale metadata in cells cleared to air.
  if (id === 0) return 'minecraft:air'
  return states[(id << 4) | meta] ?? `legacy:block_${id}[meta=${meta}]`
}
