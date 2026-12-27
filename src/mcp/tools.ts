import { maxUnit } from '../render/view'
import type { Graphics } from '../render/graphics'

export const angles = ['SE', 'SW', 'NW', 'NE']
export const lights = ['SW', 'SE', 'NE', 'NW']
export interface Adjustments {
  graphics?: Partial<Graphics>
  background?: string
  grid?: boolean
  style?: 'smooth' | 'pixel'
  direction?: string
  light?: string
  shade?: number
  edge?: number
  cut?: number | 'all'
  zoom?: number
  x?: number
  y?: number
  z?: number
}
export type Command =
  | { name: 'get_scene' | 'preview' | 'clear_shader'; args: Record<string, never> }
  | { name: 'adjust_view'; args: Adjustments }
  | { name: 'frame_scene'; args: { action: 'compose' | 'undo' | 'fit' | 'reset' } }
  | { name: 'set_shader'; args: { source: string } }
export interface Answer {
  text: string
  image?: string
  error?: boolean
}

interface Field {
  type?: 'number' | 'boolean' | 'string' | 'object'
  enum?: (string | number)[]
  properties?: Record<string, Field>
  additionalProperties?: boolean
  minProperties?: number
  description?: string
  minimum?: number
  maximum?: number
  pattern?: string
  minLength?: number
  maxLength?: number
  anyOf?: Field[]
  multipleOf?: number
}
const position: Field = { type: 'number', minimum: -30000000, maximum: 30000000 }
const intensity: Field = { type: 'number', minimum: 0, maximum: 1 }
const graphics: Record<keyof Graphics, Field> = {
  scale: {
    type: 'number',
    minimum: 0.5,
    maximum: 1.5,
    description: 'Viewport resolution scale. Pixel style near views use native resolution.',
  },
  samples: { type: 'number', enum: [1, 4, 9], description: 'Samples per pixel for still renders.' },
  quick: { type: 'boolean', description: 'Show fast first pass before refinement.' },
  motionScale: { type: 'number', minimum: 0.25, maximum: 1 },
  fxaa: { type: 'boolean' },
  shadows: { type: 'string', enum: ['off', 'classic', 'hard', 'soft'] },
  ao: { type: 'string', enum: ['off', 'contact', 'ray'] },
  aoStrength: intensity,
  aoRadius: { type: 'number', minimum: 1, maximum: 8, multipleOf: 1 },
  rays: { type: 'number', enum: [1, 4, 8] },
  distance: {
    type: 'number',
    minimum: 2,
    maximum: 16,
    multipleOf: 1,
    description: 'Ray tracing distance in blocks for shadows and reflections.',
  },
  reflections: { type: 'string', enum: ['off', 'water', 'materials'] },
  reflectivity: intensity,
  liveReflections: { type: 'boolean' },
  exposure: { type: 'number', minimum: -1, maximum: 1 },
  saturation: { type: 'number', minimum: 0, maximum: 2 },
  clarity: intensity,
  glow: intensity,
}
const fields: Record<keyof Adjustments, Field> = {
  graphics: {
    type: 'object',
    properties: graphics,
    additionalProperties: false,
    minProperties: 1,
    description: 'Partial advanced graphics settings. Pixel style disables FXAA, clarity and glow.',
  },
  background: {
    type: 'string',
    pattern: '^#[0-9a-fA-F]{6}$',
    description: 'Canvas background, any #RRGGBB. Transparent PNG export omits the background.',
  },
  grid: { type: 'boolean', description: 'Show the dotted canvas grid.' },
  style: { type: 'string', enum: ['smooth', 'pixel'] },
  direction: { type: 'string', enum: angles, description: 'Camera location relative to the subject.' },
  light: { type: 'string', enum: lights, description: 'Sun location.' },
  shade: { ...intensity, description: 'Shadow intensity.' },
  edge: { ...intensity, description: 'Edge or outline intensity.' },
  cut: {
    anyOf: [
      { type: 'number', multipleOf: 1, minimum: -30000000, maximum: 30000000 },
      { type: 'string', enum: ['all'] },
    ],
    description: 'Highest visible Y layer (inclusive) or all.',
  },
  zoom: {
    type: 'number',
    minimum: 0.01,
    maximum: maxUnit,
    description: 'Half the displayed block width in CSS pixels. 16 gives a 32px pixel-art block.',
  },
  x: position,
  y: position,
  z: position,
}

