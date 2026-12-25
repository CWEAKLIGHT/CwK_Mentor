import React, { useEffect, useRef, useState } from 'react'
import type { ReaderInkPoint, ReaderInkStroke } from '../../../../shared/types'
import { getPenMappedAction, resolvePenButtons } from '../../../../shared/penButton'
import { useAppStore } from '../../store/useAppStore'

export type ReaderInkMode = 'browse' | 'highlighter' | 'pen' | 'eraser' | 'region_select'

interface ReaderInkOverlayProps {
  mode: ReaderInkMode
  color: string
  width: number
  strokes: ReaderInkStroke[]
  scrollContainerRef?: React.RefObject<HTMLDivElement | null>
  onChangeStrokes: (next: ReaderInkStroke[]) => void
  onRegionCaptured?: (dataUrl: string, anchor: { x: number; y: number }) => void
}

function buildSvgPath(points: ReaderInkPoint[], w: number, h: number): string {
  if (points.length === 0) return ''
  if (points.length === 1) {
    const x = points[0].rx * w
    const y = points[0].ry * h
    return `M ${x.toFixed(1)} ${y.toFixed(1)} L ${(x + 0.5).toFixed(1)} ${(y + 0.5).toFixed(1)}`
  }
  const parts: string[] = []
  parts.push(`M ${(points[0].rx * w).toFixed(1)} ${(points[0].ry * h).toFixed(1)}`)
  for (let i = 1; i < points.length - 1; i++) {
    const x1 = points[i].rx * w
    const y1 = points[i].ry * h
    const xm = ((points[i].rx + points[i + 1].rx) * 0.5) * w
    const ym = ((points[i].ry + points[i + 1].ry) * 0.5) * h
    parts.push(`Q ${x1.toFixed(1)} ${y1.toFixed(1)} ${xm.toFixed(1)} ${ym.toFixed(1)}`)
  }
  const last = points[points.length - 1]
  parts.push(`L ${(last.rx * w).toFixed(1)} ${(last.ry * h).toFixed(1)}`)
  return parts.join(' ')
}

function isPointNearStroke(
  px: number,
  py: number,
  stroke: ReaderInkStroke,
  w: number,
  h: number,
  thresholdPx: number
): boolean {
  const thSq = thresholdPx * thresholdPx
  for (const pt of stroke.points) {
    const dx = pt.rx * w - px
    const dy = pt.ry * h - py
    if (dx * dx + dy * dy <= thSq) return true
  }
  return false
}

const CommittedReaderStrokes: React.FC<{
  strokes: ReaderInkStroke[]
  w: number
  h: number
  isInkTheme: boolean
}> = React.memo(({ strokes, w, h, isInkTheme }) => (
  <>
    {strokes.map((st) => {
      const isHighlighter = st.tool === 'highlighter'
      return (
        <path
          key={st.id}
          d={buildSvgPath(st.points, w, h)}
          fill="none"
          stroke={st.color}
          strokeWidth={st.width}
          strokeOpacity={isHighlighter && isInkTheme ? Math.max(0.42, st.opacity) : st.opacity}
          strokeLinecap="round"
          strokeLinejoin="round"
          style={
            isHighlighter
              ? { mixBlendMode: isInkTheme ? 'screen' : 'multiply' }
              : undefined
          }
        />
      )
    })}
  </>
))

/**
 * 覆盖在 Markdown 正文容器上的透明数位板手写批注层：
 * - 复用草稿画布同款 OneNote 悬板笔尖点（dot / ring / crossdot / glow）
 * - 完整支持数位板三键侧键映射（侧键橡皮擦、撤销、拖屏滚动、局部框选截图问导师）
 * - 动态书写笔迹直接更新单个 <path> DOM，历史笔迹 React.memo 隔离，书写期间零 React 重渲染
 */
