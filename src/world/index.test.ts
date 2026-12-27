import { gzipSync, zlibSync } from 'fflate'
import { Int8, Int32, write } from 'nbtify'
import { describe, expect, it } from 'vitest'
import { worlds } from './index'

function file(path: string, bytes: Uint8Array) {
  const reads: [number, number][] = []
  return {
    path,
    size: bytes.length,
    reads,
    async slice(start: number, end: number) {
      reads.push([start, end])
      return bytes.subarray(start, end)
    },
  }
}

function region(...records: { slot: number; codec: number; data?: Uint8Array }[]) {
  const bytes = new Uint8Array((2 + records.length) * 4096)
  const view = new DataView(bytes.buffer)
  records.forEach(({ slot, codec, data }, i) => {
    const start = (2 + i) * 4096
    view.setUint32(slot * 4, ((2 + i) << 8) | 1)
    view.setUint32(start, (data?.length ?? 0) + 1)
    bytes[start + 4] = codec
    if (data) bytes.set(data, start + 5)
  })
  return bytes
}

function chunk(x: number, z: number, block: string) {
  return write({
    xPos: new Int32(x),
    zPos: new Int32(z),
    sections: [
      { Y: new Int8(3), block_states: { palette: [block] } },
      { Y: new Int8(4), block_states: { palette: ['cave_air'] } },
      { Y: new Int8(-5), SkyLight: new Int8Array(4) },
      { Y: new Int8(-4), block_states: { palette: [{ Name: 'deepslate' }] } },
    ],
  })
}

