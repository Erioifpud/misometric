import type { Material } from './material'

// Warm sun, cool fill and plum ink. All packed colours below are RGBA bytes
// in the framebuffer's little-endian order, not the material's 0xRRGGBB.
function mix(a: number, b: number, f: number) {
  const t = Math.round(f * 256)
  const rb = ((a & 0xff00ff) * (256 - t) + (b & 0xff00ff) * t) >>> 8
  const g = ((a & 0xff00) * (256 - t) + (b & 0xff00) * t) >>> 8
  return 0xff000000 | (rb & 0xff00ff) | (g & 0xff00)
}

const plum = 0xff422538
const cream = 0xffbaffff
const violet = 0xff764036
function pigment(rgb: number) {
  const r = rgb >> 16,
    g = (rgb >> 8) & 255,
    b = rgb & 255
  const grey = (r + 2 * g + b) / 4
  const channel = (n: number) => Math.min(255, Math.max(0, n * 1.15 - grey * 0.15 + 4))
  return 0xff000000 | channel(r) | (channel(g) << 8) | (channel(b) << 16)
}

const enum Pattern {
  Plain,
  Stone,
  Turf,
  Timber,
  Brick,
  Leaves,
  Water,
}
function pattern(name: string) {
  if (name === 'water' || name === 'bubble_column') return Pattern.Water
  if (/grass_block|moss_block|podzol/.test(name)) return Pattern.Turf
  if (name.endsWith('leaves')) return Pattern.Leaves
  if (/log|planks|wood|barrel/.test(name)) return Pattern.Timber
  if (/brick|tile/.test(name)) return Pattern.Brick
  if (/stone|dirt|tuff|gravel|sand|slate|ore|basalt|dispenser|observer|dropper/.test(name))
    return Pattern.Stone
  return Pattern.Plain
}

interface Wall {
  side: number
  lip: number
  line: number
  detail: number
  shine: number
}
interface Palette {
  top: number
  shine: number
  detail: number
  bevel: number
  seam: number
  left: Wall
  right: Wall
  pattern: Pattern
}

// Three light bands keep large flat areas quiet. Vary texture placement by
// world column, never by screen position, so panning doesn't shimmer.
export class PixelArt {
  private readonly ramps = new Map<Material, Map<number, Palette>>()
  private readonly stroke: number
  private readonly strength: number
  constructor(
    private frame: { pixels: Uint32Array; width: number; height: number },
    private depths: Int32Array,
    private unit: number,
    edge: number,
    private left: number,
    private right: number,
    private coarse: boolean,
  ) {
    this.stroke = Math.sqrt(edge) * Math.min(1, Math.max(0, (unit - 3) / 8))
    this.strength = (1 - (1 - edge) ** 4) * Math.min(1, Math.max(0, (unit - 2) / 4))
  }

  private palette(m: Material, rgb: number, band: number) {
    const base = pigment(rgb)
    const albedo = rgb === m.color && m.side !== rgb ? pigment(m.side) : base
    const shadow = 0.21 * band
    const top = mix(mix(base, cream, m.glow ? 0.27 : 0.1), violet, shadow)
    const face = (light: number) => {
      const shade = m.glow ? 0.09 : Math.min(0.7, (1 - light) * 1.24 + shadow * 0.66)
      const side = mix(albedo, violet, shade)
      return {
        side,
        lip: mix(base, violet, shade),
        line: mix(side, plum, this.stroke * 0.85),
        detail: mix(side, plum, 0.23),
        shine: mix(side, cream, 0.16),
      }
    }
    return {
      top,
      shine: mix(top, cream, 0.32),
      detail: mix(top, plum, 0.16),
      bevel: mix(top, cream, this.stroke * 0.52),
      seam: mix(top, plum, this.stroke * 0.68),
      left: face(this.left),
      right: face(this.right),
      pattern: pattern(m.name),
    }
  }