function tool(
  name: Command['name'],
  description: string,
  properties: Record<string, Field> = {},
  required: string[] = [],
) {
  return {
    name,
    description,
    inputSchema: {
      type: 'object',
      properties,
      additionalProperties: false,
      ...(required.length ? { required } : {}),
      ...(name === 'adjust_view' ? { minProperties: 1 } : {}),
    },
  }
}
export const tools = [
  tool(
    'get_scene',
    'Read the current scene, bounds, camera centre, lighting, canvas settings and shader permissions. No local file access.',
  ),
  tool(
    'preview',
    'Get a PNG of the current rendered viewport including the backdrop, without app controls. Inspect it before and after adjustments.',
  ),
  tool(
    'adjust_view',
    'Change any subset of camera centre (x, y, z in world blocks), zoom, direction, light, cut, style or canvas settings. Unspecified settings stay unchanged. Use preview to review.',
    fields,
  ),
  tool(
    'frame_scene',
    'Compose the subject automatically, undo automatic composition, fit the full scene or reset camera position and zoom.',
    { action: { type: 'string', enum: ['compose', 'undo', 'fit', 'reset'] } },
    ['action'],
  ),
  tool(
    'set_shader',
    'Apply a static GLSL ES 1.00 fragment function BODY to the viewport. Inputs: vec4 color, vec2 uv (bottom left origin), sampler2D u_scene, vec2 u_resolution. Return vec4. Original alpha is preserved. Use initialized float/vector/matrix locals, assignments and final return; no comments, loops, directives, branches or custom functions. Max 256 tokens and 8 texture reads. Requires user permission. Example: return vec4(color.rgb * vec3(1.07, 1.0, 0.92), color.a);',
    { source: { type: 'string', minLength: 1, maxLength: 2048 } },
    ['source'],
  ),
  tool('clear_shader', 'Remove the custom viewport shader, restoring the original image.'),
]

function accepts(field: Field, value: unknown): boolean {
  if (field.anyOf) return field.anyOf.some((item) => accepts(item, value))
  if (typeof value !== field.type) return false
  if (typeof value === 'object') {
    if (!value || Array.isArray(value) || !field.properties) return false
    const entries = Object.entries(value)
    const properties = field.properties
    return (
      entries.length >= (field.minProperties ?? 0) &&
      entries.every(([key, item]) => Object.hasOwn(properties, key) && accepts(properties[key], item))
    )
  }
  if (field.enum && !field.enum.includes(value as string | number)) return false
  if (typeof value === 'number')
    return (
      Number.isFinite(value) &&
      value >= (field.minimum ?? -Infinity) &&
      value <= (field.maximum ?? Infinity) &&
      (!field.multipleOf || Number.isInteger(value / field.multipleOf))
    )
  if (typeof value === 'string')
    return (
      (!field.pattern || new RegExp(field.pattern).test(value)) &&
      value.length >= (field.minLength ?? 0) &&
      value.length <= (field.maxLength ?? Infinity)
    )
  return typeof value === 'boolean'
}

export function validate(name: unknown, args: unknown = {}): Command {
  const entry = tools.find((t) => t.name === name)
  if (!entry) throw new Error('Unknown tool')
  if (!args || typeof args !== 'object' || Array.isArray(args))
    throw new Error('Expected an arguments object')
  const { properties, required, minProperties } = entry.inputSchema
  if (minProperties && !Object.keys(args).length) throw new Error('Specify at least one setting')
  for (const key of required ?? []) if (!Object.hasOwn(args, key)) throw new Error(`Missing ${key}`)
  for (const [key, value] of Object.entries(args)) {
    if (!Object.hasOwn(properties, key) || !accepts(properties[key], value))
      throw new Error(`Invalid argument: ${key}`)
  }
  return { name, args } as Command
}
