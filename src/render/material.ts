import { circuit, facing, torch } from './models'
import { connections, type Connect } from './connections'
import { control, finish, piston } from './mechanisms'
import { markings, type Faces } from './faces'
import { tracks } from './tracks'
import { fittings } from './fittings'
import { panes } from './glass'

// Albedo, not a baked face colour. Shadows and edge treatments are applied in screen space.
const colors: Record<string, number> = {
  grass_block: 0x95bf58,
  moss_block: 0x83ad50,
  dirt: 0xa9714d,
  dirt_path: 0xd6a35d,
  podzol: 0x916339,
  stone: 0x93959d,
  andesite: 0x818a95,
  gravel: 0xb6aaa0,
  cobblestone: 0x9da0a2,
  stone_bricks: 0x999391,
  granite: 0xb47b69,
  diorite: 0xd8d7d3,
  tuff: 0x6d7b7b,
  deepslate: 0x576070,
  basalt: 0x475460,
  sand: 0xf4d99a,
  sandstone: 0xe6be80,
  smooth_sandstone: 0xffe9bd,
  clay: 0xaeb9c7,
  water: 0x37bed0,
  bubble_column: 0x75dcec,
  ice: 0x8be5ec,
  snow: 0xf6fbff,
  powder_snow: 0xf4f6fa,
  lava: 0xff7631,
  glowstone: 0xffc34e,
  sea_lantern: 0xfff9ce,
  lantern: 0xffb637,
  torch: 0xffb637,
  spruce_leaves: 0x25715a,
  oak_leaves: 0x479553,
  birch_leaves: 0x7db848,
  cherry_leaves: 0xffadbf,
  azalea_leaves: 0x69a649,
  flowering_azalea_leaves: 0xaf9b8f,
  dark_oak_leaves: 0x316541,
  mangrove_leaves: 0x568442,
  jungle_leaves: 0x699938,
  pale_oak_leaves: 0xa5aba2,
  oak_planks: 0xd4995c,
  spruce_planks: 0x995c35,
  dark_oak_log: 0x603b2c,
  spruce_log: 0x734731,
  bricks: 0xd35431,
  red_terracotta: 0xb84227,
  orange_terracotta: 0xe56f34,
  terracotta: 0xb66043,
  dandelion: 0xffd82b,
  poppy: 0xf14736,
  oxeye_daisy: 0xfff9d4,
  pink_tulip: 0xff89b9,
  lily_pad: 0x60a448,
  short_grass: 0x75aa40,
  pumpkin: 0xf89429,
  melon: 0x9aaa39,
  hay_block: 0xefbc39,
  netherrack: 0x813c42,
  end_stone: 0xf3edb9,
  bedrock: 0x494958,
  obsidian: 0x352947,
  nether_portal: 0x973add,
  soul_sand: 0x735244,
  magma_block: 0xc04e25,
  emerald_block: 0x36d180,
  diamond_block: 0x71e4e0,
  gold_block: 0xffcd40,
  copper_block: 0xcf7547,
  lapis_block: 0x305eba,
  amethyst_block: 0xa878d4,
  moss_carpet: 0x8dbb56,
  glass: 0xb9e0eb,
  tinted_glass: 0x5e587a,
  slime_block: 0x79db53,
  honey_block: 0xffac23,
  target: 0xf7e4cf,
  dispenser: 0x93959d,
  dropper: 0x93959d,
  observer: 0x93959d,
}
const dyes: Record<string, number> = {
  white: 0xf5f4ee,
  orange: 0xf28327,
  magenta: 0xd155bd,
  light_blue: 0x56b5e7,
  yellow: 0xffcc31,
  lime: 0x85c733,
  pink: 0xf298b3,
  light_gray: 0xb1b0a9,
  gray: 0x53555b,
  cyan: 0x2297a0,
  purple: 0x9040c4,
  blue: 0x404fa7,
  brown: 0x895432,
  green: 0x678833,
  red: 0xc73736,
  black: 0x2b2c34,
}
const family: [RegExp, number][] = [
  [/torch|lantern|campfire|shroomlight|froglight/, 0xffbc52],
  [/glass|ice|bubble_column/, 0xa4d9eb],
  [/grass|fern|vine|lily|moss|cactus|wheat|kelp|sugar_cane|bamboo|sapling|leaves/, 0x79a941],
  [/coral|flower|tulip|rose|azalea|lilac|allium/, 0xf493ae],
  [/quartz|calcite|snow|iron|bone/, 0xeeeae1],
  [/nether_brick|crimson/, 0x752e3a],
  [/brick(?!.*stone)/, 0xbb6548],
  [/deepslate|blackstone|coal|sculk/, 0x444957],
  [/sand|end_stone/, 0xead193],
  [/redstone|tnt/, 0xc73931],
  [/stone|cobble|ore|furnace|dispenser/, 0x98989d],
  [/dirt|mud|farmland|root/, 0x906344],
  [/oxidized|warped|prismarine/, 0x45a397],
  [/copper|acacia/, 0xc97345],
  [/cherry/, 0xf0c4b8],
  [/birch/, 0xead398],
  [/spruce|dark_oak|log|wood/, 0x805033],
  [/oak|plank|chest|barrel|fence|door|ladder|crafting|sign|jungle|bookshelf|rail/, 0xc89157],
]
// Local bounds and optional colour. For a tilted post the horizontal bounds
// describe its top; lean is the horizontal displacement from foot to top.
export type Box = [
  x0: number,
  y0: number,
  z0: number,
  x1: number,
  y1: number,
  z1: number,
  color?: number,
  lean?: [number, number],
  slope?: [number, number], // height gradient along X/Z; y0 and y1 are measured at the low end
]
export interface Material {
  name: string
  state: string
  faces?: Faces
  opacity?: number
  color: number
  side: number
  boxes?: Box[]
  distant?: Box[]
  connect?: Connect
  ports: number
  glow: boolean
}
const cache = new Map<string, Material>()
export function material(state: string): Material | undefined {
  const cached = cache.get(state)
  if (cached) return cached
  const name = state.slice(state.indexOf(':') + 1).split('[', 1)[0]
  if (/^(?:air|cave_air|void_air|structure_void|light|barrier)$/.test(name)) return
  const dye =
    /^(light_blue|light_gray|[a-z]+)_(?:concrete|glazed|stained|terracotta|wool|carpet|bed|candle|banner|shulker)/.exec(
      name,
    )
  let color =
    colors[name] ?? (dye && dyes[dye[1]]) ?? family.find(([rule]) => rule.test(name))?.[1] ?? 0xafa3a1
  let boxes: Box[] | undefined
  let distant: Box[] | undefined
  let connect: Connect | undefined
  let ports = 0
  let faces: Faces | undefined
  let opacity: number | undefined
  let glow = /lantern|glowstone|lava|torch|light$/.test(name) && !state.includes('lit=false')
  if (name.endsWith('_pressure_plate') || name.endsWith('_button') || name === 'lever') {
    color = finish(name, color)
    boxes = control(name, state)
  } else if (
    name === 'redstone_lamp' ||
    name === 'target' ||
    name === 'observer' ||
    name === 'dispenser' ||
    name === 'dropper'
  ) {
    if (name === 'redstone_lamp') {
      glow = state.includes('lit=true')
      color = glow ? 0xb45922 : 0x4a3031
    }
    faces = markings(name, state)
  } else if (
    name === 'piston' ||
    name === 'sticky_piston' ||
    name === 'piston_head' ||
    name === 'moving_piston'
  ) {
    boxes = piston(name, state)
  } else if (name === 'tripwire' || name === 'tripwire_hook' || name === 'rail' || name.endsWith('_rail')) {
    ;({ boxes, connect, distant } = tracks(name, state))
  } else if (name.endsWith('_door') || name.endsWith('_trapdoor') || name.endsWith('cauldron')) {
    color = finish(name, color)
    ;({ boxes, connect, distant } = fittings(name, state, color))
    glow = false
  } else if (
    name === 'slime_block' ||
    name === 'honey_block' ||
    name.endsWith('glass') ||
    name.endsWith('glass_pane')
  ) {
    opacity =
      name === 'slime_block'
        ? 130
        : name === 'honey_block'
          ? 154
          : name === 'tinted_glass'
            ? 145
            : name.includes('stained')
              ? 98
              : 56
    if (name.endsWith('glass_pane')) ({ boxes, connect } = panes(state))
    else boxes = [[0, 0, 0, 1, 1, 1]]
  } else if (name.endsWith('_slab') && !state.includes('type=double')) {
    const b = state.includes('type=top') ? 0.5 : 0
    boxes = [[0, b, 0, 1, b + 0.5, 1]]
  } else if (name.endsWith('_stairs')) {
    const b = state.includes('half=top') ? 0.5 : 0
    const x = state.includes('east') ? 0.5 : 0,
      z = state.includes('south') ? 0.5 : 0
    const step: Box = [
      x,
      0.5 - b,
      z,
      state.includes('west') ? 0.5 : 1,
      1 - b,
      state.includes('north') ? 0.5 : 1,
    ]
    const base: Box = [0, b, 0, 1, b + 0.5, 1]
    boxes = b ? [step, base] : [base, step]
  } else if (name === 'repeater' || name === 'comparator') {
    const direction = facing(state)
    ports = direction[0] ? 3 : 12
    ;({ boxes, distant } = circuit(state, name === 'comparator', direction))
  } else if (name === 'redstone_wire' || name.endsWith('_fence')) {
    const wire = name === 'redstone_wire'
    if (wire) color = state.includes('power=0') ? 0x8b3431 : 0xe44030
    ;({ boxes, connect } = connections(state, wire))
  } else if (/carpet|^snow$|lily_pad/.test(name)) {
    boxes = [[0, 0, 0, 1, Number(state.match(/layers=(\d)/)?.[1] ?? 1) / 8, 1]]
  } else if (name.endsWith('torch')) {
    boxes = torch(state, name)
  } else if (/^lantern$|end_rod|candle/.test(name)) {
    boxes = [[0.27, 0, 0.27, 0.73, 0.72, 0.73]]
  } else if (/_wall$|iron_bars/.test(name)) {
    boxes = [[0.32, 0, 0.32, 0.68, 1, 0.68]]
    for (const v of [0.25, 0.71]) {
      if (!state.includes('west=false') || !state.includes('east=false'))
        boxes.push([
          state.includes('west=false') ? 0.4 : 0,
          v,
          0.41,
          state.includes('east=false') ? 0.6 : 1,
          v + 0.19,
          0.59,
        ])
      if (!state.includes('north=false') || !state.includes('south=false'))
        boxes.push([
          0.41,
          v,
          state.includes('north=false') ? 0.4 : 0,
          0.59,
          v + 0.19,
          state.includes('south=false') ? 0.6 : 1,
        ])
    }
  } else if (/dandelion|poppy|daisy|tulip|flower|orchid|allium|short_grass|^grass$|fern|sapling/.test(name)) {
    boxes = [
      [0.42, 0, 0.42, 0.58, 0.62, 0.58, 0x619432],
      [0.24, 0.52, 0.24, 0.76, 0.96, 0.76],
    ]
  }
  if (
    /^(?:redstone_(?:wire|(?:wall_)?torch|block)|lever|tripwire_hook|daylight_detector|target)$/.test(name) ||
    /_button$|pressure_plate$/.test(name)
  )
    ports = 15
  const block = {
    name,
    state,
    opacity,
    faces,
    color,
    side: /^(grass_block|dirt_path|podzol)$/.test(name) ? colors.dirt : color,
    boxes,
    distant,
    connect,
    ports,
    glow,
  }
  cache.set(state, block)
  return block
}
