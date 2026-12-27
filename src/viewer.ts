import ViewerWorker from './worker?worker&inline'
import type { InputFile } from './domain'
import { CanvasShader } from './render/shader'
import type { Reply, Request } from './protocol'
import { cos, defaults, fit, maxUnit, recommendedUnit, shift, sin, type View } from './render/view'

export type SceneInfo = Extract<Reply, { type: 'ready' }>
export interface Status {
  view: View
  zoom: number
  scene?: SceneInfo
  progress: string
  error: string
  canCapture: boolean
  background: string
  grid: boolean
  filtered: boolean
  composing?: boolean
  canUndo?: boolean
  exportPercent?: number
}
const initial: View = { ...defaults, width: innerWidth, height: innerHeight, x: 0, y: 0, z: 0, unit: 8 }
export const backgrounds = ['#f1f4f3', '#f6f2e8', '#e0edf4', '#252e36']
export const start: Status = {
  view: initial,
  zoom: 100,
  progress: '',
  error: '',
  canCapture: false,
  background: backgrounds[0],
  grid: true,
  filtered: false,
}
const text = (error: unknown) => (error instanceof Error ? error.message : String(error))

export class Viewer {
  private worker?: Worker
  private opening?: Worker
  private serial = 0
  private unit = 8
  private snapshot?: View
  private status = { ...start }
  private view = { ...initial }
  private timer = 0
  private requested?: View
  private raf = 0
  private last = -Infinity
  private fine = false
  private fitted = true
  private previous?: { view: View; fitted: boolean }
  private fileTicket = 0
  private exportId = 0
  private job?: PromiseWithResolvers<Blob>
  private shader?: CanvasShader
  private original?: ImageData
  private settled?: PromiseWithResolvers<void>
  constructor(
    private canvas: HTMLCanvasElement,
    private update: (s: Status) => void,
  ) {}

  private publish(data: Partial<Status>) {
    if (data.scene) this.snapshot = undefined
    this.status = {
      ...this.status,
      ...data,
      view: { ...this.view },
      zoom: (this.view.unit / this.unit) * 100,
    }
    this.update(this.status)
    if (
      this.settled &&
      !this.status.composing &&
      !this.status.progress &&
      (this.status.canCapture || this.status.error)
    ) {
      if (this.status.canCapture) this.settled.resolve()
      else this.settled.reject(new Error(this.status.error))
      this.settled = undefined
    }
  }

  get current() {
    return this.status
  }

  // Wait on the same final frame that enables the export button. The native
  // window can be in the background where animation callbacks are throttled.
  async whenReady() {
    if (this.status.canCapture && !this.status.composing && !this.status.progress) return
    if (this.status.error && !this.status.progress) throw new Error(this.status.error)
    const task = (this.settled ??= Promise.withResolvers<void>())
    const timeout = window.setTimeout(() => task.reject(new Error('画布仍在渲染，请稍后重试')), 15000)
    try {
      await task.promise
    } finally {
      clearTimeout(timeout)
      if (this.settled === task) this.settled = undefined
    }
  }

  setBackdrop(background: string, grid: boolean) {
    this.publish({ background: background.toLowerCase(), grid })
  }

  setShader(source: string) {
    const context = this.canvas.getContext('2d')!
    const shader = this.shader ?? new CanvasShader()
    try {
      shader.set(source)
      const image = this.original ?? context.getImageData(0, 0, this.canvas.width, this.canvas.height)
      shader.draw(image, context)
      this.original = image
      this.shader = shader
      this.publish({ filtered: true })
    } catch (error) {
      if (!this.shader) shader.dispose()
      throw error
    }
  }

  clearShader() {
    if (!this.shader) return
    this.shader.dispose()
    this.shader = undefined
    if (this.original && this.status.canCapture)
      this.canvas.getContext('2d')!.putImageData(this.original, 0, 0)
    this.original = undefined
    this.publish({ filtered: false })
  }

