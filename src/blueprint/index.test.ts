import { Int16, Int32, write } from 'nbtify'
import { describe, expect, it } from 'vitest'
import type { Nbt, Scene } from '../domain'
import { blueprint } from './index'

async function open(root: Nbt, path: string, gzip = false) {
  const bytes = await write(root, { rootName: 'Schematic', compression: gzip ? 'gzip' : null })
  return blueprint({
    path,
    size: bytes.length,
    async slice(start, end) {
      return bytes.subarray(start, end)
    },
  })
}

async function at(scene: Scene, x: number, y: number, z: number) {
  const ref = scene.chunks.find((ref) => ref.x === x >> 4 && ref.z === z >> 4)
  const section = ref && (await scene.load(ref)).find((section) => section.y === y >> 4)
  const offset = ((y & 15) << 8) | ((z & 15) << 4) | (x & 15)
  return section ? section.palette[section.indices?.[offset] ?? 0] : 'minecraft:air'
}

function size(x: number, y: number, z: number) {
  return { Width: new Int16(x), Height: new Int16(y), Length: new Int16(z) }
}

function point(x: number, y: number, z: number) {
  return { x: new Int32(x), y: new Int32(y), z: new Int32(z) }
}

const one = { ...size(1, 1, 1), Version: new Int32(2), Palette: { stone: new Int32(0) } }

describe('MCEdit / WorldEdit', () => {
  it('识别改名的 MCEdit 文件，按偶数位高半字节合并扩展 ID，保留无符号低字节和附加值', async () => {
    const scene = await open(
      {
        ...size(3, 1, 1),
        Materials: 'Alpha',
        Blocks: Uint8Array.of(255, 2, 1),
        Data: Uint8Array.of(13, 4, 0),
        AddBlocks: Uint8Array.of(0x12, 0),
      },
      '输入/房子.schem',
      true,
    )
    expect(scene.name).toBe('房子.schem')
    expect(scene.format).toContain('MCEdit')
    expect(await at(scene, 0, 0, 0)).toBe('legacy:block_511[meta=13]')
    expect(await at(scene, 1, 0, 0)).toBe('legacy:block_514[meta=4]')
    expect(await at(scene, 2, 0, 0)).toBe('minecraft:stone')
  })

  it('WorldEdit 在低半字节写入偶数位，使用粘贴偏移而非存档原点', async () => {
    const scene = await open(
      {
        ...size(2, 1, 1),
        WEOriginX: new Int32(123),
        WEOffsetX: new Int32(-1),
        Blocks: Uint8Array.of(1, 2),
        Data: Uint8Array.of(0, 0),
        AddBlocks: Uint8Array.of(0x12),
      },
      'we.schematic',
    )
    expect(await at(scene, -1, 0, 0)).toBe('legacy:block_513[meta=0]')
    expect(await at(scene, 0, 0, 0)).toBe('legacy:block_258[meta=0]')
  })
})

describe('Sponge', () => {
  it.each([1, 2, 3])('v%i：跨负区块和区段，按 XZY 读取稀疏调色板的多字节 VarInt', async (version) => {
    const Palette = {
      'oak_log[waterlogged=false,axis=z]': new Int32(128),
      'mod:block': new Int32(0x7fffffff),
      air: new Int32(0),
      stone: new Int32(1),
    }
    const data = Uint8Array.of(1, 128, 1, 255, 255, 255, 255, 7, 0, 1, 0, 0, 1)
    const base = { ...size(2, 2, 2), Version: new Int32(version), Offset: Int32Array.of(-1, -1, -1) }
    const scene = await open(
      version === 3
        ? { Schematic: { ...base, Blocks: { Palette, Data: data } } }
        : { ...base, Palette, BlockData: data },
      'test.schematic',
    )
    expect(scene.format).toBe(`Sponge v${version}`)
    expect(scene.bounds).toEqual({ min: { x: -1, y: -1, z: -1 }, max: { x: 0, y: 0, z: 0 } })
    expect(await at(scene, 0, -1, -1)).toBe('minecraft:oak_log[axis=z,waterlogged=false]')
    expect(await at(scene, -1, -1, 0)).toBe('mod:block')
    expect(await at(scene, -1, 0, -1)).toBe('minecraft:stone')
    expect(await at(scene, 0, -1, 0)).toBe('minecraft:air')
    expect(await at(scene, 0, 0, 0)).toBe('minecraft:stone')
  })

  it('完整实心区段不能把默认空气作为唯一方块', async () => {
    const scene = await open({ ...one, ...size(16, 16, 16), BlockData: new Uint8Array(4096) }, 'solid.schem')
    const sections = await scene.load(scene.chunks[0])
    expect(sections).toEqual([{ y: 0, palette: ['minecraft:stone'] }])
  })
  it('按无符号短整数读取尺寸，边界包括全空气部分', async () => {
    const data = new Uint8Array(32768)
    data[32767] = 1
    const scene = await open(
      {
        ...one,
        Width: new Int16(-32768),
        Palette: { air: new Int32(0), stone: new Int32(1) },
        BlockData: data,
      },
      'wide.schem',
    )
    expect(scene.bounds?.max.x).toBe(32767)
    expect(scene.chunks).toEqual([{ x: 2047, z: 0 }])
    expect(await at(scene, 32767, 0, 0)).toBe('minecraft:stone')
  })

  it.each([
    { values: [128], error: /截断/ },
    { values: [128, 128, 128, 128, 16], error: /VarInt/ },
    { values: [0, 0], error: /多于/ },
    { values: [1], error: /调色板/ },
  ])('拒绝损坏的方块索引 $values', async ({ values, error }) => {
    await expect(open({ ...one, BlockData: Uint8Array.from(values) }, 'bad.schem')).rejects.toThrow(error)
  })

  it('拒绝超大尺寸和重复的调色板编号', async () => {
    const root = { ...one, BlockData: Uint8Array.of(0) }
    await expect(open({ ...root, ...size(-1, -1, -1) }, 'bad.schem')).rejects.toThrow(/体积/)
    await expect(
      open({ ...root, Palette: { air: new Int32(0), stone: new Int32(0) } }, 'bad.schem'),
    ).rejects.toThrow(/重复/)
  })
})

