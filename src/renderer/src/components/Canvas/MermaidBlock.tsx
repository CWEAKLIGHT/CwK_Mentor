import React, { useEffect, useId, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { Code2, Eye, AlertTriangle, ZoomIn, ZoomOut, Maximize2, RotateCcw, X } from 'lucide-react'

interface MermaidBlockProps {
  chart: string
}

let mermaidLoader: Promise<typeof import('mermaid').default> | null = null
let lastThemeKey: 'dark' | 'paper' | null = null

async function getMermaid(isDark: boolean) {
  if (!mermaidLoader) {
    mermaidLoader = import('mermaid').then((m) => m.default)
  }
  const mermaid = await mermaidLoader
  const themeKey = isDark ? 'dark' : 'paper'
  if (lastThemeKey !== themeKey) {
    mermaid.initialize({
      startOnLoad: false,
      securityLevel: 'loose',
      theme: 'base',
      fontFamily: 'system-ui, -apple-system, "Segoe UI", "PingFang SC", "Microsoft YaHei", sans-serif',
      themeVariables: isDark
        ? {
            darkMode: true,
            background: 'transparent',
            primaryColor: '#1e293b',
            primaryTextColor: '#f1f5f9',
            primaryBorderColor: '#38bdf8',
            secondaryColor: '#0f172a',
            secondaryTextColor: '#e2e8f0',
            secondaryBorderColor: '#64748b',
            tertiaryColor: '#1e293b',
            lineColor: '#94a3b8',
            textColor: '#e2e8f0',
            mainBkg: '#1e293b',
            nodeBorder: '#38bdf8',
            clusterBkg: 'rgba(56, 189, 248, 0.08)',
            clusterBorder: '#38bdf8',
            edgeLabelBackground: '#191d24',
            fontSize: '14px'
          }
        : {
            darkMode: false,
            background: 'transparent',
            primaryColor: '#f0f9ff',
            primaryTextColor: '#0f172a',
            primaryBorderColor: '#0284c7',
            secondaryColor: '#f8fafc',
            secondaryTextColor: '#1e293b',
            secondaryBorderColor: '#94a3b8',
            tertiaryColor: '#f8fafc',
            lineColor: '#475569',
            textColor: '#1e293b',
            mainBkg: '#ffffff',
            nodeBorder: '#0284c7',
            clusterBkg: 'rgba(14, 165, 233, 0.06)',
            clusterBorder: '#0284c7',
            edgeLabelBackground: '#fbfaf7',
            fontSize: '14px'
          },
      flowchart: {
        useMaxWidth: false,
        htmlLabels: true,
        curve: 'basis',
        padding: 14
      }
    })
    lastThemeKey = themeKey
  }
  return mermaid
}

function detectDarkTheme(): boolean {
  if (typeof document === 'undefined') return false
  return Boolean(document.querySelector('.theme-ink'))
}

/**
 * 解析 Mermaid 生成的 SVG 原始逻辑宽高，用于独立无损矢量放大
 */
function parseSvgIntrinsicSize(svgMarkup: string): { w: number; h: number } | null {
  const vbMatch = svgMarkup.match(/viewBox=["']\s*([-\d.]+)[,\s]+([-\d.]+)[,\s]+([\d.]+)[,\s]+([\d.]+)\s*["']/i)
  if (vbMatch) {
    const w = Number(vbMatch[3])
    const h = Number(vbMatch[4])
    if (w > 0 && h > 0) return { w, h }
  }
  const wMatch = svgMarkup.match(/\bwidth=["']([\d.]+)(?:px)?["']/i)
  const hMatch = svgMarkup.match(/\bheight=["']([\d.]+)(?:px)?["']/i)
  if (wMatch && hMatch) {
    const w = Number(wMatch[1])
    const h = Number(hMatch[1])
    if (w > 0 && h > 0) return { w, h }
  }
  return null
}

export const MermaidBlock: React.FC<MermaidBlockProps> = React.memo(({ chart }) => {
  const reactId = useId().replace(/[^a-zA-Z0-9_-]/g, '')
  const [svg, setSvg] = useState<string>('')
  const [error, setError] = useState<string | null>(null)
  const [showSource, setShowSource] = useState(false)
  const [isDark, setIsDark] = useState<boolean>(detectDarkTheme)

  // 卡片内独立缩放（50% ~ 300%）
  const [inlineScale, setInlineScale] = useState<number>(100)
  // 全屏高清交互放大浮层
  const [lightboxOpen, setLightboxOpen] = useState(false)
  const [modalScale, setModalScale] = useState<number>(1.35)
  const [modalOffset, setModalOffset] = useState<{ x: number; y: number }>({ x: 0, y: 0 })
  const [draggingModal, setDraggingModal] = useState(false)

  const inlineWrapRef = useRef<HTMLDivElement | null>(null)

  useEffect(() => {
    const root = document.getElementById('root')
    if (!root) return
    const observer = new MutationObserver(() => {
      setIsDark(detectDarkTheme())
    })
    observer.observe(root, { attributes: true, subtree: true, attributeFilter: ['class'] })
    return () => observer.disconnect()
  }, [])

  useEffect(() => {
    let cancelled = false
    const trimmed = chart.trim()
    if (!trimmed) {
      setSvg('')
      setError(null)
      return
    }

    const renderId = `cwk-mermaid-${reactId}-${Date.now().toString(36)}`
    void getMermaid(isDark)
      .then((mermaid) => mermaid.render(renderId, trimmed))
      .then((res) => {
        if (!cancelled) {
          setSvg(res.svg)
          setError(null)
        }
      })
      .catch((err) => {
        if (!cancelled) {
          setSvg('')
          setError(err instanceof Error ? err.message : 'Mermaid 图表语法解析失败')
        }
      })

    return () => {
      cancelled = true
    }
  }, [chart, isDark, reactId])

  useEffect(() => {
    if (!lightboxOpen) return
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.stopPropagation()
        setLightboxOpen(false)
      }
    }
    window.addEventListener('keydown', onKey, true)
    return () => window.removeEventListener('keydown', onKey, true)
  }, [lightboxOpen])

  const intrinsic = svg ? parseSvgIntrinsicSize(svg) : null

  const openLightbox = () => {
    // 初始根据图表与视口比例自动给一个舒服清晰的放大倍率
    let initial = 1.35
    if (intrinsic && typeof window !== 'undefined') {
      const fitW = (window.innerWidth * 0.82) / intrinsic.w
      const fitH = (window.innerHeight * 0.72) / intrinsic.h
      initial = Math.max(0.8, Math.min(2.2, Math.min(fitW, fitH)))
    }
    setModalScale(Number(initial.toFixed(2)))
    setModalOffset({ x: 0, y: 0 })
    setLightboxOpen(true)
  }

  const startModalDrag = (e: React.PointerEvent<HTMLDivElement>) => {
    if (e.button !== 0) return
    e.preventDefault()
    setDraggingModal(true)
    const sx = e.clientX
    const sy = e.clientY
    const ox = modalOffset.x
    const oy = modalOffset.y
    const onMove = (ev: PointerEvent) => {
      setModalOffset({ x: ox + (ev.clientX - sx), y: oy + (ev.clientY - sy) })
    }
    const onUp = () => {
      setDraggingModal(false)
      window.removeEventListener('pointermove', onMove)
      window.removeEventListener('pointerup', onUp)
    }
    window.addEventListener('pointermove', onMove)
    window.addEventListener('pointerup', onUp)
  }

  const inlineSvgStyle: React.CSSProperties | undefined =
    intrinsic && inlineScale !== 100
      ? {
          width: `${Math.round(intrinsic.w * (inlineScale / 100))}px`,
          minWidth: `${Math.round(intrinsic.w * (inlineScale / 100))}px`
        }
      : undefined

  return (
    <>
      <div className="mentor-mermaid-card my-3 rounded-xl border overflow-hidden">
        <div className="mentor-code-header flex items-center justify-between gap-2 px-3 py-1.5 text-[11px] select-none">
          <span className="font-medium opacity-75">Mermaid 图表</span>

          <div className="flex items-center gap-1">
            {!showSource && svg && !error && (
              <>
                <div className="flex items-center gap-0.5 px-1 py-0.5 rounded-md bg-slate-500/10">
                  <button
                    type="button"
                    onClick={() => setInlineScale((s) => Math.max(50, s - 25))}
                    className="p-0.5 rounded hover:bg-slate-500/20 opacity-75 hover:opacity-100 transition"
                    title="缩小此 Mermaid 图表"
                  >
                    <ZoomOut className="w-3 h-3" />
                  </button>
                  <button
                    type="button"
                    onClick={() => setInlineScale(100)}
                    className="px-1 font-mono text-[10px] opacity-80 hover:opacity-100"
                    title="点击重置此图表缩放为 100%"
                  >
                    {inlineScale}%
                  </button>
                  <button
                    type="button"
                    onClick={() => setInlineScale((s) => Math.min(300, s + 25))}
                    className="p-0.5 rounded hover:bg-slate-500/20 opacity-75 hover:opacity-100 transition"
                    title="放大此 Mermaid 图表（不影响正文大小）"
                  >
                    <ZoomIn className="w-3 h-3" />
                  </button>
                </div>

                <button
                  type="button"
                  onClick={openLightbox}
                  className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded bg-sky-500/15 text-sky-600 dark:text-sky-300 hover:bg-sky-500/25 font-medium transition"
                  title="全屏高清放大查看此图表（支持滚轮缩放与鼠标拖拽）"
                >
                  <Maximize2 className="w-3 h-3" />
                  <span>放大</span>
                </button>
              </>
            )}

            <button
              type="button"
              onClick={() => setShowSource((v) => !v)}
              className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded hover:bg-slate-500/15 opacity-75 hover:opacity-100 transition"
              title={showSource ? '查看渲染图形' : '查看 Mermaid 源码'}
            >
              {showSource ? <Eye className="w-3 h-3" /> : <Code2 className="w-3 h-3" />}
              <span>{showSource ? '图形' : '源码'}</span>
            </button>
          </div>
        </div>

        {showSource || error ? (
          <div className="p-3">
            {error && (
              <div className="flex items-center gap-1.5 text-xs text-amber-600 dark:text-amber-400 mb-2">
                <AlertTriangle className="w-3.5 h-3.5 shrink-0" />
                <span>图表未能渲染，已回退源码：{error}</span>
              </div>
            )}
            <pre className="!m-0">
              <code>{chart}</code>
            </pre>
          </div>
        ) : svg ? (
          <div
            ref={inlineWrapRef}
            onDoubleClick={openLightbox}
            className="mentor-mermaid-svg p-4 overflow-auto flex min-h-[84px] cursor-zoom-in"
            style={{ justifyContent: inlineScale > 100 ? 'flex-start' : 'center' }}
            title="双击可全屏高清放大查看此图表"
          >
            <div
              className={`shrink-0 ${inlineScale !== 100 ? 'mentor-mermaid-scaled' : ''}`}
              style={inlineSvgStyle}
              dangerouslySetInnerHTML={{ __html: svg }}
            />
          </div>
        ) : (
          <div className="p-4 text-center text-xs opacity-60">正在绘制流程图…</div>
        )}
      </div>

      {/* 独立全屏高清查看浮层（通过 Portal 挂载到 body，不受侧栏或画布小窗裁切） */}
      {lightboxOpen &&
        svg &&
        typeof document !== 'undefined' &&
        createPortal(
          <div
            className="fixed inset-0 z-[95] flex flex-col bg-black/75 backdrop-blur-md select-none"
            onClick={() => setLightboxOpen(false)}
          >
            {/* 顶部独立缩放工具条 */}
            <div
              onClick={(e) => e.stopPropagation()}
              className="h-12 px-4 border-b border-white/10 bg-slate-950/70 text-slate-100 flex items-center justify-between gap-3 shrink-0"
            >
              <div className="flex items-center gap-2 text-xs font-medium">
                <Maximize2 className="w-3.5 h-3.5 text-sky-400" />
                <span>Mermaid 矢量高清预览</span>
                <span className="opacity-55 text-[11px]">（滚轮缩放 · 左键拖拽平移 · 双击复位 · Esc 关闭）</span>
              </div>

              <div className="flex items-center gap-1.5 text-xs">
                <button
                  type="button"
                  onClick={() => setModalScale((s) => Math.max(0.4, Number((s - 0.25).toFixed(2))))}
                  className="p-1.5 rounded-lg bg-white/10 hover:bg-white/20 transition"
                  title="缩小"
                >
                  <ZoomOut className="w-4 h-4" />
                </button>
                <span className="w-12 text-center font-mono text-[11px]">
                  {Math.round(modalScale * 100)}%
                </span>
                <button
                  type="button"
                  onClick={() => setModalScale((s) => Math.min(4.5, Number((s + 0.25).toFixed(2))))}
                  className="p-1.5 rounded-lg bg-white/10 hover:bg-white/20 transition"
                  title="放大"
                >
                  <ZoomIn className="w-4 h-4" />
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setModalScale(1.35)
                    setModalOffset({ x: 0, y: 0 })
                  }}
                  className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg bg-white/10 hover:bg-white/20 transition"
                  title="复位视角"
                >
                  <RotateCcw className="w-3.5 h-3.5" />
                  <span>复位</span>
                </button>
                <button
                  type="button"
                  onClick={() => setLightboxOpen(false)}
                  className="p-1.5 rounded-lg bg-rose-500/25 hover:bg-rose-500/40 text-rose-200 transition ml-1"
                  title="关闭预览 (Esc)"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>
            </div>

            {/* 可拖拽、可滚轮缩放的矢量舞台 */}
            <div
              onClick={(e) => e.stopPropagation()}
              onPointerDown={startModalDrag}
              onDoubleClick={() => {
                setModalScale(1.35)
                setModalOffset({ x: 0, y: 0 })
              }}
              onWheel={(e) => {
                e.preventDefault()
                const factor = e.deltaY < 0 ? 1.15 : 0.87
                setModalScale((s) => Math.max(0.4, Math.min(4.5, Number((s * factor).toFixed(2)))))
              }}
              className={`flex-1 overflow-hidden flex items-center justify-center ${
                draggingModal ? 'cursor-grabbing' : 'cursor-grab'
              }`}
            >
              <div
                className="rounded-2xl border p-6 shadow-2xl"
                style={{
                  transform: `translate(${modalOffset.x}px, ${modalOffset.y}px) scale(${modalScale})`,
                  transformOrigin: 'center center',
                  backgroundColor: isDark ? '#14171c' : '#fbfaf7',
                  borderColor: isDark ? 'rgba(248, 250, 252, 0.14)' : 'rgba(15, 23, 42, 0.12)'
                }}
                dangerouslySetInnerHTML={{ __html: svg }}
              />
            </div>
          </div>,
          document.body
        )}
    </>
  )
})