export const ReaderInkOverlay: React.FC<ReaderInkOverlayProps> = ({
  mode,
  color,
  width,
  strokes,
  scrollContainerRef,
  onChangeStrokes,
  onRegionCaptured
}) => {
  const settings = useAppStore((s) => s.settings)
  const isInkTheme = settings.canvas.theme === 'ink'
  const svgRef = useRef<SVGSVGElement | null>(null)
  const svgRectRef = useRef<DOMRect | null>(null)
  const draftPathRef = useRef<SVGPathElement | null>(null)
  const draftRafRef = useRef<number | null>(null)
  const cursorDotRef = useRef<HTMLDivElement | null>(null)
  const tempEraserHoverRef = useRef(false)

  const [box, setBox] = useState<{ w: number; h: number }>({ w: 800, h: 600 })
  const [cursorVisible, setCursorVisible] = useState(false)
  const [tempEraserHover, setTempEraserHover] = useState(false)
  const [selectBox, setSelectBox] = useState<{
    startX: number
    startY: number
    curX: number
    curY: number
    startClientX: number
    startClientY: number
    curClientX: number
    curClientY: number
  } | null>(null)

  const activeOpRef = useRef<'none' | 'draw' | 'erase' | 'pan' | 'region'>('none')
  const draftRef = useRef<ReaderInkStroke | null>(null)
  const strokesRef = useRef<ReaderInkStroke[]>(strokes)
  strokesRef.current = strokes
  const panStateRef = useRef<{ startY: number; startScrollTop: number }>({
    startY: 0,
    startScrollTop: 0
  })

  useEffect(() => {
    const el = svgRef.current
    if (!el) return
    const update = () => {
      const rect = el.getBoundingClientRect()
      svgRectRef.current = rect
      if (rect.width > 10 && rect.height > 10) {
        setBox((prev) =>
          Math.abs(prev.w - rect.width) < 0.5 && Math.abs(prev.h - rect.height) < 0.5
            ? prev
            : { w: rect.width, h: rect.height }
        )
      }
    }
    update()
    const ro = new ResizeObserver(update)
    ro.observe(el)
    return () => {
      ro.disconnect()
      if (draftRafRef.current !== null) cancelAnimationFrame(draftRafRef.current)
    }
  }, [])

  const flushDraftPathDom = () => {
    draftRafRef.current = null
    const pathEl = draftPathRef.current
    const draft = draftRef.current
    if (!pathEl) return
    if (!draft) {
      pathEl.setAttribute('d', '')
      return
    }
    const rect = svgRectRef.current
    const w = rect?.width || box.w
    const h = rect?.height || box.h
    const isHighlighter = draft.tool === 'highlighter'
    pathEl.setAttribute('stroke', draft.color)
    pathEl.setAttribute('stroke-width', String(draft.width))
    pathEl.setAttribute(
      'stroke-opacity',
      String(isHighlighter && isInkTheme ? Math.max(0.42, draft.opacity) : draft.opacity)
    )
    pathEl.style.mixBlendMode = isHighlighter ? (isInkTheme ? 'screen' : 'multiply') : ''
    pathEl.setAttribute('d', buildSvgPath(draft.points, w, h))
  }

  const scheduleDraftPathDom = () => {
    if (draftRafRef.current !== null) return
    draftRafRef.current = requestAnimationFrame(flushDraftPathDom)
  }

  const getLocalCoord = (clientX: number, clientY: number, rectOverride?: DOMRect | null) => {
    const rect = rectOverride || svgRectRef.current || svgRef.current!.getBoundingClientRect()
    const x = Math.max(0, Math.min(rect.width, clientX - rect.left))
    const y = Math.max(0, Math.min(rect.height, clientY - rect.top))
    return {
      x,
      y,
      rx: rect.width > 0 ? Math.round((x / rect.width) * 100000) / 100000 : 0,
      ry: rect.height > 0 ? Math.round((y / rect.height) * 100000) / 100000 : 0,
      w: rect.width,
      h: rect.height
    }
  }

  const updateCursorVisual = (e: React.PointerEvent<SVGSVGElement>, refreshRect = false) => {
    const rect =
      refreshRect && svgRef.current
        ? (svgRectRef.current = svgRef.current.getBoundingClientRect())
        : svgRectRef.current || (svgRef.current ? (svgRectRef.current = svgRef.current.getBoundingClientRect()) : null)
    if (rect && cursorDotRef.current) {
      cursorDotRef.current.style.transform = `translate3d(${e.clientX - rect.left}px, ${e.clientY - rect.top}px, 0)`
    }
    const bindings = resolvePenButtons(settings.canvas)
    const mapped = getPenMappedAction(e, bindings)
    const nextHover = mapped === 'eraser'
    if (nextHover !== tempEraserHoverRef.current) {
      tempEraserHoverRef.current = nextHover
      setTempEraserHover(nextHover)
    }
    return rect
  }

  const eraseAt = (x: number, y: number, w: number, h: number) => {
    const cur = strokesRef.current
    const kept = cur.filter((st) => !isPointNearStroke(x, y, st, w, h, 20))
    if (kept.length !== cur.length) {
      strokesRef.current = kept
      onChangeStrokes(kept)
    }
  }

  const handlePointerDown = (e: React.PointerEvent<SVGSVGElement>) => {
    if (mode === 'browse') return
    const rect = updateCursorVisual(e, true)

    const bindings = resolvePenButtons(settings.canvas)
    const mappedAction = getPenMappedAction(e, bindings)

    // 先处理数位板侧键/橡皮键/中键映射（跟草稿画布手感完全一致）
    if (mappedAction === 'undo') {
      e.preventDefault()
      e.stopPropagation()
      if (strokesRef.current.length > 0) {
        onChangeStrokes(strokesRef.current.slice(0, -1))
      }
      return
    }
    if (mappedAction === 'none') {
      return
    }

    let op: 'draw' | 'erase' | 'pan' | 'region' = 'draw'
    if (mappedAction === 'eraser' || mode === 'eraser') {
      op = 'erase'
    } else if (mappedAction === 'region_select' || mode === 'region_select') {
      op = 'region'
    } else if (mappedAction === 'pan') {
      op = 'pan'
    } else {
      if (e.button !== 0) return
      op = 'draw'
    }

    e.preventDefault()
    e.stopPropagation()
    try {
      svgRef.current?.setPointerCapture(e.pointerId)
    } catch {}

    const pt = getLocalCoord(e.clientX, e.clientY, rect)
    activeOpRef.current = op

    if (op === 'erase') {
      if (!tempEraserHoverRef.current) {
        tempEraserHoverRef.current = true
        setTempEraserHover(true)
      }
      eraseAt(pt.x, pt.y, pt.w, pt.h)
      return
    }

    if (op === 'pan') {
      panStateRef.current = {
        startY: e.clientY,
        startScrollTop: scrollContainerRef?.current?.scrollTop || 0
      }
      return
    }

    if (op === 'region') {
      setSelectBox({
        startX: pt.x,
        startY: pt.y,
        curX: pt.x,
        curY: pt.y,
        startClientX: e.clientX,
        startClientY: e.clientY,
        curClientX: e.clientX,
        curClientY: e.clientY
      })
      return
    }

    // 正常落笔（钢笔 / 荧光笔）— 直接操作单个 <path> DOM，零 React 重渲染
    const isRedOverride = mappedAction === 'red_pen'
    const drawTool = isRedOverride ? 'pen' : mode === 'highlighter' ? 'highlighter' : 'pen'
    const next: ReaderInkStroke = {
      id: `rink_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
      tool: drawTool,
      color: isRedOverride ? '#ef4444' : color,
      width: drawTool === 'highlighter' ? Math.max(14, width) : width,
      opacity: drawTool === 'highlighter' ? 0.34 : 0.92,
      points: [{ rx: pt.rx, ry: pt.ry }]
    }
    draftRef.current = next
    flushDraftPathDom()
  }

  const handlePointerMove = (e: React.PointerEvent<SVGSVGElement>) => {
    if (mode === 'browse') return
    const rect = updateCursorVisual(e, false)

    const op = activeOpRef.current
    if (op === 'none') return

    if (op === 'erase') {
      const pt = getLocalCoord(e.clientX, e.clientY, rect)
      eraseAt(pt.x, pt.y, pt.w, pt.h)
      return
    }

    if (op === 'pan') {
      const scroller = scrollContainerRef?.current
      if (scroller) {
        const dy = e.clientY - panStateRef.current.startY
        scroller.scrollTop = panStateRef.current.startScrollTop - dy
      }
      return
    }

    if (op === 'region') {
      const pt = getLocalCoord(e.clientX, e.clientY, rect)
      setSelectBox((prev) =>
        prev
          ? {
              ...prev,
              curX: pt.x,
              curY: pt.y,
              curClientX: e.clientX,
              curClientY: e.clientY
            }
          : null
      )
      return
    }

    if (op === 'draw' && draftRef.current) {
      const nativeEv = e.nativeEvent
      const coalesced =
        typeof nativeEv.getCoalescedEvents === 'function' ? nativeEv.getCoalescedEvents() : [nativeEv]
      const pts = draftRef.current.points
      let added = false
      for (let i = 0; i < coalesced.length; i++) {
        const ev = coalesced[i]
        const pt = getLocalCoord(ev.clientX, ev.clientY, rect)
        const last = pts[pts.length - 1]
        const dx = (pt.rx - last.rx) * pt.w
        const dy = (pt.ry - last.ry) * pt.h
        if (dx * dx + dy * dy < 3.2) continue
        pts.push({ rx: pt.rx, ry: pt.ry })
        added = true
      }
      if (added) {
        scheduleDraftPathDom()
      }
    }
  }

  const finishOp = () => {
    const op = activeOpRef.current
    activeOpRef.current = 'none'
    if (tempEraserHoverRef.current) {
      tempEraserHoverRef.current = false
      setTempEraserHover(false)
    }

    if (op === 'draw' && draftRef.current) {
      if (draftRafRef.current !== null) {
        cancelAnimationFrame(draftRafRef.current)
        draftRafRef.current = null
      }
      const committed = draftRef.current
      draftRef.current = null
      if (draftPathRef.current) {
        draftPathRef.current.setAttribute('d', '')
      }
      onChangeStrokes([...strokesRef.current, committed])
      return
    }

    if (op === 'region' && selectBox) {
      const x = Math.min(selectBox.startClientX, selectBox.curClientX)
      const y = Math.min(selectBox.startClientY, selectBox.curClientY)
      const w = Math.abs(selectBox.curClientX - selectBox.startClientX)
      const h = Math.abs(selectBox.curClientY - selectBox.startClientY)
      setSelectBox(null)

      if (w >= 24 && h >= 24 && onRegionCaptured) {
        // 等选框从画面消失 2 帧后再截屏，画面干净无蓝色虚线框
        requestAnimationFrame(() => {
          requestAnimationFrame(() => {
            void window.cwk
              .captureWindowRect({ x, y, width: w, height: h })
              .then((dataUrl) => {
                if (dataUrl) {
                  onRegionCaptured(dataUrl, { x: x + w / 2, y: y + h })
                }
              })
          })
        })
      }
    }
  }

  const interactive = mode !== 'browse'
  const useCustomPenCursor =
    mode === 'pen' || mode === 'highlighter' || mode === 'eraser'

  const cursorPreset = settings.canvas.cursorPreset || 'dot'
  const cursorSize = Math.max(4, Math.min(24, settings.canvas.cursorSize || 8))
  const isShowingEraser = mode === 'eraser' || tempEraserHover
  const activeCursorColor = color

  const selLeft = selectBox ? Math.min(selectBox.startX, selectBox.curX) : 0
  const selTop = selectBox ? Math.min(selectBox.startY, selectBox.curY) : 0
  const selWidth = selectBox ? Math.abs(selectBox.curX - selectBox.startX) : 0
  const selHeight = selectBox ? Math.abs(selectBox.curY - selectBox.startY) : 0

  return (
    <>
      <svg
        ref={svgRef}
        onContextMenu={(e) => {
          if (interactive) e.preventDefault()
        }}
        onPointerEnter={(e) => {
          if (!interactive) return
          updateCursorVisual(e, true)
          setCursorVisible(true)
        }}
        onPointerLeave={() => {
          setCursorVisible(false)
          if (tempEraserHoverRef.current) {
            tempEraserHoverRef.current = false
            setTempEraserHover(false)
          }
        }}
        onPointerDown={handlePointerDown}
        onPointerMove={handlePointerMove}
        onPointerUp={finishOp}
        onPointerCancel={finishOp}
        className={`absolute inset-0 w-full h-full z-10 ${
          interactive ? 'pointer-events-auto touch-none' : 'pointer-events-none'
        } ${
          useCustomPenCursor
            ? 'ink-hide-cursor'
            : mode === 'region_select'
              ? 'cursor-crosshair'
              : ''
        }`}
      >
        <CommittedReaderStrokes strokes={strokes} w={box.w} h={box.h} isInkTheme={isInkTheme} />
        <path ref={draftPathRef} fill="none" strokeLinecap="round" strokeLinejoin="round" />

        {/* 局部框选问导师时的虚线框 */}
        {selectBox && selWidth > 4 && selHeight > 4 && (
          <rect
            x={selLeft}
            y={selTop}
            width={selWidth}
            height={selHeight}
            rx={6}
            fill="rgba(14, 165, 233, 0.12)"
            stroke="#0ea5e9"
            strokeWidth={1.8}
            strokeDasharray="6 4"
          />
        )}
      </svg>

      {/* 与草稿画布像素级一致的 OneNote 风格零延迟悬板笔尖点 */}
      {useCustomPenCursor && (
        <div
          ref={cursorDotRef}
          className="pointer-events-none absolute top-0 left-0 z-20 will-change-transform"
          style={{
            opacity: cursorVisible ? 1 : 0,
            transition: 'opacity 80ms ease-out'
          }}
        >
          {isShowingEraser ? (
            <div
              className="-translate-x-1/2 -translate-y-1/2 rounded-full border-2 border-dashed"
              style={{
                width: Math.max(16, cursorSize * 2),
                height: Math.max(16, cursorSize * 2),
                borderColor: isInkTheme ? 'rgba(226,232,240,0.85)' : 'rgba(51,65,85,0.75)',
                backgroundColor: isInkTheme ? 'rgba(255,255,255,0.08)' : 'rgba(15,23,42,0.06)'
              }}
            />
          ) : cursorPreset === 'ring' ? (
            <div
              className="-translate-x-1/2 -translate-y-1/2 rounded-full border-2"
              style={{
                width: cursorSize + 4,
                height: cursorSize + 4,
                borderColor: activeCursorColor,
                boxShadow: isInkTheme ? '0 0 0 1px rgba(0,0,0,0.45)' : '0 0 0 1px rgba(255,255,255,0.75)'
              }}
            />
          ) : cursorPreset === 'crossdot' ? (
            <div
              className="-translate-x-1/2 -translate-y-1/2 relative flex items-center justify-center"
              style={{ width: cursorSize + 14, height: cursorSize + 14 }}
            >
              <span
                className="absolute w-full h-[1.2px] opacity-65"
                style={{ backgroundColor: activeCursorColor }}
              />
              <span
                className="absolute h-full w-[1.2px] opacity-65"
                style={{ backgroundColor: activeCursorColor }}
              />
              <span
                className="rounded-full relative"
                style={{
                  width: Math.max(3, Math.round(cursorSize * 0.55)),
                  height: Math.max(3, Math.round(cursorSize * 0.55)),
                  backgroundColor: activeCursorColor
                }}
              />
            </div>
          ) : cursorPreset === 'glow' ? (
            <div
              className="-translate-x-1/2 -translate-y-1/2 rounded-full"
              style={{
                width: cursorSize,
                height: cursorSize,
                backgroundColor: activeCursorColor,
                boxShadow: `0 0 0 4px ${activeCursorColor}44, 0 0 10px ${activeCursorColor}77`
              }}
            />
          ) : (
            <div
              className="-translate-x-1/2 -translate-y-1/2 rounded-full"
              style={{
                width: cursorSize,
                height: cursorSize,
                backgroundColor: activeCursorColor,
                boxShadow: isInkTheme
                  ? '0 0 0 1.5px rgba(15, 23, 42, 0.85)'
                  : '0 0 0 1.5px rgba(255, 255, 255, 0.92)'
              }}
            />
          )}
        </div>
      )}
    </>
  )
}
