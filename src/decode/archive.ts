import { Reader, Uint8ArrayWriter, ZipReader, type FileEntry } from '@zip.js/zip.js'
import { Inflate } from 'fflate'
import type { InputFile } from '../domain'
import { ReadCache } from './cache'

const limit = 64 * 1024 * 1024

class ArchiveReader extends Reader<InputFile> {
  constructor(private readonly file: InputFile) {
    super(file)
    this.size = file.size
  }

  readUint8Array(offset: number, length: number) {
    if (length > limit) throw new Error('ZIP 目录过大，超过 64 MiB')
    return this.file.slice(offset, Math.min(this.size, offset + length))
  }
}

// A region index only needs the first 8 KiB. Do not expand all region bodies
// just to open the world; even a single ZIP member can contain 1024 chunks.
async function prefix(archive: InputFile, start: number, compressed: number, length: number) {
  const output = new Uint8Array(length)
  let filled = 0
  const stream = new Inflate((part) => {
    const amount = Math.min(part.length, length - filled)
    output.set(part.subarray(0, amount), filled)
    filled += amount
  })
  for (let offset = 0; offset < compressed; offset += 8192) {
    const end = Math.min(offset + 8192, compressed)
    stream.push(await archive.slice(start + offset, start + end), end === compressed)
    if (filled === length) return output
  }
  throw new Error('ZIP 中的区域索引不完整')
}

export async function zipFiles(archive: InputFile) {
  const reader = new ZipReader(new ArchiveReader(archive), { useWebWorkers: false, checkCrc32: true })
  const cache = new ReadCache<FileEntry, Uint8Array>(limit, 1)
  const files: InputFile[] = []
  try {
    for await (const entry of reader.getEntriesGenerator()) {
      if (
        entry.directory ||
        !/\.(?:mc[arc]|nbt|dat(?:_old)?|schem(?:atic)?|litematic)$/i.test(entry.filename)
      )
        continue
      const size = entry.uncompressedSize
      const region = /\.mc[ar]$/i.test(entry.filename)
      let start: number | undefined
      files.push({
        path: entry.filename,
        size,
        async slice(from, to) {
          if (entry.encrypted) throw new Error('请先解密 ZIP 存档')
          if (entry.compressionMethod !== 0 && size > limit)
            throw new Error('ZIP 单个文件解压超过 64 MiB，请先解压存档')
          if (region && (entry.compressionMethod === 0 || (from === 0 && entry.compressionMethod === 8))) {
            if (start === undefined) {
              // Ask zip.js to validate the local header and locate the payload without extracting it.
              await entry.getData(new Uint8ArrayWriter(), { checkOverlappingEntryOnly: true })
              start = entry.localDirectory!.dataOffset
            }
            if (entry.compressionMethod === 0) {
              if (size !== entry.compressedSize) throw new Error('ZIP 文件长度不匹配')
              return archive.slice(start + from, start + to)
            }
            return prefix(archive, start, entry.compressedSize, to)
          }
          const data = await cache.get(entry, Math.max(4096, size), () =>
            entry.getData<Uint8Array>(new Uint8ArrayWriter()),
          )
          // The index outlives cache eviction; it must not pin a complete Deflate64 member.
          return region && from === 0 ? data.slice(from, to) : data.subarray(from, to)
        },
      })
    }
  } finally {
    await reader.close()
  }
  return files
}
