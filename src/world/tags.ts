import type { Tag } from 'nbtify'
import type { Nbt } from '../domain'

export function compound(value: unknown): value is Nbt {
  return (
    value !== null &&
    typeof value === 'object' &&
    !(value instanceof Number) &&
    !Array.isArray(value) &&
    !ArrayBuffer.isView(value)
  )
}

export function integer(tag: Tag | undefined, field: string): number {
  const n = tag instanceof Number ? tag.valueOf() : tag
  if (typeof n !== 'number' || !Number.isSafeInteger(n)) throw new Error(`${field} 不是有效整数`)
  return n
}

export function blockState(entry: Tag): string {
  // Default states can be strings, or wrapped in an empty-key compound in mixed lists.
  const id = compound(entry) ? (entry.id ?? entry.Name ?? entry['']) : entry
  if (typeof id !== 'string' || !/^(?:[a-z0-9_.-]+:)?[a-z0-9_./-]+$/.test(id))
    throw new Error('调色板中的方块名称无效')
  const name = id.includes(':') ? id : `minecraft:${id}`
  const props = compound(entry) ? (entry.properties ?? entry.Properties) : undefined
  if (props === undefined) return name
  if (!compound(props)) throw new Error('调色板中的方块属性无效')
  const keys = Object.keys(props).sort()
  if (!keys.length) return name
  const pairs = keys.map((key) => {
    const value = props[key]
    if (!key || typeof value !== 'string' || !value || /[\s\[\],=]/.test(key) || /[\s\[\],=]/.test(value)) {
      throw new Error('调色板中的方块属性键值无效')
    }
    return `${key}=${value}`
  })
  return `${name}[${pairs.join(',')}]`
}