  async open(input?: Promise<InputFile[]>) {
    const ticket = ++this.fileTicket
    try {
      const files = input ? await input : []
      if (ticket !== this.fileTicket || (input && !files.length)) return
      this.cancelComposition()
      this.opening?.terminate()
      this.publish({ progress: '正在读取场景…', error: '' })
      const worker = (this.opening = new ViewerWorker())
      worker.onerror = (e) => {
        if (worker === this.worker) this.cancelExport()
        this.fail(worker, e.message || '渲染线程异常')
      }
      worker.onmessage = async ({ data }: MessageEvent<Reply>) => {
        if (data.type === 'read') {
          try {
            const bytes = await files[data.index].slice(data.start, data.end)
            worker.postMessage({ type: 'read', id: data.id, bytes } satisfies Request, [
              bytes.buffer as ArrayBuffer,
            ])
          } catch (e) {
            worker.postMessage({ type: 'read', id: data.id, error: text(e) } satisfies Request)
          }
        } else if (
          data.type === 'exportProgress' ||
          data.type === 'exportDone' ||
          data.type === 'exportError'
        ) {
          if (!this.job || data.id !== this.exportId || worker !== this.worker) return
          if (data.type === 'exportProgress') {
            this.publish({ exportPercent: data.percent })
            return
          }
          if (data.type === 'exportDone') this.job.resolve(data.blob)
          else this.job.reject(new Error(data.message))
          this.job = undefined
          this.publish({ exportPercent: undefined })
        } else if (data.type === 'composeError' || data.type === 'composed') {
          if (!this.status.composing || data.serial !== this.serial || worker !== this.worker) return
          if (data.type === 'composeError') {
            this.publish({ composing: false, error: data.message })
            return
          }
          this.previous ??= { view: this.view, fitted: this.fitted }
          this.view = data.view
          this.fitted = false
          this.publish({ composing: false, canUndo: true, canCapture: false })
          this.refresh()
        } else if (data.type === 'error') this.fail(worker, data.message)
        else if (data.type === 'ready') {
          this.cancelExport()
          if (this.worker !== worker) {
            this.worker?.terminate()
            this.worker = worker
            this.opening = undefined
          }
          this.previous = undefined
          this.publish({ scene: data, error: data.warning || '', composing: false, canUndo: false })
          this.view.cut = Infinity
          this.reset()
        } else if (data.serial === this.serial && worker === this.worker) {
          const { width, height, pixels } = data
          const canvas = this.canvas
          if (canvas.width !== width) canvas.width = width
          if (canvas.height !== height) canvas.height = height
          const image = new ImageData(new Uint8ClampedArray(pixels), width, height)
          const context = canvas.getContext('2d')!
          if (!this.shader || !data.final || !this.fine) context.putImageData(image, 0, 0)
          else {
            this.original = image
            try {
              this.shader.draw(image, context)
            } catch (error) {
              this.clearShader()
              context.putImageData(image, 0, 0)
              this.publish({ error: text(error) })
            }
          }
          this.snapshot = this.requested
          this.transform()
          this.publish({
            progress: this.opening
              ? '正在读取场景…'
              : data.final
                ? ''
                : data.done === data.total
                  ? '正在精绘…'
                  : `渲染进度 ${Math.floor((data.done / data.total) * 100)}%`,
            canCapture: this.fine && data.final,
            ...(data.warning ? { error: `部分区块无法读取：${data.warning}` } : {}),
          })
        }
      }
      worker.postMessage({
        type: 'open',
        files: files.map(({ path, size }) => ({ path, size })),
      } satisfies Request)
    } catch (e) {
      if (e instanceof Error && e.name === 'AbortError') return
      this.publish({ error: text(e), progress: '' })
    }
  }

  private fail(worker: Worker, error: string) {
    if (worker === this.opening) {
      worker.terminate()
      this.opening = undefined
    }
    this.publish({ error, progress: '', composing: false })
  }

  exportBlueprint() {
    if (this.job) return this.job.promise
    this.job = Promise.withResolvers<Blob>()
    this.publish({ exportPercent: 0, error: '' })
    this.worker!.postMessage({ type: 'export', id: ++this.exportId, view: this.view } satisfies Request)
    return this.job.promise
  }

  cancelExport() {
    if (!this.job) return
    this.worker?.postMessage({ type: 'cancelExport' } satisfies Request)
    this.job.reject(new DOMException('已取消全貌导出', 'AbortError'))
    this.job = undefined
    this.publish({ exportPercent: undefined })
  }

  select(index: number) {
    this.cancelComposition()
    this.publish({ progress: '切换场景…', error: '' })
    this.worker?.postMessage({ type: 'select', index } satisfies Request)
  }

