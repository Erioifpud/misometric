import type { InputFile, Scene } from './domain'
import { blueprint } from './blueprint'
import { worlds } from './world'
import { zipFiles } from './decode/archive'

export const message = (error: unknown) => (error instanceof Error ? error.message : String(error))

export interface Catalog {
  entries: { name: string; open: () => Promise<Scene> }[]
  warnings: string[]
}

export async function catalog(inputs: InputFile[]): Promise<Catalog> {
  const entries: Catalog['entries'] = []
  const warnings: string[] = []
  async function group(files: InputFile[], prefix: string) {
    const scenes = await worlds(files)
    for (const scene of scenes) entries.push({ name: prefix + scene.name, open: async () => scene })
    for (const file of files) {
      if (!/\.(?:schem(?:atic)?|litematic|nbt)$/i.test(file.path)) continue
      if (scenes.length && /\.nbt$/i.test(file.path) && !/\/structures\//i.test(file.path)) continue
      entries.push({ name: prefix + file.path.split('/').pop(), open: () => blueprint(file) })
    }
  }
  const loose = inputs.filter((f) => !/\.zip$/i.test(f.path))
  if (loose.length) await group(loose, '')
  for (const file of inputs) {
    if (!/\.zip$/i.test(file.path)) continue
    try {
      const files = await zipFiles(file)
      await group(files, inputs.length > 1 ? file.path.split('/').pop() + ' · ' : '')
    } catch (error) {
      warnings.push(`${file.path}: ${message(error)}`)
    }
  }
  if (!entries.length)
    throw new Error(warnings[0] || '未找到地形或蓝图。请打开含 region 的存档目录、区域文件、蓝图或 ZIP。')
  return { entries, warnings }
}