  box(
    depth: number,
    left: number,
    back: number,
    w: number,
    d: number,
    h: number,
    m: Material,
    color: number,
    light: number,
    seed: number,
    reflection: number,
    reflectivity: number,
  ) {
    const { pixels, width, height } = this.frame
    const depths = this.depths
    const band = light > 0.89 ? 0 : light > 0.71 ? 1 : 2
    let colors = this.ramps.get(m)
    if (!colors) this.ramps.set(m, (colors = new Map()))
    const key = color * 4 + band
    let p = colors.get(key)
    if (!p) colors.set(key, (p = this.palette(m, color, band)))
    const end = Math.min(width, Math.ceil(left + w + d - 0.5))
    const size = Math.max(1, Math.floor(this.unit / 15))
    const strokeWidth = Math.max(1, Math.floor(this.unit / 24))
    const textured = !this.coarse && this.unit >= 6 && Math.min(w, d) >= 7 && h >= 4
    const trim = !this.coarse && this.stroke > 0 && Math.min(w, d) >= 5 && h >= 3
    const grass = m.color !== m.side
    const kind = p.pattern
    const top = reflectivity ? mix(p.top, pigment(reflection), reflectivity) : p.top
    for (let x = Math.max(0, Math.ceil(left - 0.5)); x < end; x++) {
      const t = x + 0.5 - left
      const y0 = Math.ceil(back + Math.abs(t - d) * 0.5 - 0.5)
      const lip = back + (w + d - Math.abs(t - w)) * 0.5 - 0.5
      const mid = Math.ceil(lip)
      const stop = Math.min(height, Math.ceil(lip + h))
      const side = t < w ? p.left : p.right
      const a = Math.floor(t / size)
      const strip = (a + seed) & 15
      const fringe = grass
        ? Math.max(1, Math.floor(h * 0.24) + (strip === 2 || strip === 3 || strip === 10 ? size : 0))
        : 0
      const corner = t < strokeWidth || (t >= w && t < w + strokeWidth)
      for (let y = Math.max(0, y0), i = y * width + x; y < stop; y++, i += width) {
        if (depths[i] > depth) continue
        depths[i] = depth
        const v = y - mid
        const b = Math.floor((y - back) / size)
        const grain = (a * 31 + b * 73 + seed) & 127
        let ink
        if (v < 0) {
          ink = top
          if (trim && y - y0 < strokeWidth) ink = p.seam
          else if (trim && v >= -strokeWidth) ink = p.bevel
          else if (textured) {
            if (kind === Pattern.Water) {
              if (((b + seed) & 7) === 2 && strip < 6) ink = p.shine
              else if (((b + seed) & 7) === 5 && strip > 10) ink = p.detail
            } else if (kind === Pattern.Timber || kind === Pattern.Brick) {
              if (((2 * b + a) & 15) < 2) ink = p.detail
            } else if (kind !== Pattern.Plain) {
              if (grain < 5 || (kind === Pattern.Leaves && grain < 14)) ink = p.detail
              else if (grain > 122 || (kind === Pattern.Turf && grain === 38)) ink = p.shine
            }
          }
        } else {
          ink = v < fringe ? side.lip : side.side
          if (trim && (corner || v < strokeWidth)) ink = side.line
          else if (textured) {
            const row = Math.floor(v / size)
            if (grass && v < fringe + size) ink = side.detail
            else if (kind === Pattern.Brick) {
              if (row % 5 === 4 || (a + Math.floor(row / 5) * 5) % 10 === 0) ink = side.detail
            } else if (kind === Pattern.Timber) {
              if (strip === 3 || (strip === 10 && row > 4)) ink = side.detail
              else if (strip === 4 && row < 7) ink = side.shine
            } else if (kind === Pattern.Water) {
              if ((strip === 4 || strip === 12) && row < 7) ink = side.shine
            } else if (kind !== Pattern.Plain && v >= fringe) {
              if (grain < 7) ink = side.detail
              else if (grain > 124) ink = side.shine
            }
          }
        }
        pixels[i] = ink
      }
    }
  }

  // Only the nearer surface owns an occlusion edge. Use the untouched depth
  // buffer, so the result is independent of tile order and never grows a halo.
  outline() {
    const { strength, depths: depth } = this
    if (this.coarse || !strength) return
    const { pixels, width, height } = this.frame
    const empty = -2147483648
    const border = ((Math.round(255 * strength) << 24) | (plum & 0xffffff)) >>> 0
    for (let y = 0, i = 0; y < height; y++)
      for (let x = 0; x < width; x++, i++) {
        const here = depth[i]
        const a = x ? depth[i - 1] : here,
          b = x + 1 < width ? depth[i + 1] : here
        const c = y ? depth[i - width] : here,
          d = y + 1 < height ? depth[i + width] : here
        if (here === empty) {
          if (Math.max(a, b, c, d) !== empty) pixels[i] = border
        } else {
          const low = Math.min(a, b, c, d)
          if (low !== empty && here - low > 1) {
            pixels[i] = (mix(pixels[i], plum, strength * 0.85) & 0xffffff) | (pixels[i] & 0xff000000)
          }
        }
      }
  }
}
