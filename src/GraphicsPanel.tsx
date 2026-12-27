import { useState } from 'react'
import { ArrowLeft, Aperture, Layers, Lightbulb, Monitor, RotateCcw, X } from 'lucide-react'
import { balanced, type Graphics } from './render/graphics'
import type { View } from './render/view'
import { resolution } from './render/sampling'
import './graphics.css'

const presets: [string, Graphics][] = [
  ['流畅', { ...balanced, scale: 0.8, samples: 1, motionScale: 0.5, ao: 'off' }],
  ['均衡', balanced],
  [
    '精细',
    {
      ...balanced,
      shadows: 'hard',
      ao: 'ray',
      reflections: 'water',
      liveReflections: true,
      fxaa: true,
      clarity: 0.12,
    },
  ],
  [
    '极致',
    {
      ...balanced,
      scale: 1.25,
      samples: 9,
      rays: 8,
      ao: 'ray',
      aoRadius: 6,
      shadows: 'soft',
      reflections: 'materials',
      liveReflections: true,
      distance: 16,
      clarity: 0.14,
      glow: 0.18,
    },
  ],
]
const tabs = [
  ['画质', Monitor],
  ['光照', Lightbulb],
  ['反射', Layers],
  ['后期', Aperture],
] as const
interface Props {
  view: View
  back: () => void
  close: () => void
  change: (graphics: Graphics, moving?: boolean) => void
}

