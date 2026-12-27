import type { InputFile } from './domain'
import type { Message } from './mcp/bridge'

type LocalFile = Pick<File, 'name' | 'size' | 'slice'>
type LocalHandle =
  | {
      kind: 'file'
      name: string
      getFile(options: { lazy: true }): Promise<LocalFile>
    }
  | {
      kind: 'directory'
      name: string
      list(options: {
        stat: true
        recursive: true
      }): Promise<Array<{ kind: string; path: string; size: number; handle: LocalHandle }>>
    }
interface Desktop {
  api: {
    call(name: string, args?: unknown): Promise<unknown>
    on(name: string, listener: (event: Message) => void): () => void
  }
  clipboard: { write(data: { text: string }): Promise<void> }
  win: {
    onDrop(listener: (paths: string[]) => void): () => void
    minimize(): Promise<void>
    zoom(): Promise<void>
    close(): Promise<void>
  }
  files: {
    fromDrop(path: string): Promise<LocalHandle>
    showOpenFilePicker(options: { multiple: boolean }): Promise<LocalHandle[]>
    showDirectoryPicker(): Promise<LocalHandle>
    showSaveFilePicker(options: { suggestedName: string }): Promise<FileSystemFileHandle>
  }
}
export const desktop = (window as Window & { tiny?: Desktop }).tiny

export function inputOf(file: LocalFile, path = file.name): InputFile {
  return {
    path,
    size: file.size,
    async slice(start, end) {
      return new Uint8Array(await file.slice(start, end).arrayBuffer())
    },
  }
}

const extensions = '.zip,.mca,.mcr,.mcc,.dat,.nbt,.schem,.schematic,.litematic'
const supported = /\.(?:zip|mc[arc]|dat(?:_old)?|nbt|schem(?:atic)?|litematic)$/i

async function nativeFiles(handle: LocalHandle, out: InputFile[]) {
  if (handle.kind === 'file') {
    out.push(inputOf(await handle.getFile({ lazy: true })))
    return
  }
  // One native directory listing, no eager stat/open per player or region file.
  for (const item of await handle.list({ stat: true, recursive: true })) {
    if (item.kind !== 'file' || !supported.test(item.path)) continue
    const source = item.handle
    if (source.kind !== 'file') continue
    let pending: Promise<LocalFile> | undefined
    out.push({
      path: `${handle.name}/${item.path}`,
      size: item.size,
      async slice(start, end) {
        pending ??= source.getFile({ lazy: true })
        return new Uint8Array(await (await pending).slice(start, end).arrayBuffer())
      },
    })
  }
}

export async function pickFiles(folder: boolean): Promise<InputFile[]> {
  if (desktop) {
    const handles = folder
      ? [await desktop.files.showDirectoryPicker()]
      : await desktop.files.showOpenFilePicker({ multiple: true })
    const files: InputFile[] = []
    for (const handle of handles) if (handle) await nativeFiles(handle, files)
    return files
  }
  const { promise, resolve } = Promise.withResolvers<InputFile[]>()
  const input = document.createElement('input')
  input.type = 'file'
  if (folder) input.webkitdirectory = true
  else {
    input.accept = extensions
    input.multiple = true
  }
  // Keep the control connected while Chromium enumerates the selected tree.
  input.hidden = true
  document.body.append(input)
  input.onchange = () =>
    resolve(Array.from(input.files ?? [], (f) => inputOf(f, f.webkitRelativePath || f.name)))
  input.oncancel = () => resolve([])
  input.click()
  return promise.finally(() => input.remove())
}

async function flatten(entry: FileSystemEntry, files: InputFile[]) {
  if (entry.isFile) {
    if (!supported.test(entry.name)) return
    const { promise, resolve, reject } = Promise.withResolvers<File>()
    ;(entry as FileSystemFileEntry).file(resolve, reject)
    files.push(inputOf(await promise, entry.fullPath.slice(1)))
  } else {
    const reader = (entry as FileSystemDirectoryEntry).createReader()
    while (true) {
      const { promise, resolve, reject } = Promise.withResolvers<FileSystemEntry[]>()
      reader.readEntries(resolve, reject)
      const batch = await promise
      if (!batch.length) break
      await Promise.all(batch.map((child) => flatten(child, files)))
    }
  }
}

async function browserDrop(data: DataTransfer) {
  const entries = Array.from(data.items, (i) => i.webkitGetAsEntry?.()).filter((e) => e != null)
  if (!entries.length) return Array.from(data.files, (f) => inputOf(f))
  const files: InputFile[] = []
  for (const entry of entries) await flatten(entry, files)
  return files
}

export function listenDrop(open: (files: Promise<InputFile[]>) => void, active: (value: boolean) => void) {
  const over = (e: DragEvent) => {
    if (!e.dataTransfer?.types.includes('Files')) return
    e.preventDefault()
    active(true)
  }
  const leave = (e: DragEvent) => {
    if (!e.relatedTarget) active(false)
  }
  const drop = (e: DragEvent) => {
    e.preventDefault()
    active(false)
    if (!desktop && e.dataTransfer?.files.length) open(browserDrop(e.dataTransfer))
  }
  const off = desktop?.win.onDrop((paths) => {
    active(false)
    open(
      (async () => {
        const files: InputFile[] = []
        for (const path of paths) await nativeFiles(await desktop.files.fromDrop(path), files)
        return files
      })(),
    )
  })
  window.addEventListener('dragover', over)
  window.addEventListener('dragleave', leave)
  window.addEventListener('drop', drop)
  return () => {
    off?.()
    window.removeEventListener('dragover', over)
    window.removeEventListener('dragleave', leave)
    window.removeEventListener('drop', drop)
  }
}

export async function saveFile(blob: Blob, name: string) {
  const safe = name.replace(/[<>:"/\\|?*]/g, '_')
  if (desktop) {
    const dest = await desktop.files.showSaveFilePicker({ suggestedName: safe })
    await blob.stream().pipeTo(await dest.createWritable())
    return
  }
  const url = URL.createObjectURL(blob)
  const link = document.createElement('a')
  link.href = url
  link.download = safe
  link.click()
  setTimeout(() => URL.revokeObjectURL(url), 30_000)
}