describe('Java 存档', () => {
  it('隔离多个世界、维度和同坐标的外置区块，按需读取，优先使用迁移后的区块', async () => {
    const base = 'a/dimensions/minecraft/the_nether/region/'
    const level = await write({
      Data: {
        LevelName: '雪山',
        spawn: { dimension: 'minecraft:the_nether', pos: new Int32Array([-520, 76, 1010]) },
      },
    })
    const data = await chunk(-33, 63, 'stone')
    const original = file('a/DIM-1/region/r.-2.1.mca', region({ slot: 1023, codec: 3, data }))
    const main = file(base + 'r.-2.1.mca', region({ slot: 1023, codec: 130 }))
    const external = file(base + 'c.-33.63.mcc', zlibSync(await chunk(-33, 63, 'netherrack')))
    const entities = file('a/entities/r.-2.1.mca', region({ slot: 1023, codec: 3, data }))
    const scenes = await worlds([
      file('b/region/r.-2.1.mca', region({ slot: 1023, codec: 1, data: gzipSync(data) })),
      file('a/level.dat', gzipSync(level)),
      main,
      original,
      external,
      entities,
      file('a/dimensions/example/caves/deep/region/r.-2.1.mca', region({ slot: 1023, codec: 3, data })),
      file('a/poi/r.0.0.mca', new Uint8Array()),
      file('test.schem', data),
    ])
    expect(scenes.map((scene) => scene.name)).toEqual([
      '雪山 · 下界',
      '雪山 · example:caves/deep',
      'b · 主世界',
    ])
    const [nether, custom, other] = scenes
    expect(nether.chunks).toEqual([{ x: -33, z: 63 }])
    expect(nether.spawn).toEqual({ x: -520, y: 76, z: 1010 })
    expect(custom.spawn).toBeUndefined()
    expect(main.reads).toEqual([[0, 4096]])
    expect([external.reads, entities.reads]).toEqual([[], []])
    const [result, repeated] = await Promise.all([
      nether.load(nether.chunks[0]),
      nether.load(nether.chunks[0]),
    ])
    expect(result).toEqual([
      { y: -4, palette: ['minecraft:deepslate'] },
      { y: 3, palette: ['minecraft:netherrack'] },
    ])
    expect(repeated).toBe(result)
    expect(external.reads).toHaveLength(1)
    expect((await other.load(other.chunks[0]))[1].palette).toEqual(['minecraft:stone'])
  })

  it('解析 MCRegion 的跨区段 XZY 列、Alpha 的负数分片和备份出生点', async () => {
    const Blocks = new Int8Array(32768),
      Data = new Int8Array(16384)
    const off = (11 * 16 + 3) * 128 + 15
    Blocks[off] = Blocks[off + 1] = 35
    Data[off >> 1] = 0xe0
    Data[(off + 1) >> 1] = 11
    const data = gzipSync(await write({ Level: { Blocks, Data } }))
    const [scene] = await worlds([
      file('w/level.dat', new Uint8Array([1])),
      file(
        'w/level.dat_old',
        gzipSync(await write({ Data: { LevelName: '旧世界', SpawnX: 0, SpawnY: 64, SpawnZ: -9 } })),
      ),
      file('w/region/r.0.0.mcr', region({ slot: 0, codec: 1, data })),
      file('w/s/0/c.-10.0.dat', data),
    ])
    expect(scene.spawn).toEqual({ x: 0, y: 64, z: -9 })
    expect(scene.chunks).toEqual([
      { x: 0, z: 0 },
      { x: -36, z: 0 },
    ])
    for (const ref of scene.chunks) {
      const parts = await scene.load(ref)
      expect(parts.map((p) => p.y)).toEqual([0, 1])
      expect(parts[0].palette[parts[0].indices![15 * 256 + 3 * 16 + 11]]).toBe('minecraft:red_wool')
      expect(parts[1].palette[parts[1].indices![3 * 16 + 11]]).toBe('minecraft:blue_wool')
    }
  })

  it('合并 Anvil 旧版有符号字节、Add 高四位和 Data', async () => {
    const Blocks = new Int8Array(4096),
      Data = new Int8Array(2048),
      Add = new Int8Array(2048)
    Blocks[0] = 17
    Blocks[1] = -1
    Add[0] = -16
    Data[0] = -12
    const data = zlibSync(await write({ Level: { Sections: [{ Y: new Int8(5), Blocks, Data, Add }] } }))
    const [scene] = await worlds([file('r.0.0.mca', region({ slot: 0, codec: 2, data }))])
    const [section] = await scene.load(scene.chunks[0])
    expect(section.palette[section.indices![0]]).toBe('minecraft:oak_log[axis=x]')
    expect(section.palette[section.indices![1]]).toBe('legacy:block_4095[meta=15]')
  })

  it.each([false, true])('按数组长度解码五位索引（按长整数对齐：%s）', async (padded) => {
    const palette = Array.from({ length: 17 }, (_, n) => ({ Name: `demo:block_${n}` }))
    const data = new BigInt64Array(padded ? 342 : 320)
    // Entry 12 starts at bit 60 (split) or 64 (padded). Set the sign bit too.
    data[0] = padded ? 0n : 15n << 60n
    data[1] = padded ? 15n | (16n << 5n) : 16n << 1n
    const Y = new Int8(0)
    const tag = padded
      ? { sections: [{ Y, block_states: { palette, data } }] }
      : { Level: { Sections: [{ Y, Palette: palette, BlockStates: data }] } }
    const raw = zlibSync(await write(tag))
    const [scene] = await worlds([file('r.1.1.mca', region({ slot: 0, codec: 2, data: raw }))])
    const [section] = await scene.load(scene.chunks[0])
    expect(section.palette[section.indices![12]]).toBe('demo:block_15')
    expect(section.palette[section.indices![13]]).toBe('demo:block_16')
  })

  it('接受独立区块及改名区域，忽略蓝图和非地形 NBT', async () => {
    const data = await chunk(-1, 0, 'stone')
    for (const input of [
      file('chunk.nbt', data),
      file('c.-1.0.mcc', zlibSync(data)),
      file('renamed.mca', region({ slot: 31, codec: 3, data })),
    ]) {
      const [scene] = await worlds([input])
      expect(scene.chunks).toEqual([{ x: -1, z: 0 }])
      expect((await scene.load(scene.chunks[0]))[1].palette).toEqual(['minecraft:stone'])
    }
    const blueprint = file('test.schematic', data)
    expect(
      await worlds([
        blueprint,
        file('structure.nbt', await write({ size: [1, 1, 1], palette: [], blocks: [] })),
      ]),
    ).toEqual([])
    expect(blueprint.reads).toEqual([])
  })

  it('隔离重叠和越界扇区，按区块报告缺失外置文件、截断及调色板越界', async () => {
    const data = new BigInt64Array(256)
    data[255] = -1n
    const palette = [{ '': 'air' }, { id: 'm:log', properties: { wet: 'false', axis: 'x' } }]
    const bad = await write({ sections: [{ Y: new Int8(-2), block_states: { palette, data } }] })
    data[255] = 1n
    const good = await write({ sections: [{ Y: new Int8(-2), block_states: { palette, data } }] })
    const bytes = region(
      { slot: 0, codec: 130 },
      { slot: 1, codec: 3 },
      { slot: 2, codec: 3, data: bad },
      { slot: 3, codec: 3, data: good },
      { slot: 4, codec: 2 },
    )
    const header = new DataView(bytes.buffer)
    header.setUint32(5 * 4, header.getUint32(4 * 4))
    header.setUint32(6 * 4, (9 << 8) | 1)
    header.setUint32(3 * 4096, 4096)
    const [scene] = await worlds([file('r.0.0.mca', bytes), file('r.1.1.mca', new Uint8Array(21))])
    expect(scene.chunks.map((c) => c.x)).toEqual([0, 1, 2, 3])
    await expect(scene.load(scene.chunks[0])).rejects.toThrow('.mcc')
    await expect(scene.load(scene.chunks[1])).rejects.toThrow('长度')
    await expect(scene.load(scene.chunks[2])).rejects.toThrow('超出调色板')
    const [part] = await scene.load(scene.chunks[3])
    expect(part.palette[part.indices![4080]]).toBe('m:log[axis=x,wet=false]')
  })
})
