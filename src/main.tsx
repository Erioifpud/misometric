import { useEffect, useRef, useState } from 'react'
import { createRoot } from 'react-dom/client'
import {
  Compass,
  Box,
  Camera,
  Check,
  ChevronDown,
  ChevronRight,
  MonitorCog,
  FileBox,
  FolderOpen,
  FolderUp,
  ImageDown,
  Layers3,
  LoaderCircle,
  Minus,
  Mouse,
  Palette,
  Plus,
  RotateCcw,
  RotateCw,
  Scan,
  SlidersHorizontal,
  Sparkles,
  Undo2,
  Square,
  SunMedium,
  Trees,
  Upload,
  X,
} from 'lucide-react'
import { Viewer, start, backgrounds } from './viewer'
import { McpPanel } from './mcp/Panel'
import { GraphicsPanel } from './GraphicsPanel'
import { isDark } from './mcp/bridge'
import { defaults, directions, cos, sin, recommendedUnit } from './render/view'
import { desktop, listenDrop, pickFiles, saveFile } from './files'
import './style.css'

const controls = desktop?.win
function Axis({ turn }: { turn: number }) {
  const c = cos[turn],
    s = sin[turn]
  return (
    <svg className="axis" viewBox="-54 -54 108 100" aria-label={`从${directions[turn]}观察`}>
      {[
        [c + s, c - s, 'X', '#dc775f'],
        [0, -2, 'Y', '#47a07e'],
        [s - c, c + s, 'Z', '#6098ca'],
      ].map(([x, y, label, color]) => (
        <g key={label} fill={String(color)}>
          <path d={`M0,0 L${Number(x) * 28},${Number(y) * 15}`} stroke={String(color)} strokeWidth="2" />
          <circle cx={Number(x) * 28} cy={Number(y) * 15} r="3.4" />
          <text x={Number(x) * 40} y={Number(y) * 21 + 4}>
            {label}
          </text>
        </g>
      ))}
      <circle r="4" fill="currentColor" />
    </svg>
  )
}

