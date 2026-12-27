import type { Viewer } from '../viewer'
import type { View } from '../render/view'
import { angles, lights, type Answer, type Command } from './tools'

export interface Message {
  id: number
  command: Command
}
export interface Session {
  url: string
  token: string
}

export function isDark(background: string) {
  const rgb = parseInt(background.slice(1), 16)
  return (rgb >> 16) * 0.299 + ((rgb >> 8) & 255) * 0.587 + (rgb & 255) * 0.114 < 134
}

// The AI sees the scene canvas, never the window, menus or local credentials.
function preview(canvas: HTMLCanvasElement, engine: Viewer) {
  const { background, grid, view } = engine.current
  const image = document.createElement('canvas')
  const ratio = Math.min(1, 960 / Math.max(view.width, view.height))
  image.width = Math.max(1, Math.round(view.width * ratio))
  image.height = Math.max(1, Math.round(view.height * ratio))
  const ctx = image.getContext('2d')!
  ctx.scale(ratio, ratio)
  ctx.fillStyle = background
  ctx.fillRect(0, 0, view.width, view.height)
  if (grid) {
    ctx.fillStyle = isDark(background) ? '#889baf38' : '#627c7b30'
    ctx.beginPath()
    for (let x = (view.width / 2) % 21; x < view.width; x += 21)
      for (let y = (view.height / 2) % 21; y < view.height; y += 21) {
        ctx.moveTo(x + 1, y)
        ctx.arc(x, y, 1, 0, 2 * Math.PI)
      }
    ctx.fill()
  }
  ctx.drawImage(canvas, 0, 0, view.width, view.height)
  return image.toDataURL('image/png').split(',')[1]
}

export async function runCommand(
  command: Command,
  engine: Viewer,
  canvas: HTMLCanvasElement,
  permissions: { enabled: boolean; shader: boolean },
): Promise<Answer> {
  const scene = engine.current.scene
  if (!scene) throw new Error('请先打开场景')
  if (command.name !== 'get_scene') await engine.whenReady()
  if (!permissions.enabled || engine.current.scene !== scene) throw new Error('连接已关闭或场景已切换')
  const { info } = scene
  switch (command.name) {
    case 'frame_scene': {
      const action = command.args.action
      if (action === 'compose') {
        if (engine.current.exportPercent !== undefined) throw new Error('正在导出蓝图，请稍后再构图')
        engine.compose()
      } else if (action === 'undo') {
        if (!engine.current.canUndo) throw new Error('没有可撤销的自动构图')
        engine.undoComposition()
      } else engine.reset(action === 'fit')
      break
    }
    case 'adjust_view': {
      const { background, grid, style, direction, light, cut, zoom, graphics, ...camera } = command.args
      const patch: Partial<View> = camera
      if (graphics) patch.graphics = { ...engine.current.view.graphics, ...graphics }
      if (cut !== undefined) {
        if (cut !== 'all' && (cut < info.bottom || cut > info.top))
          throw new Error(`剖切高度应在 ${info.bottom} 到 ${info.top} 之间`)
        patch.cut = cut === 'all' ? Infinity : cut
      }
      if (style !== undefined) patch.pixel = style === 'pixel'
      if (direction !== undefined) patch.turn = angles.indexOf(direction)
      if (light !== undefined) patch.sun = lights.indexOf(light)
      if (zoom !== undefined) patch.unit = zoom
      if (background !== undefined || grid !== undefined)
        engine.setBackdrop(background ?? engine.current.background, grid ?? engine.current.grid)
      if (Object.keys(patch).length) engine.change(patch)
      break
    }
    case 'set_shader':
      if (!permissions.shader) throw new Error('请先在 MCP 设置中允许 GLSL 滤镜')
      engine.setShader(command.args.source)
      break
    case 'clear_shader':
      engine.clearShader()
      break
  }
  if (command.name !== 'get_scene') await engine.whenReady()
  if (!permissions.enabled || engine.current.scene !== scene) throw new Error('连接已关闭或场景已切换')
  const { view, canCapture, composing, canUndo, filtered, grid, background, error } = engine.current
  if (command.name === 'frame_scene' && command.args.action === 'compose' && error) throw new Error(error)
  const { turn, sun, unit, cut, pixel, ...camera } = view
  const text = JSON.stringify({
    scene: {
      name: info.name,
      format: info.format,
      bounds: info.bounds,
      chunks: info.count,
      bottom: info.bottom,
      top: info.top,
    },
    view: {
      ...camera,
      direction: angles[turn],
      light: lights[sun],
      zoom: unit,
      cut: cut === Infinity ? 'all' : cut,
      style: pixel ? 'pixel' : 'smooth',
      grid,
      background,
    },
    shaderAllowed: permissions.shader,
    shaderActive: filtered,
    ready: canCapture && !composing,
    canUndo: !!canUndo,
  })
  return command.name === 'preview' ? { text, image: preview(canvas, engine) } : { text }
}
