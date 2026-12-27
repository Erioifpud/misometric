import type { InputFile } from './domain'
import { catalog, message, type Catalog } from './catalog'
import { island } from './island'
import { Landscape } from './render/landscape'
import { blueprintPng } from './render/export'
import type { Reply, Request } from './protocol'
import type { View } from './render/view'

function send(reply: Reply) {
  // A progressive snapshot still belongs to the renderer until the last page.
  postMessage(reply, { transfer: reply.type === 'frame' && reply.final ? [reply.pixels] : [] })
}

// Native file handles live in the WebView. Request only the byte ranges the
// region index, ZIP directory and visible chunks actually need.
let id = 0
const pending = new Map<number, PromiseWithResolvers<Uint8Array>>()
function remote(file: Omit<InputFile, 'slice'>, index: number): InputFile {
  return {
    ...file,
    slice(start, end) {
      const result = Promise.withResolvers<Uint8Array>()
      pending.set(++id, result)
      send({ type: 'read', id, index, start, end })
      return result.promise
    },
  }
}

let library: Catalog
let landscape: Landscape | undefined
let generation = 0
let queued: Extract<Request, { type: 'view' }> | undefined
let busy = false
let exporting: AbortController | undefined
let composing: number | undefined

async function exportScene(id: number, view: View) {
  const task = new AbortController()
  exporting = task
  try {
    const blob = await blueprintPng(landscape!.scene, view, task.signal, (percent) => {
      send({ type: 'exportProgress', id, percent })
    })
    if (!task.signal.aborted) send({ type: 'exportDone', id, blob })
  } catch (error) {
    if (!task.signal.aborted) send({ type: 'exportError', id, message: message(error) })
  } finally {
    if (exporting === task) exporting = undefined
  }
}

async function paint() {
  if (busy) return
  busy = true
  try {
    while (queued && landscape) {
      const request = queued,
        source = landscape
      queued = undefined
      const cancelled = () => !!queued || source !== landscape
      await source.render(
        request.view,
        request.coarse,
        request.ratio,
        cancelled,
        (frame, done, total, final) => {
          if (!cancelled())
            send({
              type: 'frame',
              pixels: frame.pixels.buffer,
              width: frame.width,
              height: frame.height,
              serial: request.serial,
              done,
              total,
              final,
              warning: source.warning,
            })
        },
      )
    }
  } finally {
    busy = false
  }
}

self.onmessage = async ({ data }: MessageEvent<Request>) => {
  try {
    if (data.type === 'read') {
      const request = pending.get(data.id)!
      pending.delete(data.id)
      if (data.bytes) request.resolve(data.bytes)
      else request.reject(new Error(data.error))
    } else if (data.type === 'export') {
      await exportScene(data.id, data.view)
    } else if (data.type === 'cancelExport') {
      exporting?.abort()
    } else if (data.type === 'compose') {
      const source = landscape!
      const serial = (composing = data.serial)
      const cancelled = () => serial !== composing || landscape !== source
      try {
        const view = await source.compose(data.view, cancelled)
        if (view && !cancelled()) send({ type: 'composed', serial, view })
      } catch (error) {
        if (!cancelled()) send({ type: 'composeError', serial, message: message(error) })
      } finally {
        if (composing === serial) composing = undefined
      }
    } else if (data.type === 'cancelCompose') {
      composing = undefined
    } else if (data.type === 'view') {
      queued = data
      await paint()
    } else {
      const ticket = ++generation
      const index = data.type === 'select' ? data.index : 0
      if (data.type === 'open')
        library = data.files.length
          ? await catalog(data.files.map(remote))
          : {
              entries: [{ name: '云杉溪谷', open: async () => island() }],
              warnings: [],
            }
      const source = new Landscape(await library.entries[index].open())
      const info = await source.prepare()
      if (generation !== ticket) return
      landscape = source
      queued = undefined
      send({
        type: 'ready',
        info,
        index,
        names: library.entries.map((entry) => entry.name),
        warning: library.warnings[0],
      })
    }
  } catch (error) {
    send({ type: 'error', message: message(error) })
  }
}