function App() {
  const canvas = useRef<HTMLCanvasElement>(null)
  const viewer = useRef<Viewer>(null)
  const [status, setStatus] = useState(start)
  const [menu, setMenu] = useState('')
  const [drop, setDrop] = useState(false)
  const { grid, background: bg } = status
  const [notice, setNotice] = useState('')
  const { scene, view, zoom, error, progress, exportPercent } = status
  const info = scene?.info
  const demo = info?.format === '示例场景'
  const pointer = useRef<{ x: number; y: number; id: number } | null>(null)
  const toggle = (name: string) => setMenu((old) => (old === name ? '' : name))
  const open = (folder: boolean) => {
    setMenu('')
    void viewer.current?.open(pickFiles(folder))
  }
  useEffect(() => {
    const engine = (viewer.current = new Viewer(canvas.current!, setStatus))
    void engine.open()
    const remove = listenDrop((files) => {
      setMenu('')
      void engine.open(files)
    }, setDrop)
    const resize = () => engine.resize()
    const keys = (e: KeyboardEvent) => {
      if ((e.target instanceof HTMLInputElement && e.key !== 'Escape') || e.ctrlKey || e.altKey || e.metaKey)
        return
      switch (e.key.toLowerCase()) {
        case 'escape':
          setMenu('')
          engine.dismiss()
          break
        case 'a':
          if (!e.repeat) {
            setMenu('')
            engine.compose()
          }
          break
        case 'q':
          engine.turn(-1)
          break
        case 'e':
          engine.turn(1)
          break
        case 'f':
          engine.reset(true)
          break
        case '0':
          engine.reset()
          break
        case '=':
        case '+':
          engine.zoom(1.25)
          break
        case '-':
          engine.zoom(0.8)
          break
        case 'arrowleft':
          engine.pan(60, 0)
          break
        case 'arrowright':
          engine.pan(-60, 0)
          break
        case 'arrowup':
          engine.pan(0, 60)
          break
        case 'arrowdown':
          engine.pan(0, -60)
          break
      }
    }
    window.addEventListener('resize', resize)
    window.addEventListener('keydown', keys)
    return () => {
      engine.close()
      remove()
      window.removeEventListener('resize', resize)
      window.removeEventListener('keydown', keys)
    }
  }, [])
  useEffect(() => {
    if (!notice) return
    const t = setTimeout(() => setNotice(''), 3400)
    return () => clearTimeout(t)
  }, [notice])
  const capture = async (full: boolean) => {
    if (!info || !canvas.current || !viewer.current) return
    setNotice('')
    const name = `${info.name}-${directions[view.turn]}${full ? '-全貌' : ''}.png`
    try {
      const blob = full
        ? await viewer.current.exportBlueprint()
        : await new Promise<Blob | null>((resolve) => canvas.current!.toBlob(resolve))
      if (!blob) throw new Error('无法生成图片')
      await saveFile(blob, name)
      setNotice(full ? '已导出蓝图全貌 PNG' : '已导出透明背景 PNG')
    } catch (e) {
      if (!(e instanceof Error && e.name === 'AbortError')) setNotice(String(e))
    }
  }
  const change = (values: Partial<typeof defaults>, moving = false) => viewer.current?.change(values, moving)
  return (
    <main
      className={`${isDark(bg) ? 'dark' : ''} ${!demo || zoom > 110 ? 'overlay' : ''}`}
      style={{ backgroundColor: bg }}
      onPointerDown={(e) => {
        if (!(e.target as HTMLElement).closest('[data-popup]')) setMenu('')
      }}
    >
      {grid && <div className="dots" />}
      <div
        className="stage"
        onWheel={(e) =>
          viewer.current?.zoom(
            Math.exp(Math.max(-0.48, Math.min(0.48, -e.deltaY * (e.deltaMode === 1 ? 0.05 : 0.00165)))),
            e.clientX,
            e.clientY,
          )
        }
        onPointerDown={(e) => {
          if (e.button !== 0 && e.button !== 1) return
          e.currentTarget.setPointerCapture(e.pointerId)
          pointer.current = { id: e.pointerId, x: e.clientX, y: e.clientY }
        }}
        onPointerMove={(e) => {
          const p = pointer.current
          if (p?.id !== e.pointerId) return
          viewer.current?.pan(e.clientX - p.x, e.clientY - p.y)
          p.x = e.clientX
          p.y = e.clientY
        }}
        onLostPointerCapture={() => (pointer.current = null)}
        onDoubleClick={() => viewer.current?.reset()}
      >
        <canvas
          ref={canvas}
          aria-label="等距场景"
          className={view.pixel && view.unit >= 4 ? 'pixel' : undefined}
        />
      </div>
      <header data-tiny-drag={controls ? '' : undefined}>
        <div className="identity">
          <div className="brand">
            <img src="/logo.svg" alt="" draggable={false} />
            Misometric
          </div>
          <i className="divider" />
          <div className="anchor title" data-popup="" data-tiny-nodrag="">
            <button className="scene" onClick={() => toggle('scene')} aria-expanded={menu === 'scene'}>
              <span>{scene?.names[scene.index] || '场景'}</span>
              {demo && <small>示例</small>}
              <ChevronDown size={15} />
            </button>
            {menu === 'scene' && info && (
              <section className="popup files">
                <div className="caption">
                  当前场景<span>{info.format}</span>
                </div>
                {scene.names.map((name, i) => (
                  <button
                    key={i}
                    onClick={() => {
                      setMenu('')
                      if (i !== scene.index) viewer.current?.select(i)
                    }}
                  >
                    <Layers3 />
                    <span>{name}</span>
                    {i === scene.index && <Check />}
                  </button>
                ))}
                <hr />
                <div className="meta">
                  {info.bounds
                    ? `${info.bounds.max.x - info.bounds.min.x + 1} × ${info.bounds.max.y - info.bounds.min.y + 1} × ${info.bounds.max.z - info.bounds.min.z + 1} 方块`
                    : `${info.count.toLocaleString()} 个区块`}
                </div>
                {!demo && (
                  <button
                    onClick={() => {
                      setMenu('')
                      void viewer.current?.open()
                    }}
                  >
                    <Trees />
                    返回示例
                  </button>
                )}
              </section>
            )}
          </div>
        </div>
        <div className="actions" data-tiny-nodrag="">
          <div className="split" data-popup="">
            <button onClick={() => open(false)} title="打开文件或 ZIP">
              <FolderOpen size={18} />
              打开文件
            </button>
            <button onClick={() => toggle('open')} title="更多打开方式" aria-expanded={menu === 'open'}>
              <ChevronDown size={15} />
            </button>
            {menu === 'open' && (
              <section className="popup files right">
                <button onClick={() => open(false)}>
                  <FileBox />
                  打开文件或 ZIP
                </button>
                <button onClick={() => open(true)}>
                  <FolderUp />
                  打开存档目录
                </button>
                <hr />
                <div className="meta">
                  Java 版存档 · 区域文件 · 建筑蓝图
                  <br />
                  支持直接拖放到画布
                </div>
              </section>
            )}
          </div>
          <button
            className="square"
            title="导出透明 PNG"
            aria-label="导出透明 PNG"
            disabled={!status.canCapture || status.composing}
            onClick={() => void capture(false)}
          >
            <Camera />
          </button>
          {info?.bounds && !demo && (
            <button
              className="square full-export"
              aria-label="导出蓝图全貌"
              title={`导出蓝图全貌 PNG · 方块宽 ${recommendedUnit * 2} px · 全部高度 · 透明留白`}
              disabled={exportPercent !== undefined || status.composing}
              onClick={() => void capture(true)}
            >
              <ImageDown />
              <span>导出全貌</span>
            </button>
          )}
          <McpPanel
            open={menu === 'mcp'}
            toggle={() => toggle('mcp')}
            viewer={viewer}
            canvas={canvas}
            filtered={status.filtered}
          />
          <div className="anchor" data-popup="">
            <button
              className="square"
              title="显示设置"
              aria-label="显示设置"
              aria-expanded={menu === 'settings' || menu === 'graphics'}
              onClick={() => (menu === 'graphics' ? setMenu('') : toggle('settings'))}
            >
              <SlidersHorizontal />
            </button>
            {menu === 'graphics' && (
              <GraphicsPanel
                view={view}
                change={(graphics, moving) => change({ graphics }, moving)}
                back={() => setMenu('settings')}
                close={() => setMenu('')}
              />
            )}
            {menu === 'settings' && info && (
              <section className="popup settings right">
                <div className="row">
                  <strong>显示设置</strong>
                  <button title="关闭" onClick={() => setMenu('')}>
                    <X size={16} />
                  </button>
                </div>
                <button className="advanced" onClick={() => setMenu('graphics')}>
                  <MonitorCog />
                  高级图形设置
                  <ChevronRight />
                </button>
                <label>
                  <Palette />
                  渲染风格
                </label>
                <div className="segments" role="group" aria-label="渲染风格">
                  <button aria-pressed={!view.pixel} onClick={() => change({ pixel: false })}>
                    柔和立体
                  </button>
                  <button aria-pressed={view.pixel} onClick={() => change({ pixel: true })}>
                    像素卡通
                  </button>
                </div>
                {view.pixel && (
                  <button
                    className="pixel-scale"
                    aria-pressed={view.unit === recommendedUnit}
                    onClick={() => viewer.current?.alignPixels()}
                  >
                    <Scan />
                    推荐倍率 · 方块宽 {recommendedUnit * 2} px{view.unit === recommendedUnit && <Check />}
                  </button>
                )}
                <label>
                  <Box />
                  观察方向
                </label>
                <div className="segments">
                  {directions.map((d, i) => (
                    <button key={d} aria-pressed={view.turn === i} onClick={() => change({ turn: i })}>
                      {d}
                    </button>
                  ))}
                </div>
                <label>
                  <SunMedium />
                  光源方向
                </label>
                <div className="segments">
                  {['西南', '东南', '东北', '西北'].map((d, i) => (
                    <button key={d} aria-pressed={view.sun === i} onClick={() => change({ sun: i })}>
                      {d}
                    </button>
                  ))}
                </div>
                <hr />
                <label>
                  剖切高度<output>{view.cut === Infinity ? '全部' : `Y ${view.cut}`}</output>
                  <input
                    type="range"
                    min={info.bottom}
                    max={info.top}
                    value={Math.min(info.top, view.cut)}
                    onChange={(e) =>
                      change(
                        { cut: e.target.valueAsNumber === info.top ? Infinity : e.target.valueAsNumber },
                        true,
                      )
                    }
                  />
                </label>
                {(
                  [
                    ['shade', '阴影浓度'],
                    ['edge', view.pixel ? '描边浓度' : '边缘明暗'],
                  ] as const
                ).map(([key, label]) => (
                  <label key={key}>
                    {label}
                    <output>{Math.round(view[key] * 100)}%</output>
                    <input
                      type="range"
                      min="0"
                      max="100"
                      value={Math.round(view[key] * 100)}
                      onChange={(e) => change({ [key]: e.target.valueAsNumber / 100 }, true)}
                    />
                  </label>
                ))}
                <hr />
                <div className="row">
                  画布背景
                  <div className="swatches">
                    {backgrounds.map((background, i) => (
                      <button
                        key={i}
                        title={['雾白', '米色', '浅蓝', '石墨'][i]}
                        aria-pressed={bg === background}
                        style={{ background }}
                        onClick={() => viewer.current?.setBackdrop(background, grid)}
                      />
                    ))}
                    <input
                      type="color"
                      title={`自定义背景 ${bg}`}
                      aria-label="自定义背景"
                      value={bg}
                      onChange={(event) => viewer.current?.setBackdrop(event.target.value, grid)}
                    />
                  </div>
                </div>
                <div className="row">
                  显示点阵
                  <button
                    role="switch"
                    aria-label="显示点阵"
                    aria-checked={grid}
                    onClick={() => viewer.current?.setBackdrop(bg, !grid)}
                  />
                </div>
                <button
                  className="reset"
                  onClick={() => {
                    change(defaults)
                    viewer.current?.setBackdrop(backgrounds[0], true)
                    viewer.current?.clearShader()
                  }}
                >
                  <RotateCcw size={14} />
                  恢复默认设置
                </button>
              </section>
            )}
          </div>
          {controls && (
            <div className="window-controls">
              <button title="最小化" aria-label="最小化" onClick={() => controls.minimize()}>
                <Minus />
              </button>
              <button title="最大化 / 还原" aria-label="最大化 / 还原" onClick={() => controls.zoom()}>
                <Square />
              </button>
              <button title="关闭窗口" aria-label="关闭窗口" onClick={() => controls.close()}>
                <X />
              </button>
            </div>
          )}
        </div>
      </header>
      <aside>
        {status.composing ? (
          <div className="toast exporting" role="status">
            <LoaderCircle className="loading" /> 正在分析构图和光照
            <button onClick={() => viewer.current?.cancelComposition()}>取消</button>
          </div>
        ) : exportPercent !== undefined ? (
          <div className="toast exporting">
            <ImageDown />
            <div>
              <div className="row">
                正在导出蓝图全貌<output>{exportPercent}%</output>
              </div>
              <progress aria-label="蓝图全貌导出进度" value={exportPercent} max={100} />
            </div>
            <button onClick={() => viewer.current?.cancelExport()} title="取消导出">
              取消
            </button>
          </div>
        ) : error ? (
          <div className="toast alert">
            {error}
            <button onClick={() => viewer.current?.dismiss()}>
              <X size={16} />
            </button>
          </div>
        ) : progress ? (
          <div className="toast">
            <LoaderCircle className="loading" />
            {progress}
          </div>
        ) : (
          notice && (
            <div className="toast">
              <ImageDown />
              {notice}
            </div>
          )
        )}
      </aside>
      <div className="hint">
        {demo ? (
          <>
            <Upload />
            拖入存档、目录或 ZIP
          </>
        ) : (
          <>
            <Mouse />
            拖动平移 · 滚轮缩放
          </>
        )}
      </div>
      <nav>
        <button title="向左旋转 (Q)" onClick={() => viewer.current?.turn(-1)}>
          <RotateCcw />
        </button>
        <button className="compass" title="观察方向" onClick={() => viewer.current?.turn(1)}>
          <Compass style={{ transform: `rotate(${view.turn * 90}deg)` }} />
          {directions[view.turn]}
        </button>
        <button title="向右旋转 (E)" onClick={() => viewer.current?.turn(1)}>
          <RotateCw />
        </button>
        <i className="divider" />
        <button title="缩小 (-)" onClick={() => viewer.current?.zoom(0.8)}>
          <Minus />
        </button>
        <button className="zoom" title="重置视图 (0)" onClick={() => viewer.current?.reset()}>
          {zoom < 1 ? zoom.toPrecision(2) : Math.round(zoom)}%
        </button>
        <button title="放大 (+)" onClick={() => viewer.current?.zoom(1.25)}>
          <Plus />
        </button>
        <i className="divider" />
        <button title="适应窗口 (F)" onClick={() => viewer.current?.reset(true)}>
          <Scan />
        </button>
        <i className="divider" />
        <button
          className="compose"
          aria-label="自动构图"
          title={`自动构图 (A) · 为${info?.bounds ? '主体' : '中心附近建筑'}调整取景、留白和光照`}
          disabled={!status.canCapture || status.composing || !!progress || exportPercent !== undefined}
          onClick={() => viewer.current?.compose()}
        >
          <Sparkles />
          <span>自动构图</span>
        </button>
        {status.canUndo && (
          <button
            title="撤销自动构图"
            aria-label="撤销自动构图"
            onClick={() => viewer.current?.undoComposition()}
          >
            <Undo2 />
          </button>
        )}
      </nav>
      <Axis turn={view.turn} />
      {drop && (
        <div className="drop">
          <div>
            <Upload size={32} />
            松开以打开存档或蓝图
          </div>
        </div>
      )}
    </main>
  )
}

createRoot(document.getElementById('root')!).render(<App />)
