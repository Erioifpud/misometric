import type { Graphics } from './graphics'

const fxRadius = 2
const blurRadius = 2
// The local contrast and glow passes read the antialiased image.
export const postRadius = fxRadius + blurRadius

function luma(c: number) {
  return (54 * (c & 255) + 183 * ((c >>> 8) & 255) + 19 * ((c >>> 16) & 255)) / 256
}

function visible(c: number) {
  return (luma(c) * (c >>> 24)) / 255
}

// Accumulate bilinear taps in premultiplied space, unpremultiply only once
// per candidate. A transparent pixel's hidden RGB must never tint the edge.
class Samples {
  r = 0
  g = 0
  b = 0
  a = 0

  private add(c: number, weight: number) {
    weight *= c >>> 24
    this.a += weight
    this.r += (c & 255) * weight
    this.g += ((c >>> 8) & 255) * weight
    this.b += ((c >>> 16) & 255) * weight
  }

  tap(pixels: Uint32Array, width: number, height: number, x: number, y: number, dx: number, dy: number) {
    // Split offsets before adding the integer position, so moving the tile
    // origin cannot change the fractional weights (even at rounding ties).
    dx = Math.max(-x, Math.min(width - 1 - x, dx))
    dy = Math.max(-y, Math.min(height - 1 - y, dy))
    const left = x + Math.floor(dx),
      right = x + Math.ceil(dx)
    const top = (y + Math.floor(dy)) * width,
      bottom = (y + Math.ceil(dy)) * width
    const u = dx - Math.floor(dx),
      v = dy - Math.floor(dy)
    this.add(pixels[top + left], (1 - u) * (1 - v))
    this.add(pixels[top + right], u * (1 - v))
    this.add(pixels[bottom + left], (1 - u) * v)
    this.add(pixels[bottom + right], u * v)
  }

  color(count: number) {
    const alpha = Math.round(this.a / count)
    if (!alpha) return 0
    return (
      (alpha << 24) |
      Math.round(this.r / this.a) |
      (Math.round(this.g / this.a) << 8) |
      (Math.round(this.b / this.a) << 16)
    )
  }
}

function inRange(c: number, lo: number, hi: number, minA: number, maxA: number) {
  const alpha = c >>> 24,
    light = visible(c)
  return alpha >= minA && alpha <= maxA && light >= lo && light <= hi
}

function antialias(pixels: Uint32Array, width: number, height: number) {
  // Delay writes until the last row that could sample the source has finished.
  const pending = Array.from({ length: fxRadius + 1 }, () => new Uint32Array(width))
  const samples = new Samples()
  for (let y = 0; y < height + fxRadius; y++) {
    if (y < height) {
      const row = pending[y % pending.length]
      const top = Math.max(0, y - 1) * width,
        bottom = Math.min(height - 1, y + 1) * width
      for (let x = 0; x < width; x++) {
        const center = pixels[y * width + x]
        row[x] = center
        const left = Math.max(0, x - 1),
          right = Math.min(width - 1, x + 1)
        const north = pixels[top + x],
          south = pixels[bottom + x],
          west = pixels[y * width + left],
          east = pixels[y * width + right]
        if (north === center && south === center && west === center && east === center) continue

        const minA = Math.min(center >>> 24, north >>> 24, south >>> 24, west >>> 24, east >>> 24)
        const maxA = Math.max(center >>> 24, north >>> 24, south >>> 24, west >>> 24, east >>> 24)
        let n = visible(north),
          s = visible(south),
          w = visible(west),
          e = visible(east)
        const mid = visible(center)
        const lo = Math.min(mid, n, s, w, e),
          hi = Math.max(mid, n, s, w, e)
        // Coverage is also an edge signal, including black on transparent.
        const silhouette = maxA - minA > hi - lo
        if (silhouette) {
          if (maxA - minA < Math.max(6, maxA / 8)) continue
          n = north >>> 24
          s = south >>> 24
          w = west >>> 24
          e = east >>> 24
        } else if (hi - lo < Math.max(6, hi / 8)) continue

        // FXAA: follow the tangent, reducing the span in low contrast areas.
        let dx = s - n,
          dy = w - e
        if (!dx && !dy) {
          // At the crest of a one-pixel diagonal both gradients cancel.
          // Choose the diagonal with stronger support for the centre colour.
          if (n !== w) continue
          const nw = pixels[top + left],
            ne = pixels[top + right],
            sw = pixels[bottom + left],
            se = pixels[bottom + right]
          const support = silhouette
            ? (nw >>> 24) + (se >>> 24) - (ne >>> 24) - (sw >>> 24)
            : visible(nw) + visible(se) - visible(ne) - visible(sw)
          if (!support) continue
          dx = Math.abs(support)
          dy = (silhouette ? center >>> 24 : mid) > n ? support : -support
        }
        const span = 0.5 / (Math.min(Math.abs(dx), Math.abs(dy)) + Math.max(2, (n + s + w + e) / 32))
        const u = Math.max(-fxRadius, Math.min(fxRadius, dx * span)),
          v = Math.max(-fxRadius, Math.min(fxRadius, dy * span))
        samples.r = samples.g = samples.b = samples.a = 0
        samples.tap(pixels, width, height, x, y, -u / 3, -v / 3)
        samples.tap(pixels, width, height, x, y, u / 3, v / 3)
        const inner = samples.color(2)
        samples.tap(pixels, width, height, x, y, -u, -v)
        samples.tap(pixels, width, height, x, y, u, v)
        const wide = samples.color(4)
        if (inRange(wide, lo, hi, minA, maxA)) row[x] = wide
        else if (inRange(inner, lo, hi, minA, maxA)) row[x] = inner
      }
    }
    const done = y - fxRadius
    if (done >= 0) pixels.set(pending[done % pending.length], done * width)
  }
}

