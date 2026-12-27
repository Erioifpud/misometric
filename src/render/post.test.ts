import { expect, it } from 'vitest'
import { balanced } from './graphics'
import { postProcess, postRadius } from './post'

const fxaa = { ...balanced, fxaa: true }
const black = 0xff000000,
  white = 0xffffffff

function diagonal(foreground: number, background: number) {
  return Uint32Array.from({ length: 81 }, (_, i) => (i % 9 >= Math.floor(i / 9) ? foreground : background))
}

it('FXAA 平滑高反差斜边，保留水平、竖直边与低对比度纹理', () => {
  const pixels = diagonal(white, black)
  postProcess(pixels, 9, 9, fxaa, false)
  const dark = pixels[39] & 255,
    light = pixels[40] & 255
  expect(dark).toBeGreaterThan(0)
  expect(dark).toBeLessThan(128)
  expect(light).toBeGreaterThan(128)
  expect(light).toBeLessThan(255)
  expect(pixels[38]).toBe(black)
  expect(pixels[41]).toBe(white)

  for (const image of [
    Uint32Array.from({ length: 81 }, (_, i) => (i % 9 < 4 ? black : white)),
    Uint32Array.from({ length: 81 }, (_, i) => (i < 36 ? black : white)),
    diagonal(0xff999999, 0xff959595),
  ]) {
    const original = image.slice()
    postProcess(image, 9, 9, fxaa, false)
    expect(image).toEqual(original)
  }
})

it('FXAA 对单像素斜线两侧对称取样，不使整条线增粗', () => {
  const pixels = Uint32Array.from({ length: 81 }, (_, i) => (i % 10 === 0 ? white : black))
  postProcess(pixels, 9, 9, fxaa, false)
  const side = pixels[39] & 255,
    center = pixels[40] & 255
  expect(side).toBeGreaterThan(0)
  expect(pixels[41]).toBe(pixels[39])
  expect(center).toBeGreaterThan(side)
  expect(center).toBeLessThan(255)
  expect(Math.abs(center + 2 * side - 255)).toBeLessThan(5)
})

it.each([black, 0x80302010])('FXAA 识别透明轮廓并保留原色，前景 %i', (ink) => {
  const pixels = diagonal(ink, 0x00ff00ff)
  postProcess(pixels, 9, 9, fxaa, false)
  for (const i of [39, 40]) {
    expect(pixels[i] >>> 24).toBeGreaterThan(0)
    expect(pixels[i] >>> 24).toBeLessThan(ink >>> 24)
    expect(pixels[i] & 0xffffff).toBe(ink & 0xffffff)
  }
})

it('FXAA 沿边采样超出局部亮度范围时不引入远处的高光', () => {
  const pixels = new Uint32Array(49).fill(white)
  for (let y = 2; y <= 4; y++) {
    pixels.fill(0xff404040, y * 7, y * 7 + 3)
    pixels.fill(0xff808080, y * 7 + 3, y * 7 + 7)
  }
  postProcess(pixels, 7, 7, fxaa, false)
  expect(pixels[24]).toBe(0xff808080)
})

it('像素风格禁用空间滤镜，保留 EV、饱和度和原始透明度', () => {
  const pixels = diagonal(0x80302010, white)
  const settings = { ...fxaa, glow: 1, clarity: 1, exposure: 1 }
  postProcess(pixels, 9, 9, settings, true)
  expect(pixels).toEqual(diagonal(0x80604020, white))
  postProcess(pixels, 9, 9, { ...settings, exposure: -1, saturation: 0 }, true)
  expect(pixels).toEqual(diagonal(0x801e1e1e, 0xff808080))
})

it('清晰度增强局部明暗对比，不把透明背景算作暗部', () => {
  const pixels = new Uint32Array([0, 0xff505050, 0xff505050, 0xff787878, 0xff505050, 0xff505050, 0])
  postProcess(pixels, 7, 1, { ...balanced, clarity: 1 }, false)
  expect(pixels[2] & 255).toBeLessThan(80)
  expect(pixels[3] & 255).toBeGreaterThan(120)
  expect(pixels[2]).toBe(pixels[4])
  const edge = diagonal(0x80505050, 0x00ffffff)
  postProcess(edge, 9, 9, { ...balanced, clarity: 1, glow: 1 }, false)
  expect(edge).toEqual(diagonal(0x80505050, 0x00ffffff))
})

it('柔光只扩散高光，强度随距离衰减，保持轮廓透明度', () => {
  const pixels = new Uint32Array(49).fill(0x80000000)
  pixels[24] = white
  pixels[0] = 0xff606060
  postProcess(pixels, 7, 7, { ...balanced, glow: 1 }, false)
  expect(pixels[23] & 255).toBeGreaterThan(pixels[22] & 255)
  expect(pixels[22] & 255).toBeGreaterThan(0)
  expect(pixels[23] >>> 24).toBe(128)
  expect(pixels[23]).toBe(pixels[31])
  expect(pixels[1]).toBe(0x80000000)
})

it('带边距的全貌分块与整帧处理逐像素一致，包括半透明斜边和高光', () => {
  const width = 31,
    height = 25
  const source = Uint32Array.from({ length: width * height }, (_, i) => {
    const x = i % width,
      y = Math.floor(i / width)
    if ((x + 2 * y) % 11 === 0) return white
    return 2 * x < 3 * y ? 0x80605030 : (i * 0x1234567) >>> 0
  })
  const settings = { ...fxaa, exposure: 0.3, saturation: 1.2, clarity: 0.6, glow: 0.8 }
  const whole = source.slice()
  postProcess(whole, width, height, settings, false)
  const tiled = new Uint32Array(source.length)
  for (let y = 0; y < height; y += 9) {
    for (let x = 0; x < width; x += 11) {
      const left = Math.max(0, x - postRadius),
        top = Math.max(0, y - postRadius)
      const w = Math.min(width, x + 11 + postRadius) - left,
        h = Math.min(height, y + 9 + postRadius) - top
      const tile = Uint32Array.from({ length: w * h }, (_, i) =>
        source[(top + Math.floor(i / w)) * width + left + (i % w)],
      )
      postProcess(tile, w, h, settings, false)
      for (let j = y; j < Math.min(height, y + 9); j++) {
        const start = (j - top) * w + x - left
        tiled.set(tile.subarray(start, start + Math.min(11, width - x)), j * width + x)
      }
    }
  }
  expect(tiled).toEqual(whole)
})