describe('Litematica', () => {
  const region = {
    Position: point(4, -1, -1),
    Size: point(-22, -1, -1),
    BlockStatePalette: ['air', 'stone', 'water', 'sand', 'dirt', 'glass'].map((Name) => ({ Name })),
    // 3-bit slots: #10 spans two 32-bit lanes; #21 spans two longs.
    BlockStates: BigInt64Array.of(1n | (4n << 30n) | (1n << 63n), 2n),
  }

  it('合并反向选区，跨 long 解码并按区段高度升序返回', async () => {
    const upper = {
      ...region,
      Position: point(5, 32, 0),
      Size: point(-2, -2, -2),
      BlockStates: BigInt64Array.of(1n),
    }
    const scene = await open({ Version: new Int32(7), Regions: { upper, lower: region } }, 'a.litematic')
    expect(scene.format).toBe('Litematica v7')
    expect(scene.bounds).toEqual({ min: { x: -17, y: -1, z: -1 }, max: { x: 5, y: 32, z: 0 } })
    expect(await at(scene, -17, -1, -1)).toBe('minecraft:stone')
    expect(await at(scene, -7, -1, -1)).toBe('minecraft:dirt')
    expect(await at(scene, 4, -1, -1)).toBe('minecraft:glass')
    expect(await at(scene, 4, 31, -1)).toBe('minecraft:stone')
    const ref = scene.chunks.find((ref) => ref.x === 0 && ref.z === -1)!
    expect((await scene.load(ref)).map((s) => s.y)).toEqual([-1, 1])
  })

  it('小调色板仍以两位存储，后一个区域的空气清除重叠方块', async () => {
    const a = {
      Position: point(15, 0, 0),
      Size: point(2, 1, 1),
      BlockStatePalette: [{ Name: 'air' }, { Name: 'stone' }],
      BlockStates: BigInt64Array.of(5n),
    }
    const b = { ...a, Size: point(1, 1, 1), BlockStates: BigInt64Array.of(0n) }
    const scene = await open({ Version: new Int32(6), Regions: { a, b } }, 'overlap.litematic')
    expect(scene.chunks).toEqual([{ x: 1, z: 0 }])
    expect(await at(scene, 16, 0, 0)).toBe('minecraft:stone')
  })
  it('拒绝截断的 long 数组及 32 位坐标溢出', async () => {
    const load = (changes: Nbt) =>
      open({ Version: new Int32(6), Regions: { a: { ...region, ...changes } } }, 'bad.litematic')
    await expect(load({ BlockStates: BigInt64Array.of(0n) })).rejects.toThrow(/BlockStates/)
    await expect(load({ Position: point(-2147483648, 0, 0) })).rejects.toThrow(/坐标/)
  })
})

describe('原版结构', () => {
  const root = {
    DataVersion: new Int32(3953),
    size: [new Int32(17), new Int32(2), new Int32(4)],
    palettes: [[{ Name: 'oak_log', Properties: { axis: 'x' } }], [{ Name: 'mod:log' }]],
  }

  it('选择第一组调色板，稀疏位置不受列表顺序影响', async () => {
    const blocks = [{ state: new Int32(0), pos: [new Int32(16), new Int32(1), new Int32(3)] }]
    const scene = await open({ ...root, blocks }, 'a.nbt')
    expect(scene.format).toContain('3953')
    expect(await at(scene, 16, 1, 3)).toBe('minecraft:oak_log[axis=x]')
    expect(await at(scene, 16, 1, 2)).toBe('minecraft:air')
    expect(scene.bounds?.min).toEqual({ x: 0, y: 0, z: 0 })
  })

  it('拒绝落在尺寸上界之外的方块', async () => {
    const blocks = [{ state: new Int32(0), pos: Int32Array.of(17, 0, 0) }]
    await expect(open({ ...root, blocks }, 'a.nbt')).rejects.toThrow(/坐标越界/)
  })
})
