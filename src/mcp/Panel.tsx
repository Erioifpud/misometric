import { useEffect, useRef, useState, type RefObject } from 'react'
import { Check, Copy, Cpu, Link2, LoaderCircle, Plug, ShieldCheck, X } from 'lucide-react'
import type { Viewer } from '../viewer'
import { desktop } from '../files'
import { runCommand, type Session } from './bridge'
import type { Answer, Command } from './tools'
import './panel.css'

const labels: Record<Command['name'], string> = {
  get_scene: '查看场景',
  preview: '读取预览',
  adjust_view: '调整视图',
  frame_scene: '调整构图',
  set_shader: '设置滤镜',
  clear_shader: '清除滤镜',
}
interface Props {
  open: boolean
  toggle: () => void
  viewer: RefObject<Viewer | null>
  canvas: RefObject<HTMLCanvasElement | null>
  filtered: boolean
}

export function McpPanel({ open, toggle, viewer, canvas, filtered }: Props) {
  const [session, setSession] = useState<Session>()
  const [busy, setBusy] = useState(false)
  const [glsl, setGlsl] = useState(false)
  const permissions = useRef({ enabled: false, shader: false })
  const [error, setError] = useState('')
  const [last, setLast] = useState('')
  const [copied, setCopied] = useState('')
  useEffect(() => {
    if (!copied) return
    const timer = window.setTimeout(() => setCopied(''), 2400)
    return () => clearTimeout(timer)
  }, [copied])
  useEffect(() => {
    if (!desktop) return
    const { api } = desktop
    const off = api.on('mcpCommand', async ({ id, command }) => {
      const access = permissions.current
      if (!access.enabled || !viewer.current || !canvas.current) return
      let answer: Answer
      try {
        answer = await runCommand(command, viewer.current, canvas.current, access)
      } catch (e) {
        answer = { error: true, text: e instanceof Error ? e.message : String(e) }
      }
      if (!access.enabled) return
      setLast(`${labels[command.name]} · ${answer.error ? '未应用' : '完成'}`)
      try {
        await api.call('mcpAnswer', { id, answer })
      } catch (e) {
        setError(String(e))
      }
    })
    function disconnect() {
      if (!permissions.current.enabled) return
      permissions.current.enabled = false
      void api.call('mcpStop')
    }
    window.addEventListener('pagehide', disconnect)
    return () => {
      off()
      window.removeEventListener('pagehide', disconnect)
      disconnect()
    }
  }, [canvas, viewer])

  function shaderPermission(enabled: boolean) {
    permissions.current.shader = enabled
    setGlsl(enabled)
    if (!enabled) viewer.current?.clearShader()
  }
  async function connect() {
    if (!desktop || busy) return
    setBusy(true)
    setError('')
    setLast('')
    setCopied('')
    try {
      if (session) {
        permissions.current.enabled = false
        shaderPermission(false)
        await desktop.api.call('mcpStop')
        setSession(undefined)
      } else {
        const details = (await desktop.api.call('mcpStart')) as Session
        permissions.current = { enabled: true, shader: false }
        setSession(details)
      }
    } catch (e) {
      setError(String(e))
    } finally {
      setBusy(false)
    }
  }
  async function copy(kind: 'config' | 'token' | 'url') {
    if (!desktop || !session) return
    const { url, token } = session
    const config = {
      mcpServers: { misometric: { type: 'http', url, headers: { Authorization: `Bearer ${token}` } } },
    }
    try {
      await desktop.clipboard.write({
        text: kind === 'config' ? JSON.stringify(config, null, 2) : session[kind],
      })
      setError('')
      setCopied(kind)
    } catch (e) {
      setError(String(e))
    }
  }
  return (
    <div className="anchor mcp" data-popup="">
      <button className="square" title="MCP 设置" aria-label="MCP 设置" aria-expanded={open} onClick={toggle}>
        <Plug />
        {session && <i className="online" />}
      </button>
      {open && (
        <section className="popup settings right mcp-panel" aria-label="MCP 设置">
          <div className="row">
            <strong>MCP 设置</strong>
            <button title="关闭" onClick={toggle}>
              <X />
            </button>
          </div>
          <div className="connection">
            <div className="row">
              <span>
                <Link2 />
                本机连接
              </span>
              {busy ? (
                <LoaderCircle className="loading" />
              ) : (
                <button
                  role="switch"
                  aria-label="启用 MCP"
                  aria-checked={!!session}
                  disabled={!desktop}
                  onClick={connect}
                />
              )}
            </div>
            <p>
              {!desktop
                ? '请在 Tiny.js 桌面版中开启 MCP。'
                : session
                  ? '已开启 · Streamable HTTP'
                  : '允许本机 AI 查看场景预览、调整取景和光照等画布设置。'}
            </p>
          </div>
          {session && (
            <>
              <button className="endpoint" onClick={() => copy('url')} title="复制服务地址">
                <code>{session.url}</code>
                {copied === 'url' ? <Check /> : <Copy />}
              </button>
              <div className="buttons">
                <button onClick={() => copy('config')}>
                  {copied === 'config' ? <Check /> : <Copy />}
                  {copied === 'config' ? '已复制配置' : '复制 MCP 配置'}
                </button>
                <button onClick={() => copy('token')}>
                  {copied === 'token' ? '已复制令牌' : '复制令牌'}
                </button>
              </div>
              <p>将配置粘贴到可信客户端，或填写地址和 Bearer 令牌。关闭连接后令牌失效。</p>
              <hr />
              <div className="row">
                <span>
                  <Cpu />
                  允许 GLSL 滤镜
                </span>
                <button
                  role="switch"
                  aria-label="允许 GLSL 滤镜"
                  aria-checked={glsl}
                  onClick={() => shaderPermission(!glsl)}
                />
              </div>
              <p>允许 AI 为视口和视口截图调色。蓝图全貌保留原始渲染。关闭后清除滤镜。</p>
              {filtered && (
                <button className="reset" onClick={() => viewer.current?.clearShader()}>
                  清除当前滤镜
                </button>
              )}
            </>
          )}
          {error && <p role="alert">{error}</p>}
          <footer>
            <ShieldCheck />
            {last || '仅本机访问 · 不开放文件读写'}
          </footer>
        </section>
      )}
    </div>
  )
}