// Separable 1:4:6:4:1 blur. Keep only the last five horizontally filtered
// rows, so the vertical pass can overwrite the source even on large exports.
class Blur {
  readonly line: Float32Array
  private readonly rows: Float32Array[]

  constructor(width: number) {
    this.line = new Float32Array(width)
    this.rows = Array.from({ length: 2 * blurRadius + 1 }, () => new Float32Array(width))
  }

  push() {
    const line = this.line,
      end = line.length - 1
    const row = this.rows.shift()!
    for (let x = 0; x <= end; x++) {
      row[x] =
        line[Math.max(0, x - 2)] +
        4 * line[Math.max(0, x - 1)] +
        6 * line[x] +
        4 * line[Math.min(end, x + 1)] +
        line[Math.min(end, x + 2)]
    }
    this.rows.push(row)
  }

  sum(x: number) {
    const r = this.rows
    return r[0][x] + 4 * r[1][x] + 6 * r[2][x] + 4 * r[3][x] + r[4][x]
  }
}

function byte(value: number) {
  return Math.max(0, Math.min(255, Math.round(value)))
}

function adjust(c: number, scale: number, offset: number) {
  return (
    (c & 0xff000000) |
    byte((c & 255) * scale + offset) |
    (byte(((c >>> 8) & 255) * scale + offset) << 8) |
    (byte(((c >>> 16) & 255) * scale + offset) << 16)
  )
}

export function postProcess(
  pixels: Uint32Array,
  width: number,
  height: number,
  settings: Graphics,
  pixel: boolean,
): void {
  const { exposure, saturation } = settings
  const clarity = pixel ? 0 : settings.clarity,
    glow = pixel ? 0 : settings.glow
  if (!pixel && settings.fxaa) antialias(pixels, width, height)
  if (!clarity && !glow && !exposure && saturation === 1) return

  const gain = 2 ** exposure,
    color = gain * saturation,
    grey = gain - color
  if (!clarity && !glow) {
    for (let i = 0; i < width * height; i++) {
      const c = pixels[i]
      if (c >>> 24) pixels[i] = adjust(c, color, grey ? grey * luma(c) : 0)
    }
    return
  }

  const local = clarity ? new Blur(width) : undefined
  const coverage = clarity ? new Blur(width) : undefined
  const highlights = glow ? new Blur(width) : undefined
  for (let y = -blurRadius; y < height + blurRadius; y++) {
    const src = Math.max(0, Math.min(height - 1, y)) * width
    for (let x = 0; x < width; x++) {
      const c = pixels[src + x],
        alpha = c >>> 24,
        light = alpha ? luma(c) : 0
      if (local && coverage) {
        local.line[x] = light * alpha
        coverage.line[x] = alpha
      }
      if (highlights) highlights.line[x] = alpha * Math.max(0, Math.min(1, (gain * light - 170) / 85))
    }
    local?.push()
    coverage?.push()
    highlights?.push()
    if (y < blurRadius) continue

    const dst = (y - blurRadius) * width
    for (let x = 0; x < width; x++) {
      const c = pixels[dst + x]
      if (!(c >>> 24)) continue
      const light = clarity || grey ? luma(c) : 0
      let offset = grey * light
      // Ignore empty space when measuring local contrast, but attenuate
      // emitted light by coverage. Screen the glow without changing alpha.
      if (local && coverage) offset += gain * clarity * (light - local.sum(x) / coverage.sum(x))
      const bloom = highlights ? (glow * highlights.sum(x)) / (255 * 16 * 16) : 0
      pixels[dst + x] = adjust(c, color * (1 - bloom), offset * (1 - bloom) + 255 * bloom)
    }
  }
}