type Keys<T> = { [K in keyof Graphics]: Graphics[K] extends T ? K : never }[keyof Graphics]
export function GraphicsPanel({ view, change, back, close }: Props) {
  const [tab, selectTab] = useState(0)
  const g = view.graphics
  const crisp = view.pixel && view.unit >= 4
  const { width, height, limited, grid } = resolution(view, devicePixelRatio)
  const trace = g.shadows === 'hard' || g.shadows === 'soft' || g.reflections !== 'off'
  const expensive = g.ao === 'ray' || g.shadows === 'soft'
  const active = presets.findIndex(([, preset]) =>
    (Object.keys(g) as (keyof Graphics)[]).every((key) => g[key] === preset[key]),
  )
  function toggle(key: Keys<boolean>, label: string, disabled = false) {
    return (
      <div className="row">
        <span>{label}</span>
        <button
          role="switch"
          aria-label={label}
          aria-checked={!disabled && g[key]}
          disabled={disabled}
          onClick={() => change({ ...g, [key]: !g[key] })}
        />
      </div>
    )
  }
  function slider(
    key: Keys<number>,
    title: string,
    min: number,
    max: number,
    step: number,
    disabled = false,
  ) {
    const value = g[key]
    return (
      <label>
        {title}
        <output>
          {key === 'exposure'
            ? `${value > 0 ? '+' : ''}${value.toFixed(1)} EV`
            : step === 1
              ? `${value} 格`
              : `${Math.round(value * 100)}%`}
        </output>
        <input
          type="range"
          aria-label={title}
          value={value}
          min={min}
          max={max}
          step={step}
          disabled={disabled}
          onChange={(e) => change({ ...g, [key]: e.target.valueAsNumber }, true)}
        />
      </label>
    )
  }
  function choices<K extends keyof Graphics>(
    key: K,
    title: string,
    items: [Graphics[K], string][],
    disabled = false,
  ) {
    return (
      <div className="choice">
        <div>{title}</div>
        <div role="group" aria-label={title} className="segments">
          {items.map(([v, label]) => (
            <button
              key={label}
              disabled={disabled}
              aria-pressed={g[key] === v}
              onClick={() => change({ ...g, [key]: v })}
            >
              {label}
            </button>
          ))}
        </div>
      </div>
    )
  }
  return (
    <section className="popup settings right graphics" aria-label="高级图形设置">
      <div className="row">
        <button onClick={back} title="返回显示设置">
          <ArrowLeft />
        </button>
        <strong>高级图形设置</strong>
        <button title="关闭" onClick={close}>
          <X />
        </button>
      </div>
      <div className="quality">
        <div className="row">
          画质预设<output>{active < 0 ? '自定义' : presets[active][0]}</output>
        </div>
        <div className="profiles">
          {presets.map(([title, preset], i) => (
            <button key={title} aria-pressed={active === i} onClick={() => change(preset)}>
              <span aria-hidden="true">
                {[0, 1, 2, 3].map((n) => (
                  <i key={n} style={{ height: 5 + n * 3, opacity: n > i ? 0.23 : 1 }} />
                ))}
              </span>
              {title}
            </button>
          ))}
        </div>
      </div>
      <div className="tabs" role="group" aria-label="图形选项">
        {tabs.map(([title, Icon], i) => (
          <button key={title} onClick={() => selectTab(i)} aria-pressed={tab === i}>
            <Icon />
            {title}
          </button>
        ))}
      </div>
      <div className="options" key={tab}>
        {tab === 0 && (
          <>
            {slider('scale', '渲染比例', 0.5, 1.5, 0.05, crisp)}
            {choices(
              'samples',
              '静态采样数',
              [
                [1, '1×'],
                [4, '4×'],
                [9, '9×'],
              ],
              crisp,
            )}
            {toggle('quick', '快速初次渲染')}
            {toggle('fxaa', '抗锯齿 · FXAA', view.pixel)}
            {slider('motionScale', '交互渲染比例', 0.25, 1, 0.05)}
            <p>
              {crisp
                ? '像素卡通近景采用原生网格和单次采样，保留清晰描边。'
                : '静止后按每像素采样数精绘。渲染比例影响视口和截图，不改变全貌尺寸。'}
            </p>
          </>
        )}
        {tab === 1 && (
          <>
            {choices('shadows', '投影方式', [
              ['off', '关闭'],
              ['classic', '经典'],
              ['hard', '光追硬影'],
              ['soft', '光追软影'],
            ])}
            {choices('ao', '环境光遮蔽 · AO', [
              ['off', '关闭'],
              ['contact', '接触'],
              ['ray', '光线追踪'],
            ])}
            {g.ao !== 'off' && slider('aoStrength', '遮蔽强度', 0, 1, 0.05)}
            {g.ao === 'ray' && slider('aoRadius', '遮蔽半径', 1, 8, 1)}
            {expensive &&
              choices('rays', '每点光线数', [
                [1, '1 条'],
                [4, '4 条'],
                [8, '8 条'],
              ])}
            {trace && slider('distance', '阴影与反射距离', 2, 16, 1)}
            <p>沿方块顶面追踪光线。软影与光追遮蔽共用光线数，采样越多，静态精绘越慢。</p>
          </>
        )}
        {tab === 2 && (
          <>
            {choices('reflections', '反射表面', [
              ['off', '关闭'],
              ['water', '仅水面'],
              ['materials', '水面与材质'],
            ])}
            {toggle('liveReflections', '移动时实时反射', g.reflections === 'off')}
            {slider('reflectivity', '反射强度', 0, 1, 0.05, g.reflections === 'off')}
            {slider('distance', '阴影与反射距离', 2, 16, 1, g.reflections === 'off')}
            <p>
              根据观察方向计算顶面单次反射。材质模式包含玻璃与金属；关闭实时反射时仅在静止和全貌导出时绘制。
            </p>
          </>
        )}
        {tab === 3 && (
          <>
            {slider('exposure', '曝光', -1, 1, 0.1)}
            {slider('saturation', '饱和度', 0, 2, 0.05)}
            {slider('clarity', '清晰度', 0, 1, 0.05, view.pixel)}
            {slider('glow', '高光柔光', 0, 1, 0.05, view.pixel)}
            <p>
              {view.pixel
                ? '像素卡通保留曝光和饱和度，不模糊边缘。'
                : '在自定义 GLSL 滤镜之前应用。后期效果也会写入蓝图全貌。'}
            </p>
          </>
        )}
      </div>
      <div className="summary">
        <span>
          {width} × {height} · {grid * grid}×{limited ? ' · 已限幅' : ''}
        </span>
        <button onClick={() => change(balanced)} title="恢复均衡画质">
          <RotateCcw />
          重置
        </button>
      </div>
    </section>
  )
}