  compose() {
    if (!this.status.canCapture || this.status.composing || this.status.progress || this.job) return
    this.publish({ composing: true, error: '' })
    this.worker!.postMessage({ type: 'compose', view: this.view, serial: ++this.serial } satisfies Request)
  }

  cancelComposition() {
    if (!this.status.composing) return
    this.worker?.postMessage({ type: 'cancelCompose' } satisfies Request)
    this.publish({ composing: false })
  }

  undoComposition() {
    if (!this.previous) return
    const { width, height } = this.view
    this.view = { ...this.previous.view, width, height, graphics: this.view.graphics }
    this.fitted = this.previous.fitted
    this.previous = undefined
    this.publish({ canUndo: false })
    this.refresh()
  }

  private draw(coarse: boolean) {
    const view = this.view
    this.fine = !coarse
    this.requested = { ...view }
    this.worker?.postMessage({
      type: 'view',
      view,
      ratio: devicePixelRatio,
      coarse,
      serial: ++this.serial,
    } satisfies Request)
  }

  private transform() {
    const old = this.snapshot,
      v = this.view
    if (!old || old.turn !== v.turn) return
    const c = cos[v.turn],
      s = sin[v.turn],
      dx = old.x - v.x,
      dz = old.z - v.z
    const x = ((c + s) * dx + (s - c) * dz) * v.unit
    const y = (((c - s) * dx + (s + c) * dz) * 0.5 + v.y - old.y) * v.unit
    this.canvas.style.transform = `translate(${x}px,${y}px) scale(${v.unit / old.unit})`
  }

  private refresh(interacting = false) {
    this.cancelComposition()
    clearTimeout(this.timer)
    cancelAnimationFrame(this.raf)
    this.fine = false
    this.publish({ canCapture: false })
    if (!interacting) return this.draw(false)
    this.raf = requestAnimationFrame((now) => {
      this.transform()
      if (now - this.last > 85) {
        this.draw(true)
        this.last = now
      }
    })
    this.timer = window.setTimeout(() => this.draw(false), 155)
  }

  pan(dx: number, dy: number) {
    shift(this.view, -dx, -dy)
    this.fitted = false
    this.refresh(true)
  }

  alignPixels() {
    this.view.unit = recommendedUnit
    this.fitted = false
    this.refresh()
  }

  zoom(factor: number, px = innerWidth / 2, py = innerHeight / 2) {
    const v = this.view
    const unit = Math.min(maxUnit, Math.max(Math.min(0.06, this.unit, v.unit), v.unit * factor))
    const scale = 1 - v.unit / unit
    shift(v, (px - v.width / 2) * scale, (py - v.height / 2) * scale)
    v.unit = unit
    this.fitted = false
    this.refresh(true)
  }

  change(settings: Partial<Omit<View, 'width' | 'height'>>, moving = false) {
    const v = this.view
    const old = v.cut
    Object.assign(v, settings)
    if (
      settings.unit !== undefined ||
      settings.x !== undefined ||
      settings.y !== undefined ||
      settings.z !== undefined
    )
      this.fitted = false
    if (settings.y === undefined && settings.cut !== undefined && this.status.scene) {
      const y = this.status.scene.info.center.y
      v.y += Math.min(y, v.cut) - Math.min(y, old)
    }
    this.refresh(moving)
  }

  turn(by: number) {
    this.change({ turn: (this.view.turn + by + 4) % 4 })
  }

  reset(all = false) {
    const info = this.status.scene?.info
    if (!info) return
    const v = this.view
    this.fitted = !all
    const auto = fit(info, v.width, v.height)
    this.unit = info.bounds || info.span < 130 ? auto : 5
    Object.assign(v, info.center)
    v.y = Math.min(v.y, v.cut)
    v.unit = all ? auto : this.unit
    if (all && !info.bounds) {
      v.x = info.midX
      v.z = info.midZ
    }
    this.refresh()
  }

  resize() {
    this.view.width = innerWidth
    this.view.height = innerHeight
    if (this.fitted) this.reset()
    else this.refresh(true)
  }

  dismiss() {
    this.cancelComposition()
    this.publish({ error: '' })
  }
  close() {
    this.shader?.dispose()
    this.settled?.reject(new Error('画布已关闭'))
    this.cancelExport()
    this.fileTicket++
    this.worker?.terminate()
    this.opening?.terminate()
    clearTimeout(this.timer)
    cancelAnimationFrame(this.raf)
  }
}
