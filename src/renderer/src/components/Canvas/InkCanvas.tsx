import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import {
  PenTool,
  Highlighter,
  Eraser,
  Scan,
  Undo2,
  Redo2,
  Eye,
  EyeOff,
  Plus,
  Hand,
  Sparkles,
  SearchCheck,
  Lightbulb,
  Copy,
  X,
  RotateCw,
  Trash2,
  ZoomIn,
  ZoomOut,
  Pencil,
  Lock,
  Unlock,
  FileText,
  ListTree,
  ChevronDown,
  ChevronUp,
  RefreshCw,
  BookOpen
} from 'lucide-react'
import type { CanvasImageItem, CanvasStamp, PinnedCard, Stroke, StrokePoint } from '../../../../shared/types'
import { isItemInDraftVersion } from '../../../../shared/draftIsolation'
import { extractMarkdownHeadings } from '../../../../shared/markdownUtils'
import { getPenMappedAction, resolvePenButtons } from '../../../../shared/penButton'
import { useAppStore } from '../../store/useAppStore'
import { startRobustPointerDrag } from '../../utils/pointerDrag'
import { drawStampSymbol, getStampHitRadius } from './circuitSymbols'
import { MarkdownMath } from './MarkdownMath'
import { ProblemDock } from './ProblemDock'
import { StampRibbon } from './StampRibbon'
import { StudyTimerWidget } from './StudyTimerWidget'

interface Viewport {
  x: number
  y: number
  scale: number
}

interface RegionRect {
  x: number
  y: number
  w: number
  h: number
}

interface Bounds {
  minX: number
  minY: number
  maxX: number
  maxY: number
}

const strokeBoundsCache = new WeakMap<Stroke, Bounds>()

function computeStrokeBounds(stroke: Stroke): Bounds {
  const pts = stroke.points
  if (pts.length === 0) return { minX: 0, minY: 0, maxX: 0, maxY: 0 }
  let minX = Infinity
  let minY = Infinity
  let maxX = -Infinity
  let maxY = -Infinity
  for (let i = 0; i < pts.length; i++) {
    const p = pts[i]
    if (p.x < minX) minX = p.x
    if (p.y < minY) minY = p.y
    if (p.x > maxX) maxX = p.x
    if (p.y > maxY) maxY = p.y
  }
  const pad = Math.max(4, stroke.baseWidth * 2.2)
  return { minX: minX - pad, minY: minY - pad, maxX: maxX + pad, maxY: maxY + pad }
}

function getStrokeBounds(stroke: Stroke): Bounds {
  let cached = strokeBoundsCache.get(stroke)
  if (!cached) {
    cached = computeStrokeBounds(stroke)
    strokeBoundsCache.set(stroke, cached)
  }
  return cached
}

function boundsIntersect(a: Bounds, b: Bounds): boolean {
  return a.minX <= b.maxX && a.maxX >= b.minX && a.minY <= b.maxY && a.maxY >= b.minY
}

function roundCoord(v: number): number {
  return Math.round(v * 100) / 100
}

function roundPressure(v: number): number {
  return Math.round(v * 1000) / 1000
}

// 0.2px 压感线宽量化：视觉完全无损，但可将相邻同宽贝塞尔段合并成单次 stroke()，大幅减少 Canvas 2D 绘制调用
const WIDTH_QUANT_INV = 5

function calcSegmentLineWidth(baseWidth: number, avgP: number, pressureSens: number): number {
  const factor = 0.42 + Math.min(1.6, Math.max(0.15, avgP)) * pressureSens * 0.95
  const raw = Math.max(0.9, baseWidth * factor)
  return Math.round(raw * WIDTH_QUANT_INV) / WIDTH_QUANT_INV
}

/**
 * 绘制笔迹的指定点段区间 [startIdx, endIdx]：
 * - startIdx === 0 且 endIdx === pts.length - 1 时绘制完整笔迹
 * - 书写中可传 startIdx = 已绘制点数，仅增量渲染最新到达的点段（O(新增点数)）
 */
function drawStrokeSegmentRange(
  ctx: CanvasRenderingContext2D,
  stroke: Stroke,
  startIdx: number,
  endIdx: number,
  pressureSens: number,
  colorOverride?: string
): void {
  const pts = stroke.points
  if (pts.length === 0 || endIdx < 0) return
  const clampedEnd = Math.min(endIdx, pts.length - 1)

  ctx.save()
  ctx.lineCap = 'round'
  ctx.lineJoin = 'round'
  ctx.strokeStyle = colorOverride || stroke.color
  ctx.fillStyle = colorOverride || stroke.color
  ctx.globalAlpha = stroke.opacity

  if (stroke.isStraight && pts.length >= 2) {
    const first = pts[0]
    const last = pts[pts.length - 1]
    ctx.lineWidth = Math.max(1.2, stroke.baseWidth)
    ctx.beginPath()
    ctx.moveTo(first.x, first.y)
    ctx.lineTo(last.x, last.y)
    ctx.stroke()
    ctx.restore()
    return
  }

  if (pts.length === 1) {
    if (startIdx <= 0) {
      const r = Math.max(0.8, (stroke.baseWidth * (0.5 + pts[0].pressure * pressureSens)) / 2)
      ctx.beginPath()
      ctx.arc(pts[0].x, pts[0].y, r, 0, Math.PI * 2)
      ctx.fill()
    }
    ctx.restore()
    return
  }

  const from = Math.max(1, startIdx)
  if (from > clampedEnd) {
    ctx.restore()
    return
  }

  // 分段二次贝塞尔 + 真压感动态线宽（相邻同宽段自动合批）
  let activeWidth = -1
  let hasOpenPath = false

  for (let i = from; i <= clampedEnd; i++) {
    const p0 = pts[i - 1]
    const p1 = pts[i]
    const prevMidX = i === 1 ? p0.x : (pts[i - 2].x + p0.x) * 0.5
    const prevMidY = i === 1 ? p0.y : (pts[i - 2].y + p0.y) * 0.5
    const curMidX = (p0.x + p1.x) * 0.5
    const curMidY = (p0.y + p1.y) * 0.5

    const avgP = (p0.pressure + p1.pressure) * 0.5
    const lw = calcSegmentLineWidth(stroke.baseWidth, avgP, pressureSens)

    if (lw !== activeWidth) {
      if (hasOpenPath) {
        ctx.stroke()
      }
      ctx.lineWidth = lw
      ctx.beginPath()
      ctx.moveTo(prevMidX, prevMidY)
      ctx.quadraticCurveTo(p0.x, p0.y, curMidX, curMidY)
      activeWidth = lw
      hasOpenPath = true
    } else {
      ctx.quadraticCurveTo(p0.x, p0.y, curMidX, curMidY)
    }
  }

  if (hasOpenPath) {
    ctx.stroke()
  }
  ctx.restore()
}

function drawSmoothStroke(
  ctx: CanvasRenderingContext2D,
  stroke: Stroke,
  pressureSens: number,
  colorOverride?: string
): void {
  drawStrokeSegmentRange(ctx, stroke, 0, stroke.points.length - 1, pressureSens, colorOverride)
}

function pointToSegmentDistSq(px: number, py: number, ax: number, ay: number, bx: number, by: number): number {
  const dx = bx - ax
  const dy = by - ay
  const lenSq = dx * dx + dy * dy
  if (lenSq < 1e-6) return (px - ax) ** 2 + (py - ay) ** 2
  let t = ((px - ax) * dx + (py - ay) * dy) / lenSq
  t = Math.max(0, Math.min(1, t))
  const cx = ax + t * dx
  const cy = ay + t * dy
  return (px - cx) ** 2 + (py - cy) ** 2
}

export const InkCanvas: React.FC = () => {
  const activeRecord = useAppStore((s) => s.activeRecord)
  const settings = useAppStore((s) => s.settings)
  const assetCache = useAppStore((s) => s.assetCache)
  const tool = useAppStore((s) => s.tool)
  const penColor = useAppStore((s) => s.penColor)
  const penWidth = useAppStore((s) => s.penWidth)
  const showAnnotations = useAppStore((s) => s.showAnnotations)
  const pendingStamp = useAppStore((s) => s.pendingStamp)
  const canUndo = useAppStore((s) => s.undoStack.length > 0)
  const canRedo = useAppStore((s) => s.redoStack.length > 0)

  const setTool = useAppStore((s) => s.setTool)
  const setPenColor = useAppStore((s) => s.setPenColor)
  const setPenWidth = useAppStore((s) => s.setPenWidth)
  const toggleShowAnnotations = useAppStore((s) => s.toggleShowAnnotations)
  const rotatePendingStamp = useAppStore((s) => s.rotatePendingStamp)
  const scalePendingStamp = useAppStore((s) => s.scalePendingStamp)
  const updateCanvasStamp = useAppStore((s) => s.updateCanvasStamp)
  const deleteCanvasStamp = useAppStore((s) => s.deleteCanvasStamp)
  const updateCanvasImage = useAppStore((s) => s.updateCanvasImage)
  const removeCanvasImage = useAppStore((s) => s.removeCanvasImage)
  const pushUndoSnapshot = useAppStore((s) => s.pushUndoSnapshot)
  const undo = useAppStore((s) => s.undo)
  const redo = useAppStore((s) => s.redo)
  const mutateActiveRecord = useAppStore((s) => s.mutateActiveRecord)
  const appendStrokeToActiveRecord = useAppStore((s) => s.appendStrokeToActiveRecord)
  const setActiveModal = useAppStore((s) => s.setActiveModal)
  const createNewDraftVersion = useAppStore((s) => s.createNewDraftVersion)
  const switchDraftVersion = useAppStore((s) => s.switchDraftVersion)
  const renameDraftVersion = useAppStore((s) => s.renameDraftVersion)
  const deleteDraftVersion = useAppStore((s) => s.deleteDraftVersion)
  const prepareMentorPrompt = useAppStore((s) => s.prepareMentorPrompt)
  const showToast = useAppStore((s) => s.showToast)
  const registerCanvasSnapshotFn = useAppStore((s) => s.registerCanvasSnapshotFn)
  const updatePinnedCard = useAppStore((s) => s.updatePinnedCard)
  const removePinnedCard = useAppStore((s) => s.removePinnedCard)
  const pinMarkdownFileToDraft = useAppStore((s) => s.pinMarkdownFileToDraft)
  const openMarkdownByPath = useAppStore((s) => s.openMarkdownByPath)
  const boldBeigeHighlight = useAppStore((s) => s.boldBeigeHighlight)
  const setBoldBeigeHighlight = useAppStore((s) => s.setBoldBeigeHighlight)
  const setCanvasViewport = useAppStore((s) => s.setCanvasViewport)

  const containerRef = useRef<HTMLDivElement>(null)
  // 顶层透明动态画布（仅绘制当前活跃笔画 / 印章预览 / 选区框，绝不全屏拷贝静态层）
  const canvasRef = useRef<HTMLCanvasElement>(null)
  // 底层静态画布（挂载于 DOM，承载底纹 / 贴图 / 已落盘历史笔迹；抬笔时 O(1) 增量烤入）
  const staticCanvasRef = useRef<HTMLCanvasElement>(null)
  const canvasRectRef = useRef<DOMRect | null>(null)
  const rafIdRef = useRef<number | null>(null)
  const cursorDotRef = useRef<HTMLDivElement>(null)
  const cursorVisibleRef = useRef(false)
  const imageElementsRef = useRef<Map<string, HTMLImageElement>>(new Map())
  const activeStrokeDrawnPtsRef = useRef(0)
  const pendingIncrementalStrokeRef = useRef<Stroke | null>(null)
  const staticSyncRef = useRef<{
    recordId: string
    draftVer: number
    strokes: Stroke[]
    stamps: CanvasStamp[]
    canvasImages: CanvasImageItem[]
    grid: string
    pressureSens: number
    viewport: Viewport
    showAnnotations: boolean
    isInkTheme: boolean
    selectedImageId: string | null
    width: number
    height: number
    dpr: number
  } | null>(null)
  const presentFrameRef = useRef<() => void>(() => {})
  const [imageLoadTick, setImageLoadTick] = useState(0)

  const [viewport, setViewport] = useState<Viewport>({ x: 0, y: 0, scale: 1 })
  useEffect(() => {
    const syncViewport = () => {
      if (canvasRef.current) {
        canvasRectRef.current = canvasRef.current.getBoundingClientRect()
      }
      setCanvasViewport({
        x: viewport.x,
        y: viewport.y,
        scale: viewport.scale,
        width: containerRef.current?.clientWidth || 960,
        height: containerRef.current?.clientHeight || 640
      })
    }
    syncViewport()
    const el = containerRef.current
    if (!el || typeof ResizeObserver === 'undefined') return
    const ro = new ResizeObserver(syncViewport)
    ro.observe(el)
    return () => ro.disconnect()
  }, [viewport, setCanvasViewport])

  // 专为数位板笔优化的画布中心锚点缩放（无滚轮也能一键放大/缩小/复位）
  const zoomCanvasBy = useCallback((factor: number) => {
    setViewport((prev) => {
      const nextScale = Math.max(0.35, Math.min(4, Number((prev.scale * factor).toFixed(3))))
      if (Math.abs(nextScale - prev.scale) < 0.001) return prev
      const cx = (containerRef.current?.clientWidth || 900) / 2
      const cy = (containerRef.current?.clientHeight || 600) / 2
      const worldX = (cx - prev.x) / prev.scale
      const worldY = (cy - prev.y) / prev.scale
      return {
        scale: nextScale,
        x: cx - worldX * nextScale,
        y: cy - worldY * nextScale
      }
    })
  }, [])

  const resetCanvasView = useCallback(() => {
    setViewport({ x: 0, y: 0, scale: 1 })
  }, [])
  const [spacePressed, setSpacePressed] = useState(false)
  const [hoverWorld, setHoverWorld] = useState<{ x: number; y: number } | null>(null)
  const [selectedRegion, setSelectedRegion] = useState<RegionRect | null>(null)
  const [selectedStampId, setSelectedStampId] = useState<string | null>(null)
  const [selectedImageId, setSelectedImageId] = useState<string | null>(null)
  const [penPopoverOpen, setPenPopoverOpen] = useState(false)
  const [cursorVisible, setCursorVisible] = useState(false)
  const [editingDraftVer, setEditingDraftVer] = useState<number | null>(null)
  const [editingDraftName, setEditingDraftName] = useState('')

  // 切换笔记/科目或切换草稿版本时，清空上个草稿的选中状态，避免手柄与选区跨草稿残留
  useEffect(() => {
    setSelectedRegion(null)
    setSelectedStampId(null)
    setSelectedImageId(null)
    setEditingDraftVer(null)
  }, [activeRecord?.id, activeRecord?.activeDraftVersion])

  // 实时交互 refs（零延迟绘制，不阻塞 React render）
  const activeStrokeRef = useRef<Stroke | null>(null)
  const interactionRef = useRef<{
    mode: 'none' | 'draw' | 'erase' | 'pan' | 'select' | 'drag_stamp' | 'drag_image'
    pointerId: number
    startScreenX: number
    startScreenY: number
    startViewX: number
    startViewY: number
    regionStartWorld?: { x: number; y: number }
    dragStampId?: string
    dragStampOrigin?: { x: number; y: number }
    dragImageId?: string
    dragImageOrigin?: { x: number; y: number }
    erasedSomething?: boolean
  }>({
    mode: 'none',
    pointerId: -1,
    startScreenX: 0,
    startScreenY: 0,
    startViewX: 0,
    startViewY: 0
  })

  const isInkTheme = settings.canvas.theme === 'ink'

  const refreshCanvasRect = useCallback((): DOMRect | null => {
    const el = canvasRef.current
    if (!el) return null
    const rect = el.getBoundingClientRect()
    canvasRectRef.current = rect
    return rect
  }, [])

  const screenToWorldWithRect = useCallback(
    (clientX: number, clientY: number, rect: DOMRect | null) => {
      if (!rect) return { x: 0, y: 0 }
      return {
        x: (clientX - rect.left - viewport.x) / viewport.scale,
        y: (clientY - rect.top - viewport.y) / viewport.scale
      }
    },
    [viewport]
  )

  const resolveDropWorld = useCallback(
    (clientX: number, clientY: number) => {
      const rect = refreshCanvasRect()
      if (!rect) return { x: 0, y: 0, inside: false }
      const inside =
        clientX >= rect.left && clientX <= rect.right && clientY >= rect.top && clientY <= rect.bottom
      return {
        x: (clientX - rect.left - viewport.x) / viewport.scale,
        y: (clientY - rect.top - viewport.y) / viewport.scale,
        inside
      }
    },
    [viewport, refreshCanvasRect]
  )

  const clearOverlayCanvas = useCallback(() => {
    const canvas = canvasRef.current
    if (!canvas) return
    const ctx = canvas.getContext('2d')
    if (!ctx) return
    ctx.save()
    ctx.setTransform(1, 0, 0, 1, 0, 0)
    ctx.clearRect(0, 0, canvas.width, canvas.height)
    ctx.restore()
    activeStrokeDrawnPtsRef.current = 0
  }, [])

  // 1) 渲染顶层透明动态叠加层：
  //    - 底层 staticCanvas 直接显示在 DOM，书写期间零全屏拷贝
  //    - 普通压感自由书写时仅增量画新增点段（O(新增点数)），彻底消灭每帧重绘整笔
  const presentFrame = useCallback(() => {
    rafIdRef.current = null
    const canvas = canvasRef.current
    if (!canvas) return

    const dpr = window.devicePixelRatio || 1
    const ctx = canvas.getContext('2d')
    if (!ctx) return

    const activeStroke = activeStrokeRef.current
    const hasStampPreview = Boolean(tool === 'stamp' && pendingStamp && hoverWorld)
    const hasSelectedStamp = Boolean(selectedStampId)
    const hasSelectedRegion = Boolean(selectedRegion && selectedRegion.w > 4 && selectedRegion.h > 4)
    const hasOverlayExtras = hasStampPreview || hasSelectedStamp || hasSelectedRegion

    // 增量热路径：仅把本帧新采集的 1~N 个点段画到顶层透明画布，不清屏、不重画历史点
    if (
      activeStroke &&
      !activeStroke.isStraight &&
      activeStroke.opacity >= 0.99 &&
      !hasOverlayExtras &&
      activeStrokeDrawnPtsRef.current > 0
    ) {
      const totalPts = activeStroke.points.length
      if (totalPts > activeStrokeDrawnPtsRef.current) {
        ctx.save()
        ctx.setTransform(dpr, 0, 0, dpr, 0, 0)
        ctx.translate(viewport.x, viewport.y)
        ctx.scale(viewport.scale, viewport.scale)
        drawStrokeSegmentRange(
          ctx,
          activeStroke,
          activeStrokeDrawnPtsRef.current,
          totalPts - 1,
          settings.canvas.pressureSensitivity
        )
        ctx.restore()
        activeStrokeDrawnPtsRef.current = totalPts
      }
      return
    }

    // 常规全清顶层路径（落笔首帧 / 直线预览 / 选区框 / 图元预览 / 清空动态层）
    ctx.save()
    ctx.setTransform(1, 0, 0, 1, 0, 0)
    ctx.clearRect(0, 0, canvas.width, canvas.height)

    if (!activeStroke && !hasOverlayExtras) {
      activeStrokeDrawnPtsRef.current = 0
      ctx.restore()
      return
    }

    ctx.setTransform(dpr, 0, 0, dpr, 0, 0)
    ctx.translate(viewport.x, viewport.y)
    ctx.scale(viewport.scale, viewport.scale)

    if (activeStroke) {
      drawSmoothStroke(ctx, activeStroke, settings.canvas.pressureSensitivity)
      activeStrokeDrawnPtsRef.current = activeStroke.points.length
    } else {
      activeStrokeDrawnPtsRef.current = 0
    }

    // 电路/数学/AI 定制图元落位实时预览
    if (hasStampPreview && pendingStamp && hoverWorld) {
      ctx.save()
      ctx.globalAlpha = 0.6
      ctx.translate(hoverWorld.x, hoverWorld.y)
      ctx.rotate((pendingStamp.rotation * Math.PI) / 180)
      ctx.scale(pendingStamp.scale, pendingStamp.scale)
      drawStampSymbol(
        ctx,
        { kind: pendingStamp.kind, label: pendingStamp.label, customSvg: pendingStamp.customSvg },
        '#0284c7',
        () => schedulePresent()
      )
      ctx.restore()
    }

    // 选中图元的高亮编辑框
    if (hasSelectedStamp && selectedStampId) {
      const rec = useAppStore.getState().activeRecord
      const sel = rec?.stamps.find((st) => st.id === selectedStampId)
      if (sel) {
        const r = getStampHitRadius(sel.kind, sel.scale)
        ctx.save()
        ctx.strokeStyle = '#0284c7'
        ctx.fillStyle = 'rgba(14, 165, 233, 0.06)'
        ctx.lineWidth = 1.5 / viewport.scale
        ctx.setLineDash([5 / viewport.scale, 4 / viewport.scale])
        ctx.fillRect(sel.x - r, sel.y - r, r * 2, r * 2)
        ctx.strokeRect(sel.x - r, sel.y - r, r * 2, r * 2)
        ctx.restore()
      }
    }

    // 局部框选区域
    if (hasSelectedRegion && selectedRegion) {
      ctx.save()
      ctx.fillStyle = 'rgba(14, 165, 233, 0.08)'
      ctx.strokeStyle = '#0284c7'
      ctx.lineWidth = 1.6 / viewport.scale
      ctx.setLineDash([6 / viewport.scale, 4 / viewport.scale])
      ctx.fillRect(selectedRegion.x, selectedRegion.y, selectedRegion.w, selectedRegion.h)
      ctx.strokeRect(selectedRegion.x, selectedRegion.y, selectedRegion.w, selectedRegion.h)
      ctx.restore()
    }

    ctx.restore()
  }, [viewport, settings.canvas.pressureSensitivity, tool, pendingStamp, hoverWorld, selectedRegion, selectedStampId])

  presentFrameRef.current = presentFrame

  const schedulePresent = useCallback(() => {
    if (rafIdRef.current !== null) return
    rafIdRef.current = requestAnimationFrame(() => presentFrameRef.current())
  }, [])

  // 2) 重建底层静态画布（带视口包围盒裁剪；普通落笔抬笔走 O(1) 增量烤入，完全跳过此函数）
  const rebuildStaticLayer = useCallback(
    (forceFull = false) => {
      const canvas = canvasRef.current
      const staticCanvas = staticCanvasRef.current
      const container = containerRef.current
      if (!canvas || !staticCanvas || !container || !activeRecord) return

      const dpr = window.devicePixelRatio || 1
      const w = container.clientWidth
      const h = container.clientHeight
      const targetW = Math.max(1, Math.round(w * dpr))
      const targetH = Math.max(1, Math.round(h * dpr))

      const sizeChanged =
        canvas.width !== targetW ||
        canvas.height !== targetH ||
        staticCanvas.width !== targetW ||
        staticCanvas.height !== targetH

      const prevSync = staticSyncRef.current
      const pendingStroke = pendingIncrementalStrokeRef.current

      // 命中抬笔增量烤入快速通道：除 strokes 末尾恰好新增这一笔外，其余静态依赖均未变 → 直接跳过全量重绘！
      if (
        !forceFull &&
        !sizeChanged &&
        pendingStroke &&
        prevSync &&
        prevSync.recordId === activeRecord.id &&
        prevSync.draftVer === activeRecord.activeDraftVersion &&
        prevSync.stamps === activeRecord.stamps &&
        prevSync.canvasImages === activeRecord.canvasImages &&
        prevSync.grid === settings.canvas.grid &&
        prevSync.pressureSens === settings.canvas.pressureSensitivity &&
        prevSync.viewport === viewport &&
        prevSync.showAnnotations === showAnnotations &&
        prevSync.isInkTheme === isInkTheme &&
        prevSync.selectedImageId === selectedImageId &&
        prevSync.width === targetW &&
        prevSync.height === targetH &&
        prevSync.dpr === dpr &&
        activeRecord.strokes.length === prevSync.strokes.length + 1 &&
        activeRecord.strokes[activeRecord.strokes.length - 1] === pendingStroke
      ) {
        prevSync.strokes = activeRecord.strokes
        pendingIncrementalStrokeRef.current = null
        return
      }
      pendingIncrementalStrokeRef.current = null

      if (canvas.width !== targetW || canvas.height !== targetH) {
        canvas.width = targetW
        canvas.height = targetH
        activeStrokeDrawnPtsRef.current = 0
      }
      if (staticCanvas.width !== targetW || staticCanvas.height !== targetH) {
        staticCanvas.width = targetW
        staticCanvas.height = targetH
      }

      const ctx = staticCanvas.getContext('2d')
      if (!ctx) return

      ctx.save()
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0)
      ctx.clearRect(0, 0, w, h)

      // 底纹（点阵 / 坐标网格 / 纯白）
      const grid = settings.canvas.grid
      if (grid !== 'blank') {
        const spacing = 28 * viewport.scale
        if (spacing >= 8) {
          const offsetX = ((viewport.x % spacing) + spacing) % spacing
          const offsetY = ((viewport.y % spacing) + spacing) % spacing

          if (grid === 'dot') {
            ctx.fillStyle = isInkTheme ? 'rgba(148,163,184,0.22)' : 'rgba(100,116,139,0.25)'
            for (let x = offsetX; x < w; x += spacing) {
              for (let y = offsetY; y < h; y += spacing) {
                ctx.fillRect(x - 0.8, y - 0.8, 1.6, 1.6)
              }
            }
          } else if (grid === 'coord') {
            ctx.strokeStyle = isInkTheme ? 'rgba(148,163,184,0.12)' : 'rgba(100,116,139,0.13)'
            ctx.lineWidth = 1
            ctx.beginPath()
            for (let x = offsetX; x < w; x += spacing) {
              ctx.moveTo(x, 0)
              ctx.lineTo(x, h)
            }
            for (let y = offsetY; y < h; y += spacing) {
              ctx.moveTo(0, y)
              ctx.lineTo(w, y)
            }
            ctx.stroke()

            ctx.strokeStyle = isInkTheme ? 'rgba(148,163,184,0.3)' : 'rgba(100,116,139,0.32)'
            ctx.lineWidth = 1.3
            ctx.beginPath()
            const axisX = viewport.x + w * 0.42 * viewport.scale
            const axisY = viewport.y + h * 0.5 * viewport.scale
            ctx.moveTo(axisX, 0)
            ctx.lineTo(axisX, h)
            ctx.moveTo(0, axisY)
            ctx.lineTo(w, axisY)
            ctx.stroke()
          }
        }
      }

      ctx.translate(viewport.x, viewport.y)
      ctx.scale(viewport.scale, viewport.scale)

      // 计算当前视口对应的世界坐标裁剪框，视口外笔迹/贴图/图元直接跳过
      const margin = 32 / Math.max(0.25, viewport.scale)
      const viewBounds: Bounds = {
        minX: (0 - viewport.x) / viewport.scale - margin,
        minY: (0 - viewport.y) / viewport.scale - margin,
        maxX: (w - viewport.x) / viewport.scale + margin,
        maxY: (h - viewport.y) / viewport.scale + margin
      }

      const activeVer = activeRecord.activeDraftVersion

      for (const ci of activeRecord.canvasImages) {
        if (!isItemInDraftVersion(ci, activeVer)) continue
        const imgBounds: Bounds = {
          minX: ci.x,
          minY: ci.y,
          maxX: ci.x + ci.width,
          maxY: ci.y + ci.height
        }
        if (!boundsIntersect(imgBounds, viewBounds)) continue
        const img = imageElementsRef.current.get(ci.assetName)
        if (img) {
          ctx.drawImage(img, ci.x, ci.y, ci.width, ci.height)
          // 锁定状态完全隐藏边框与虚线，方便在图上专注圈画
          if (!ci.locked) {
            const isSel = ci.id === selectedImageId
            ctx.strokeStyle = isSel
              ? '#0ea5e9'
              : isInkTheme
                ? 'rgba(255,255,255,0.18)'
                : 'rgba(15,23,42,0.18)'
            ctx.lineWidth = (isSel ? 2 : 1) / viewport.scale
            if (isSel) ctx.setLineDash([6 / viewport.scale, 4 / viewport.scale])
            ctx.strokeRect(ci.x, ci.y, ci.width, ci.height)
            if (isSel) ctx.setLineDash([])
          }
        }
      }

      const pressureSens = settings.canvas.pressureSensitivity
      const stampColor = isInkTheme ? '#e2e8f0' : '#0f172a'

      for (const s of activeRecord.strokes) {
        if (s.layer === 'draft' && s.draftVersion === activeVer) {
          if (!boundsIntersect(getStrokeBounds(s), viewBounds)) continue
          drawSmoothStroke(ctx, s, pressureSens)
        }
      }
      for (const st of activeRecord.stamps) {
        if (st.layer === 'draft' && st.draftVersion === activeVer) {
          const r = getStampHitRadius(st.kind, st.scale)
          if (
            !boundsIntersect(
              { minX: st.x - r, minY: st.y - r, maxX: st.x + r, maxY: st.y + r },
              viewBounds
            )
          ) {
            continue
          }
          ctx.save()
          ctx.translate(st.x, st.y)
          ctx.rotate((st.rotation * Math.PI) / 180)
          ctx.scale(st.scale, st.scale)
          drawStampSymbol(ctx, st, stampColor, () => setImageLoadTick((n) => n + 1))
          ctx.restore()
        }
      }

      if (showAnnotations) {
        for (const s of activeRecord.strokes) {
          if (s.layer === 'annotation') {
            if (!boundsIntersect(getStrokeBounds(s), viewBounds)) continue
            drawSmoothStroke(ctx, s, pressureSens)
          }
        }
        for (const st of activeRecord.stamps) {
          if (st.layer === 'annotation') {
            const r = getStampHitRadius(st.kind, st.scale)
            if (
              !boundsIntersect(
                { minX: st.x - r, minY: st.y - r, maxX: st.x + r, maxY: st.y + r },
                viewBounds
              )
            ) {
              continue
            }
            ctx.save()
            ctx.translate(st.x, st.y)
            ctx.rotate((st.rotation * Math.PI) / 180)
            ctx.scale(st.scale, st.scale)
            drawStampSymbol(ctx, st, '#dc2626', () => setImageLoadTick((n) => n + 1))
            ctx.restore()
          }
        }
      }

      ctx.restore()

      staticSyncRef.current = {
        recordId: activeRecord.id,
        draftVer: activeVer,
        strokes: activeRecord.strokes,
        stamps: activeRecord.stamps,
        canvasImages: activeRecord.canvasImages,
        grid: settings.canvas.grid,
        pressureSens,
        viewport,
        showAnnotations,
        isInkTheme,
        selectedImageId,
        width: targetW,
        height: targetH,
        dpr
      }

      if (sizeChanged) {
        presentFrameRef.current()
      }
    },
    [
      activeRecord?.id,
      activeRecord?.activeDraftVersion,
      activeRecord?.strokes,
      activeRecord?.stamps,
      activeRecord?.canvasImages,
      settings.canvas.grid,
      settings.canvas.pressureSensitivity,
      viewport,
      showAnnotations,
      isInkTheme,
      selectedImageId
    ]
  )

  // 预加载画布贴图
  useEffect(() => {
    if (!activeRecord) return
    for (const ci of activeRecord.canvasImages) {
      const src = assetCache[ci.assetName]
      if (src && !imageElementsRef.current.has(ci.assetName)) {
        const img = new Image()
        img.src = src
        img.onload = () => {
          imageElementsRef.current.set(ci.assetName, img)
          setImageLoadTick((n) => n + 1)
        }
      }
    }
  }, [activeRecord?.canvasImages, assetCache])

  useEffect(() => {
    rebuildStaticLayer(false)
  }, [rebuildStaticLayer])

  useEffect(() => {
    if (imageLoadTick > 0) {
      rebuildStaticLayer(true)
    }
  }, [imageLoadTick, rebuildStaticLayer])

  useEffect(() => {
    activeStrokeDrawnPtsRef.current = 0
    presentFrame()
  }, [presentFrame])

  useEffect(() => {
    const onResize = () => {
      refreshCanvasRect()
      rebuildStaticLayer(true)
    }
    window.addEventListener('resize', onResize)
    return () => {
      window.removeEventListener('resize', onResize)
      if (rafIdRef.current !== null) cancelAnimationFrame(rafIdRef.current)
    }
  }, [rebuildStaticLayer, refreshCanvasRect])

  // 原生 non-passive wheel 监听：彻底修复 Ctrl+滚轮缩放画布被 Chromium 整页缩放劫持的问题
  useEffect(() => {
    const canvas = canvasRef.current
    if (!canvas) return
    const onWheelNative = (e: WheelEvent) => {
      e.preventDefault()
      if (e.ctrlKey || e.metaKey) {
        const rect = canvas.getBoundingClientRect()
        const mx = e.clientX - rect.left
        const my = e.clientY - rect.top
        const factor = e.deltaY < 0 ? 1.1 : 0.91
        setViewport((v) => {
          const nextScale = Math.min(4, Math.max(0.35, v.scale * factor))
          const ratio = nextScale / v.scale
          return {
            scale: nextScale,
            x: mx - (mx - v.x) * ratio,
            y: my - (my - v.y) * ratio
          }
        })
      } else {
        setViewport((v) => ({
          ...v,
          x: v.x - e.deltaX,
          y: v.y - e.deltaY
        }))
      }
    }
    canvas.addEventListener('wheel', onWheelNative, { passive: false })
    return () => canvas.removeEventListener('wheel', onWheelNative)
  }, [])

  // 键盘快捷键：Space 平移、R 旋转印章、Ctrl+Z/Y 撤回重做、Esc 清除选区/印章
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement | null
      const inInput =
        target && (target.tagName === 'INPUT' || target.tagName === 'TEXTAREA' || target.isContentEditable)
      if (inInput) return

      if (e.code === 'Space') {
        setSpacePressed(true)
      } else if ((e.key === 'r' || e.key === 'R') && pendingStamp) {
        e.preventDefault()
        rotatePendingStamp()
      } else if ((e.key === 'r' || e.key === 'R') && selectedStampId) {
        const rec = useAppStore.getState().activeRecord
        if (rec) {
          e.preventDefault()
          const sel = rec.stamps.find((st) => st.id === selectedStampId)
          if (sel) updateCanvasStamp(sel.id, { rotation: (sel.rotation + 90) % 360 })
        }
      } else if ((e.key === ']' || e.key === '+' || e.key === '=') && pendingStamp) {
        e.preventDefault()
        scalePendingStamp(0.15)
      } else if ((e.key === '[' || e.key === '-') && pendingStamp) {
        e.preventDefault()
        scalePendingStamp(-0.15)
      } else if ((e.key === 'Delete' || e.key === 'Backspace') && selectedStampId) {
        e.preventDefault()
        deleteCanvasStamp(selectedStampId)
        setSelectedStampId(null)
      } else if ((e.key === 'Delete' || e.key === 'Backspace') && selectedImageId) {
        const rec = useAppStore.getState().activeRecord
        const selImg = rec?.canvasImages.find(
          (ci) => ci.id === selectedImageId && isItemInDraftVersion(ci, rec.activeDraftVersion)
        )
        if (selImg && !selImg.locked) {
          e.preventDefault()
          pushUndoSnapshot()
          removeCanvasImage(selectedImageId)
          setSelectedImageId(null)
        }
      } else if (e.key === 'Escape') {
        if (selectedRegion) setSelectedRegion(null)
        if (selectedStampId) setSelectedStampId(null)
        if (selectedImageId) setSelectedImageId(null)
        if (penPopoverOpen) setPenPopoverOpen(false)
        if (tool === 'stamp') setTool('pen')
      } else if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'z') {
        e.preventDefault()
        if (e.shiftKey) redo()
        else undo()
      } else if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'y') {
        e.preventDefault()
        redo()
      }
    }
    const onKeyUp = (e: KeyboardEvent) => {
      if (e.code === 'Space') setSpacePressed(false)
    }
    window.addEventListener('keydown', onKeyDown)
    window.addEventListener('keyup', onKeyUp)
    return () => {
      window.removeEventListener('keydown', onKeyDown)
      window.removeEventListener('keyup', onKeyUp)
    }
  }, [
    pendingStamp,
    rotatePendingStamp,
    scalePendingStamp,
    selectedStampId,
    selectedImageId,
    updateCanvasStamp,
    deleteCanvasStamp,
    removeCanvasImage,
    pushUndoSnapshot,
    selectedRegion,
    penPopoverOpen,
    tool,
    setTool,
    undo,
    redo
  ])

  // 渲染高清高对比白底 PNG（整页笔迹外接框 或 指定局部框选区），供 AI 视觉模型精准识别手写细节
  const exportHighContrastSnapshot = useCallback(
    async (region?: RegionRect): Promise<string | null> => {
      const rec = useAppStore.getState().activeRecord
      if (!rec) return null
      const activeVer = rec.activeDraftVersion
      const visibleStrokes = rec.strokes.filter(
        (s) => (s.layer === 'draft' && s.draftVersion === activeVer) || (showAnnotations && s.layer === 'annotation')
      )
      const visibleStamps = rec.stamps.filter(
        (st) => (st.layer === 'draft' && st.draftVersion === activeVer) || (showAnnotations && st.layer === 'annotation')
      )
      const visibleCanvasImages = rec.canvasImages.filter((ci) => isItemInDraftVersion(ci, activeVer))

      if (!region && visibleStrokes.length === 0 && visibleStamps.length === 0 && visibleCanvasImages.length === 0) {
        return null
      }

      let minX = Infinity
      let minY = Infinity
      let maxX = -Infinity
      let maxY = -Infinity

      if (region) {
        minX = region.x
        minY = region.y
        maxX = region.x + region.w
        maxY = region.y + region.h
      } else {
        for (const s of visibleStrokes) {
          for (const p of s.points) {
            if (p.x < minX) minX = p.x
            if (p.y < minY) minY = p.y
            if (p.x > maxX) maxX = p.x
            if (p.y > maxY) maxY = p.y
          }
        }
        for (const st of visibleStamps) {
          const r = getStampHitRadius(st.kind, st.scale)
          minX = Math.min(minX, st.x - r)
          minY = Math.min(minY, st.y - r)
          maxX = Math.max(maxX, st.x + r)
          maxY = Math.max(maxY, st.y + r)
        }
        for (const ci of visibleCanvasImages) {
          minX = Math.min(minX, ci.x)
          minY = Math.min(minY, ci.y)
          maxX = Math.max(maxX, ci.x + ci.width)
          maxY = Math.max(maxY, ci.y + ci.height)
        }
        const pad = 36
        minX -= pad
        minY -= pad
        maxX += pad
        maxY += pad
      }

      const rawW = Math.max(80, maxX - minX)
      const rawH = Math.max(80, maxY - minY)
      const maxEdge = 1600
      const scale = Math.min(2, maxEdge / Math.max(rawW, rawH))

      const out = document.createElement('canvas')
      out.width = Math.max(1, Math.round(rawW * scale))
      out.height = Math.max(1, Math.round(rawH * scale))
      const ctx = out.getContext('2d')
      if (!ctx) return null

      // 纯白底，确保视觉模型识字率拉满
      ctx.fillStyle = '#ffffff'
      ctx.fillRect(0, 0, out.width, out.height)
      ctx.scale(scale, scale)
      ctx.translate(-minX, -minY)

      for (const ci of visibleCanvasImages) {
        const img = imageElementsRef.current.get(ci.assetName)
        if (img) ctx.drawImage(img, ci.x, ci.y, ci.width, ci.height)
      }

      const pressureSens = settings.canvas.pressureSensitivity
      for (const s of visibleStrokes) {
        // 暗色主题下浅色笔迹在白底图上自动转为深墨色
        const isLightInk = s.color.toLowerCase() === '#e2e8f0' || s.color.toLowerCase() === '#f8fafc'
        const override = isLightInk ? '#0f172a' : undefined
        drawSmoothStroke(ctx, s, pressureSens, override)
      }
      for (const st of visibleStamps) {
        ctx.save()
        ctx.translate(st.x, st.y)
        ctx.rotate((st.rotation * Math.PI) / 180)
        ctx.scale(st.scale, st.scale)
        drawStampSymbol(ctx, st, st.layer === 'annotation' ? '#dc2626' : '#0f172a')
        ctx.restore()
      }

      return out.toDataURL('image/png')
    },
    [showAnnotations, settings.canvas.pressureSensitivity]
  )

  useEffect(() => {
    registerCanvasSnapshotFn(exportHighContrastSnapshot)
    return () => registerCanvasSnapshotFn(null)
  }, [exportHighContrastSnapshot, registerCanvasSnapshotFn])

  // 整笔橡皮擦命中检测（先做 AABB 包围盒 O(1) 粗筛，再精算线段距离）
  const eraseAtWorld = useCallback(
    (wx: number, wy: number) => {
      const rec = useAppStore.getState().activeRecord
      if (!rec) return
      const radius = 14 / viewport.scale
      const radiusSq = radius * radius
      const hitBox: Bounds = {
        minX: wx - radius,
        minY: wy - radius,
        maxX: wx + radius,
        maxY: wy + radius
      }
      const activeVer = rec.activeDraftVersion

      const hitStrokeIds = new Set<string>()
      for (const s of rec.strokes) {
        if (s.layer === 'draft' && s.draftVersion !== activeVer) continue
        if (s.layer === 'annotation' && !showAnnotations) continue
        if (!boundsIntersect(getStrokeBounds(s), hitBox)) continue
        const pts = s.points
        if (pts.length === 1) {
          const dx = wx - pts[0].x
          const dy = wy - pts[0].y
          if (dx * dx + dy * dy <= radiusSq) hitStrokeIds.add(s.id)
        } else {
          for (let i = 1; i < pts.length; i++) {
            if (pointToSegmentDistSq(wx, wy, pts[i - 1].x, pts[i - 1].y, pts[i].x, pts[i].y) <= radiusSq) {
              hitStrokeIds.add(s.id)
              break
            }
          }
        }
      }

      const hitStampIds = new Set<string>()
      for (const st of rec.stamps) {
        if (st.layer === 'draft' && st.draftVersion !== activeVer) continue
        const dx = wx - st.x
        const dy = wy - st.y
        if (dx * dx + dy * dy <= 34 * 34) hitStampIds.add(st.id)
      }

      if (hitStrokeIds.size > 0 || hitStampIds.size > 0) {
        if (!interactionRef.current.erasedSomething) {
          pushUndoSnapshot()
          interactionRef.current.erasedSomething = true
        }
        mutateActiveRecord((r) => ({
          ...r,
          strokes: r.strokes.filter((s) => !hitStrokeIds.has(s.id)),
          stamps: r.stamps.filter((st) => !hitStampIds.has(st.id))
        }))
      }
    },
    [viewport.scale, showAnnotations, pushUndoSnapshot, mutateActiveRecord]
  )

  const findStampAtWorld = useCallback(
    (wx: number, wy: number): CanvasStamp | null => {
      if (!activeRecord) return null
      const activeVer = activeRecord.activeDraftVersion
      for (let i = activeRecord.stamps.length - 1; i >= 0; i--) {
        const st = activeRecord.stamps[i]
        if (st.layer === 'draft' && st.draftVersion !== activeVer) continue
        if (st.layer === 'annotation' && !showAnnotations) continue
        const r = getStampHitRadius(st.kind, st.scale)
        if (Math.abs(wx - st.x) <= r && Math.abs(wy - st.y) <= r) {
          return st
        }
      }
      return null
    },
    [activeRecord, showAnnotations]
  )

  const findCanvasImageAtWorld = useCallback(
    (wx: number, wy: number): CanvasImageItem | null => {
      if (!activeRecord) return null
      const activeVer = activeRecord.activeDraftVersion
      for (let i = activeRecord.canvasImages.length - 1; i >= 0; i--) {
        const ci = activeRecord.canvasImages[i]
        if (!isItemInDraftVersion(ci, activeVer)) continue
        if (ci.locked) continue
        if (wx >= ci.x && wx <= ci.x + ci.width && wy >= ci.y && wy <= ci.y + ci.height) {
          return ci
        }
      }
      return null
    },
    [activeRecord]
  )

  const handlePointerDown = (e: React.PointerEvent<HTMLCanvasElement>) => {
    if (!activeRecord) return
    e.currentTarget.setPointerCapture(e.pointerId)
    if (penPopoverOpen) setPenPopoverOpen(false)

    // 落笔时刷新一次 rect 缓存，整个拖拽/书写期间零 getBoundingClientRect 调用
    const rect = refreshCanvasRect()
    const world = screenToWorldWithRect(e.clientX, e.clientY, rect)

    // 1. 预设/AI 定制图元落位（落位后自动选中，方便顺手微调位置/大小/旋转）
    if (tool === 'stamp' && pendingStamp && e.button === 0) {
      pushUndoSnapshot()
      const stamp: CanvasStamp = {
        id: `st_${Date.now().toString(36)}`,
        layer: 'draft',
        draftVersion: activeRecord.activeDraftVersion,
        kind: pendingStamp.kind,
        customStampId: pendingStamp.customStampId,
        customSvg: pendingStamp.customSvg,
        x: world.x,
        y: world.y,
        rotation: pendingStamp.rotation,
        scale: pendingStamp.scale,
        label: pendingStamp.label
      }
      mutateActiveRecord((r) => ({ ...r, stamps: [...r.stamps, stamp] }))
      setSelectedStampId(stamp.id)
      setTool('pen')
      return
    }

    // 2. 在「抓手/编辑图元」模式下点击已有图元或画布题目图 → 选中并支持拖拽挪位/缩放/删除
    if (tool === 'pan' && e.button === 0 && !spacePressed) {
      const hit = findStampAtWorld(world.x, world.y)
      if (hit) {
        setSelectedStampId(hit.id)
        setSelectedImageId(null)
        pushUndoSnapshot()
        interactionRef.current = {
          mode: 'drag_stamp',
          pointerId: e.pointerId,
          startScreenX: e.clientX,
          startScreenY: e.clientY,
          startViewX: viewport.x,
          startViewY: viewport.y,
          dragStampId: hit.id,
          dragStampOrigin: { x: hit.x, y: hit.y }
        }
        return
      }
      const hitImg = findCanvasImageAtWorld(world.x, world.y)
      if (hitImg) {
        setSelectedImageId(hitImg.id)
        setSelectedStampId(null)
        pushUndoSnapshot()
        interactionRef.current = {
          mode: 'drag_image',
          pointerId: e.pointerId,
          startScreenX: e.clientX,
          startScreenY: e.clientY,
          startViewX: viewport.x,
          startViewY: viewport.y,
          dragImageId: hitImg.id,
          dragImageOrigin: { x: hitImg.x, y: hitImg.y }
        }
        return
      }
      setSelectedStampId(null)
      setSelectedImageId(null)
    }

    // 3. 解析数位板三键独立映射（Windows Ink 橡皮键 / 右键 / 中键）
    const bindings = resolvePenButtons(settings.canvas)
    const mappedAction = getPenMappedAction(e, bindings)

    if (mappedAction === 'undo') {
      undo()
      return
    }
    if (mappedAction === 'none') {
      return
    }

    let effectiveMode: 'draw' | 'erase' | 'pan' | 'select' = 'draw'
    let tempRedPen = false
    if (spacePressed || tool === 'pan') {
      effectiveMode = 'pan'
    } else if (mappedAction) {
      if (mappedAction === 'eraser') effectiveMode = 'erase'
      else if (mappedAction === 'pan') effectiveMode = 'pan'
      else if (mappedAction === 'region_select') effectiveMode = 'select'
      else if (mappedAction === 'red_pen') {
        effectiveMode = 'draw'
        tempRedPen = true
      }
    } else if (tool === 'eraser') {
      effectiveMode = 'erase'
    } else if (tool === 'region_select') {
      effectiveMode = 'select'
    }

    interactionRef.current = {
      mode: effectiveMode,
      pointerId: e.pointerId,
      startScreenX: e.clientX,
      startScreenY: e.clientY,
      startViewX: viewport.x,
      startViewY: viewport.y,
      regionStartWorld: world,
      erasedSomething: false
    }

    if (effectiveMode === 'select') {
      setSelectedRegion({ x: world.x, y: world.y, w: 0, h: 0 })
      return
    }

    if (effectiveMode === 'erase') {
      eraseAtWorld(world.x, world.y)
      return
    }

    if (effectiveMode === 'draw') {
      if (selectedRegion) setSelectedRegion(null)
      if (selectedStampId) setSelectedStampId(null)
      if (selectedImageId) setSelectedImageId(null)
      const isRed = tempRedPen || tool === 'red_pen'
      const pressure = roundPressure(e.pointerType === 'pen' ? Math.max(0.1, e.pressure || 0.5) : 0.5)
      const firstPt: StrokePoint = {
        x: roundCoord(world.x),
        y: roundCoord(world.y),
        pressure,
        t: Date.now()
      }
      activeStrokeDrawnPtsRef.current = 0
      activeStrokeRef.current = {
        id: `stk_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 6)}`,
        layer: isRed ? 'annotation' : 'draft',
        draftVersion: activeRecord.activeDraftVersion,
        color: isRed ? (isInkTheme ? '#f87171' : '#dc2626') : penColor,
        baseWidth: isRed ? Math.max(2.2, penWidth) : penWidth,
        opacity: 1,
        isStraight: e.shiftKey,
        points: [firstPt]
      }
      schedulePresent()
    }
  }

  const handlePointerMove = (e: React.PointerEvent<HTMLCanvasElement>) => {
    // 零延迟更新 OneNote 风格悬板笔尖点位置（复用缓存 rect，彻底消灭循环内 layout 抖动）
    const rect = canvasRectRef.current || refreshCanvasRect()
    if (rect && cursorDotRef.current) {
      const lx = e.clientX - rect.left
      const ly = e.clientY - rect.top
      cursorDotRef.current.style.transform = `translate3d(${lx}px, ${ly}px, 0)`
      if (!cursorVisibleRef.current) {
        cursorVisibleRef.current = true
        setCursorVisible(true)
      }
    }

    if (tool === 'stamp') {
      setHoverWorld(screenToWorldWithRect(e.clientX, e.clientY, rect))
    }

    const inter = interactionRef.current
    if (inter.mode === 'none' || inter.pointerId !== e.pointerId) return

    if (inter.mode === 'drag_stamp' && inter.dragStampId && inter.dragStampOrigin) {
      const dx = (e.clientX - inter.startScreenX) / viewport.scale
      const dy = (e.clientY - inter.startScreenY) / viewport.scale
      updateCanvasStamp(inter.dragStampId, {
        x: inter.dragStampOrigin.x + dx,
        y: inter.dragStampOrigin.y + dy
      })
      return
    }

    if (inter.mode === 'drag_image' && inter.dragImageId && inter.dragImageOrigin) {
      const dx = (e.clientX - inter.startScreenX) / viewport.scale
      const dy = (e.clientY - inter.startScreenY) / viewport.scale
      updateCanvasImage(inter.dragImageId, {
        x: Math.round(inter.dragImageOrigin.x + dx),
        y: Math.round(inter.dragImageOrigin.y + dy)
      })
      return
    }

    if (inter.mode === 'pan') {
      setViewport((v) => ({
        ...v,
        x: inter.startViewX + (e.clientX - inter.startScreenX),
        y: inter.startViewY + (e.clientY - inter.startScreenY)
      }))
      return
    }

    if (inter.mode === 'select' && inter.regionStartWorld) {
      const world = screenToWorldWithRect(e.clientX, e.clientY, rect)
      const sx = inter.regionStartWorld.x
      const sy = inter.regionStartWorld.y
      setSelectedRegion({
        x: Math.min(sx, world.x),
        y: Math.min(sy, world.y),
        w: Math.abs(world.x - sx),
        h: Math.abs(world.y - sy)
      })
      return
    }

    if (inter.mode === 'erase') {
      const world = screenToWorldWithRect(e.clientX, e.clientY, rect)
      eraseAtWorld(world.x, world.y)
      return
    }

    if (inter.mode === 'draw' && activeStrokeRef.current) {
      const stk = activeStrokeRef.current
      const smooth = settings.canvas.smoothing
      // 使用 getCoalescedEvents 提取数位板 200Hz 高采样点，并复用单次 rect 零开销换算坐标
      const nativeEv = e.nativeEvent
      const coalesced =
        typeof nativeEv.getCoalescedEvents === 'function' ? nativeEv.getCoalescedEvents() : [nativeEv]
      const minStepSq = (1.2 / viewport.scale) ** 2
      const rectLeft = rect ? rect.left : 0
      const rectTop = rect ? rect.top : 0
      const invScale = 1 / viewport.scale
      const vx = viewport.x
      const vy = viewport.y
      const alpha = 1 - smooth * 0.55
      const now = Date.now()
      const pts = stk.points
      let added = false

      for (let i = 0; i < coalesced.length; i++) {
        const ev = coalesced[i]
        const wx = (ev.clientX - rectLeft - vx) * invScale
        const wy = (ev.clientY - rectTop - vy) * invScale
        const last = pts[pts.length - 1]
        const rawP = ev.pointerType === 'pen' ? Math.max(0.08, ev.pressure || 0.5) : 0.5
        const nx = last.x + (wx - last.x) * alpha
        const ny = last.y + (wy - last.y) * alpha
        const np = last.pressure + (rawP - last.pressure) * 0.45

        const dx = nx - last.x
        const dy = ny - last.y
        if (dx * dx + dy * dy < minStepSq) continue
        if (stk.isStraight) {
          stk.points = [pts[0], { x: roundCoord(wx), y: roundCoord(wy), pressure: roundPressure(np), t: now }]
          added = true
        } else if (pts.length < 4000) {
          pts.push({ x: roundCoord(nx), y: roundCoord(ny), pressure: roundPressure(np), t: now })
          added = true
        }
      }
      if (added) schedulePresent()
    }
  }

  const handlePointerUp = (e: React.PointerEvent<HTMLCanvasElement>) => {
    const inter = interactionRef.current
    if (inter.pointerId !== e.pointerId) return

    if (inter.mode === 'draw' && activeStrokeRef.current) {
      const finished = activeStrokeRef.current
      activeStrokeRef.current = null
      if (rafIdRef.current !== null) {
        cancelAnimationFrame(rafIdRef.current)
        rafIdRef.current = null
      }

      // 判断能否 O(1) 直接将本笔增量烤进底层 staticCanvas，完全跳过几万点全量重绘
      const rec = useAppStore.getState().activeRecord
      const staticCanvas = staticCanvasRef.current
      const sync = staticSyncRef.current
      let canBake = Boolean(rec && staticCanvas && sync && sync.recordId === rec.id)

      if (canBake && rec) {
        const strokeBounds = getStrokeBounds(finished)
        const activeVer = rec.activeDraftVersion
        if (finished.layer === 'draft') {
          for (const st of rec.stamps) {
            if (st.layer === 'draft' && st.draftVersion === activeVer) {
              const r = getStampHitRadius(st.kind, st.scale)
              if (boundsIntersect(strokeBounds, { minX: st.x - r, minY: st.y - r, maxX: st.x + r, maxY: st.y + r })) {
                canBake = false
                break
              }
            }
          }
          if (canBake && showAnnotations) {
            for (const s of rec.strokes) {
              if (s.layer === 'annotation' && boundsIntersect(strokeBounds, getStrokeBounds(s))) {
                canBake = false
                break
              }
            }
          }
          if (canBake && showAnnotations) {
            for (const st of rec.stamps) {
              if (st.layer === 'annotation') {
                const r = getStampHitRadius(st.kind, st.scale)
                if (boundsIntersect(strokeBounds, { minX: st.x - r, minY: st.y - r, maxX: st.x + r, maxY: st.y + r })) {
                  canBake = false
                  break
                }
              }
            }
          }
        } else if (finished.layer === 'annotation' && showAnnotations) {
          for (const st of rec.stamps) {
            if (st.layer === 'annotation') {
              const r = getStampHitRadius(st.kind, st.scale)
              if (boundsIntersect(strokeBounds, { minX: st.x - r, minY: st.y - r, maxX: st.x + r, maxY: st.y + r })) {
                canBake = false
                break
              }
            }
          }
        }
      }

      if (canBake && staticCanvas) {
        const isVisibleLayer = finished.layer === 'draft' || showAnnotations
        if (isVisibleLayer) {
          const sctx = staticCanvas.getContext('2d')
          if (sctx) {
            const dpr = window.devicePixelRatio || 1
            sctx.save()
            sctx.setTransform(dpr, 0, 0, dpr, 0, 0)
            sctx.translate(viewport.x, viewport.y)
            sctx.scale(viewport.scale, viewport.scale)
            drawSmoothStroke(sctx, finished, settings.canvas.pressureSensitivity)
            sctx.restore()
          }
        }
        clearOverlayCanvas()
        pendingIncrementalStrokeRef.current = finished
      } else {
        clearOverlayCanvas()
        pendingIncrementalStrokeRef.current = null
      }

      appendStrokeToActiveRecord(finished)
    }

    if (inter.mode === 'select') {
      if (selectedRegion && (selectedRegion.w < 20 || selectedRegion.h < 20)) {
        setSelectedRegion(null)
      }
    }

    interactionRef.current.mode = 'none'
    interactionRef.current.pointerId = -1
  }

  // 局部框选快捷操作（发 AI 查马虎 / 提示 / 讲解 / 复制图）
  const handleRegionAction = async (action: 'check_careless' | 'hint' | 'explain' | 'copy') => {
    if (!selectedRegion) return
    const snap = await exportHighContrastSnapshot(selectedRegion)
    if (!snap) {
      showToast('选中区域为空')
      return
    }
    if (action === 'copy') {
      await window.cwk.copyImageDataUrl(snap)
      showToast('已将局部草稿高清图复制到剪贴板')
      setSelectedRegion(null)
      return
    }
    const promptMap = {
      check_careless: '请重点帮我检查框选的这部分手写推导过程，看看有没有符号、计算或思路上的马虎错误。',
      hint: '我写到框选的这一步卡住了，请只给我下一步的关键思路提示，先别直接给完整答案。',
      explain: '请结合题干详细讲解我框选出来的这一部分内容。'
    }
    setSelectedRegion(null)
    setTool('pen')
    prepareMentorPrompt(action, promptMap[action], [{ dataUrl: snap, label: '局部框选手写草稿' }])
    showToast('已带框选草稿填入消息栏，可修改提示词后按 Enter 发送')
  }

  const regionToolbarPos = selectedRegion
    ? {
        left: Math.max(16, Math.min((containerRef.current?.clientWidth || 800) - 340, selectedRegion.x * viewport.scale + viewport.x)),
        top: Math.max(56, (selectedRegion.y + selectedRegion.h) * viewport.scale + viewport.y + 10)
      }
    : null

  const capsuleBtn = (active: boolean) =>
    `p-2 rounded-xl transition flex items-center justify-center ${
      active
        ? 'bg-sky-500/18 text-sky-600 dark:text-sky-300 shadow-inner'
        : 'hover:bg-slate-500/10 opacity-75 hover:opacity-100'
    }`

  const useCustomPenCursor =
    !spacePressed && tool !== 'pan' && tool !== 'region_select'
  const cursorPreset = settings.canvas.cursorPreset || 'dot'
  const cursorSize = Math.max(4, Math.min(24, settings.canvas.cursorSize ?? 8))
  const activeCursorColor =
    tool === 'red_pen'
      ? isInkTheme
        ? '#f87171'
        : '#dc2626'
      : tool === 'eraser'
        ? '#94a3b8'
        : penColor

  const handleToggleBoldBeige = useCallback(() => {
    setBoldBeigeHighlight(!useAppStore.getState().boldBeigeHighlight)
  }, [setBoldBeigeHighlight])

  const handleOpenCardInReader = useCallback(
    (filePath: string) => {
      void openMarkdownByPath(filePath)
    },
    [openMarkdownByPath]
  )

  return (
    <div
      className="relative flex-1 h-full flex flex-col overflow-hidden"
      style={{ backgroundColor: 'var(--bg-canvas)' }}
      onContextMenu={(e) => e.preventDefault()}
    >
      {/* 1. 软件名下方、草稿标签上方的「预设图元快捷栏」（默认空白 / 电路 / 数学 + 新建 AI 图元） */}
      <StampRibbon />

      {/* 2. 画布正上方极简草稿版本标签页（V1 / V2 / + 新建重做） */}
      {activeRecord && (
        <div
          className="h-8 px-3 border-b flex items-center gap-1 shrink-0 z-20 select-none overflow-x-auto"
          style={{
            backgroundColor: 'var(--bg-panel)',
            borderColor: 'var(--border-subtle)',
            color: 'var(--text-primary)'
          }}
        >
          {Array.from({ length: activeRecord.draftVersionCount }, (_, i) => i + 1).map((v) => {
            const active = v === activeRecord.activeDraftVersion
            const canDelete = activeRecord.draftVersionCount > 1
            const draftLabel = activeRecord.draftNames?.[v]?.trim() || `草稿 V${v}`
            const isEditing = editingDraftVer === v
            const startRename = () => {
              setEditingDraftVer(v)
              setEditingDraftName(activeRecord.draftNames?.[v] || `草稿 V${v}`)
            }
            const commitRename = () => {
              if (editingDraftVer === v) {
                const trimmed = editingDraftName.trim()
                renameDraftVersion(v, trimmed === `草稿 V${v}` ? '' : trimmed)
                setEditingDraftVer(null)
              }
            }
            return (
              <div
                key={v}
                onClick={() => {
                  if (!isEditing) switchDraftVersion(v)
                }}
                onDoubleClick={(e) => {
                  e.stopPropagation()
                  startRename()
                }}
                className={`group relative h-full pl-3 ${canDelete ? 'pr-1.5' : 'pr-2'} text-xs flex items-center gap-1 cursor-pointer transition shrink-0 ${
                  active
                    ? 'font-semibold text-sky-600 dark:text-sky-300'
                    : 'opacity-55 hover:opacity-95'
                }`}
                title={`切换到「${draftLabel}」（双击或点铅笔重命名）`}
              >
                {isEditing ? (
                  <input
                    autoFocus
                    value={editingDraftName}
                    onChange={(e) => setEditingDraftName(e.target.value)}
                    onClick={(e) => e.stopPropagation()}
                    onBlur={commitRename}
                    onKeyDown={(e) => {
                      e.stopPropagation()
                      if (e.key === 'Enter') commitRename()
                      if (e.key === 'Escape') setEditingDraftVer(null)
                    }}
                    className="w-24 px-1.5 py-0.5 text-xs rounded border border-sky-400/70 bg-transparent outline-none"
                    maxLength={24}
                  />
                ) : (
                  <>
                    <span className="max-w-[120px] truncate">{draftLabel}</span>
                    <button
                      type="button"
                      onClick={(e) => {
                        e.stopPropagation()
                        startRename()
                      }}
                      className="p-0.5 rounded hover:bg-slate-500/15 opacity-0 group-hover:opacity-75 hover:!opacity-100 transition"
                      title={`重命名「${draftLabel}」`}
                    >
                      <Pencil className="w-2.5 h-2.5" />
                    </button>
                  </>
                )}
                {canDelete && !isEditing && (
                  <button
                    type="button"
                    onClick={(e) => {
                      e.stopPropagation()
                      deleteDraftVersion(v)
                    }}
                    className="p-0.5 rounded hover:bg-rose-500/15 hover:text-rose-500 opacity-45 group-hover:opacity-100 transition"
                    title={`删除「${draftLabel}」`}
                  >
                    <X className="w-3 h-3" />
                  </button>
                )}
                {active && (
                  <span className="absolute bottom-0 left-2 right-2 h-[2px] rounded-full bg-sky-500" />
                )}
              </div>
            )
          })}
          <button
            onClick={createNewDraftVersion}
            className="ml-0.5 px-2 py-0.5 rounded-lg text-xs opacity-60 hover:opacity-100 hover:bg-slate-500/10 flex items-center gap-1 transition shrink-0"
            title="新建干净草稿标签页（自动隐藏红笔批注便于独立重做）"
          >
            <Plus className="w-3.5 h-3.5" />
            <span>新草稿</span>
          </button>

          <button
            type="button"
            onClick={() => void pinMarkdownFileToDraft()}
            className="ml-0.5 px-2 py-0.5 rounded-lg text-xs text-sky-600 dark:text-sky-300 bg-sky-500/10 hover:bg-sky-500/20 flex items-center gap-1 transition shrink-0 font-medium"
            title="选择本地 .md 文档作为可交互小窗口放进当前草稿（类似贴图，可拖动、缩放、滚动阅读、锁定）"
          >
            <FileText className="w-3 h-3" />
            <span>+ 贴 .md</span>
          </button>

          {/* 右侧画布缩放快捷控件（专为数位板笔设计，无滚轮也能轻松调节画布大小） */}
          <div
            className="ml-auto flex items-center gap-0.5 pl-2 shrink-0"
            title="调节画布缩放比例（数位板笔点击 - / + 即可缩放，点百分比复位 100%）"
          >
            <button
              type="button"
              onClick={() => zoomCanvasBy(0.85)}
              className="w-6 h-6 rounded-md border flex items-center justify-center text-sm font-semibold opacity-75 hover:opacity-100 hover:bg-slate-500/12 transition"
              style={{ borderColor: 'var(--border-subtle)' }}
              title="缩小画布"
            >
              −
            </button>
            <button
              type="button"
              onClick={resetCanvasView}
              className="min-w-[44px] h-6 px-1.5 rounded-md text-[11px] font-mono opacity-75 hover:opacity-100 hover:bg-slate-500/12 transition"
              title="点击重置画布缩放为 100% 并回到原点"
            >
              {Math.round(viewport.scale * 100)}%
            </button>
            <button
              type="button"
              onClick={() => zoomCanvasBy(1.18)}
              className="w-6 h-6 rounded-md border flex items-center justify-center text-sm font-semibold opacity-75 hover:opacity-100 hover:bg-slate-500/12 transition"
              style={{ borderColor: 'var(--border-subtle)' }}
              title="放大画布"
            >
              +
            </button>
          </div>
        </div>
      )}

      {/* 画布主体区域 */}
      <div ref={containerRef} className="relative flex-1 min-h-0 overflow-hidden">
        {/* 顶部可折叠多图题干区（无图时零占位；支持点击居中放置与按住拖拽定位放置） */}
        <ProblemDock resolveDropWorld={resolveDropWorld} />

        {/* 底层静态笔迹画布（承载底纹/贴图/历史笔迹，书写期间零拷贝） */}
        <canvas
          ref={staticCanvasRef}
          className="w-full h-full block pointer-events-none select-none"
        />

        {/* 顶层透明动态画布（仅绘制当前落笔增量段与选区/预览，进入绘画区隐藏系统鼠标） */}
        <canvas
          ref={canvasRef}
          className={`absolute inset-0 w-full h-full block touch-none ${
            spacePressed || tool === 'pan'
              ? 'cursor-grab'
              : tool === 'region_select'
                ? 'cursor-crosshair'
                : 'ink-hide-cursor'
          }`}
          onPointerEnter={(e) => {
            const rect = refreshCanvasRect()
            if (rect && cursorDotRef.current) {
              cursorDotRef.current.style.transform = `translate3d(${e.clientX - rect.left}px, ${e.clientY - rect.top}px, 0)`
            }
            cursorVisibleRef.current = true
            setCursorVisible(true)
          }}
          onPointerLeave={() => {
            cursorVisibleRef.current = false
            setCursorVisible(false)
            setHoverWorld(null)
          }}
          onPointerDown={handlePointerDown}
          onPointerMove={handlePointerMove}
          onPointerUp={handlePointerUp}
          onPointerCancel={handlePointerUp}
        />

        {/* OneNote 风格零延迟悬板笔尖点 */}
        <div
          ref={cursorDotRef}
          className="pointer-events-none absolute top-0 left-0 z-30 will-change-transform"
          style={{
            opacity: cursorVisible && useCustomPenCursor ? 1 : 0,
            transition: 'opacity 80ms ease-out'
          }}
        >
          {tool === 'eraser' ? (
            <div
              className="-translate-x-1/2 -translate-y-1/2 rounded-full border-2 border-dashed"
              style={{
                width: Math.max(14, cursorSize * 2),
                height: Math.max(14, cursorSize * 2),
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
                backgroundColor: tool === 'red_pen' ? '#ef4444' : '#0ea5e9',
                boxShadow:
                  tool === 'red_pen'
                    ? '0 0 0 4px rgba(239, 68, 68, 0.28), 0 0 10px rgba(239, 68, 68, 0.45)'
                    : '0 0 0 4px rgba(14, 165, 233, 0.28), 0 0 10px rgba(14, 165, 233, 0.45)'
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

      {/* 钉在画布上的 AI 要点 / 可交互 .md 文档小窗口（世界坐标：按当前草稿版本独立，完全跟随画布平移与缩放） */}
      {activeRecord?.pinnedCards
        .filter((card) => isItemInDraftVersion(card, activeRecord.activeDraftVersion))
        .map((card) => (
          <PinnedFormulaCard
            key={card.id}
            card={card}
            viewport={viewport}
            baseFontSize={settings.canvas.fontSize || 14}
            boldBeigeHighlight={boldBeigeHighlight}
            onToggleBoldBeige={handleToggleBoldBeige}
            onBeforeMutate={pushUndoSnapshot}
            onUpdateCard={updatePinnedCard}
            onRemoveCard={removePinnedCard}
            onOpenInReaderPath={handleOpenCardInReader}
            onToast={showToast}
          />
        ))}

      {/* 局部框选发 AI 悬浮快捷栏 */}
      {selectedRegion && selectedRegion.w > 20 && selectedRegion.h > 20 && regionToolbarPos && (
        <div
          className="absolute z-30 flex items-center gap-1 px-2 py-1.5 rounded-2xl border shadow-lg backdrop-blur-md text-xs"
          style={{
            left: regionToolbarPos.left,
            top: regionToolbarPos.top,
            backgroundColor: 'var(--bg-elevated)',
            borderColor: 'var(--border-subtle)',
            color: 'var(--text-primary)'
          }}
        >
          <button
            onClick={() => void handleRegionAction('check_careless')}
            className="flex items-center gap-1 px-2.5 py-1 rounded-xl bg-amber-500/15 text-amber-600 dark:text-amber-300 hover:bg-amber-500/25 font-medium"
          >
            <SearchCheck className="w-3.5 h-3.5" />
            <span>查这块马虎</span>
          </button>
          <button
            onClick={() => void handleRegionAction('hint')}
            className="flex items-center gap-1 px-2 py-1 rounded-xl hover:bg-slate-500/10"
          >
            <Lightbulb className="w-3.5 h-3.5 text-sky-500" />
            <span>给提示</span>
          </button>
          <button
            onClick={() => void handleRegionAction('explain')}
            className="flex items-center gap-1 px-2 py-1 rounded-xl hover:bg-slate-500/10"
          >
            <Sparkles className="w-3.5 h-3.5 text-violet-500" />
            <span>讲解</span>
          </button>
          <button
            onClick={() => void handleRegionAction('copy')}
            className="p-1.5 rounded-xl hover:bg-slate-500/10 opacity-75"
            title="复制局部图"
          >
            <Copy className="w-3.5 h-3.5" />
          </button>
          <button
            onClick={() => setSelectedRegion(null)}
            className="p-1.5 rounded-xl hover:bg-slate-500/10 opacity-60"
            title="取消框选"
          >
            <X className="w-3.5 h-3.5" />
          </button>
        </div>
      )}

      {/* 已选中图元的悬浮编辑条（改标注 / 旋转 / 缩放 / 删除） */}
      {selectedStampId && activeRecord && (() => {
        const sel = activeRecord.stamps.find((st) => st.id === selectedStampId)
        if (!sel) return null
        const r = getStampHitRadius(sel.kind, sel.scale)
        const left = Math.max(
          16,
          Math.min((containerRef.current?.clientWidth || 800) - 340, sel.x * viewport.scale + viewport.x - 140)
        )
        const top = Math.max(12, (sel.y - r) * viewport.scale + viewport.y - 46)
        return (
          <div
            className="absolute z-30 flex items-center gap-1.5 px-2.5 py-1.5 rounded-2xl border shadow-lg backdrop-blur-md text-xs"
            style={{
              left,
              top,
              backgroundColor: 'var(--bg-elevated)',
              borderColor: 'var(--border-subtle)',
              color: 'var(--text-primary)'
            }}
          >
            <input
              value={sel.label}
              onChange={(e) => updateCanvasStamp(sel.id, { label: e.target.value })}
              placeholder="标注"
              className="w-16 px-1.5 py-0.5 rounded-lg border bg-transparent text-xs outline-none focus:border-sky-500"
              style={{ borderColor: 'var(--border-subtle)' }}
              title="修改图元标注文字"
            />
            <button
              onClick={() => updateCanvasStamp(sel.id, { rotation: (sel.rotation + 90) % 360 })}
              className="p-1.5 rounded-lg hover:bg-slate-500/12"
              title="旋转 90° (R)"
            >
              <RotateCw className="w-3.5 h-3.5" />
            </button>
            <button
              onClick={() => updateCanvasStamp(sel.id, { scale: Math.min(2.6, Number((sel.scale + 0.15).toFixed(2))) })}
              className="p-1.5 rounded-lg hover:bg-slate-500/12"
              title="放大图元"
            >
              <ZoomIn className="w-3.5 h-3.5" />
            </button>
            <button
              onClick={() => updateCanvasStamp(sel.id, { scale: Math.max(0.45, Number((sel.scale - 0.15).toFixed(2))) })}
              className="p-1.5 rounded-lg hover:bg-slate-500/12"
              title="缩小图元"
            >
              <ZoomOut className="w-3.5 h-3.5" />
            </button>
            <button
              onClick={() => {
                deleteCanvasStamp(sel.id)
                setSelectedStampId(null)
              }}
              className="p-1.5 rounded-lg hover:bg-rose-500/15 text-rose-500"
              title="删除此图元 (Delete)"
            >
              <Trash2 className="w-3.5 h-3.5" />
            </button>
            <button
              onClick={() => setSelectedStampId(null)}
              className="p-1 rounded-lg hover:bg-slate-500/10 opacity-60"
              title="完成编辑"
            >
              <X className="w-3.5 h-3.5" />
            </button>
          </div>
        )
      })()}

      {/* 画布题目图专属操作手柄（按当前草稿版本独立显示，位于图片外侧不挡书写：拖动 / 缩放 / 删除） */}
      {activeRecord?.canvasImages
        .filter((ci) => isItemInDraftVersion(ci, activeRecord.activeDraftVersion))
        .map((ci) => {
        const screenX = ci.x * viewport.scale + viewport.x
        const screenY = ci.y * viewport.scale + viewport.y
        const screenW = ci.width * viewport.scale
        const screenH = ci.height * viewport.scale
        const scaleImg = (factor: number) => {
          pushUndoSnapshot()
          const nextW = Math.max(120, Math.min(1600, Math.round(ci.width * factor)))
          const ratio = ci.height / Math.max(1, ci.width)
          const nextH = Math.max(80, Math.round(nextW * ratio))
          updateCanvasImage(ci.id, { width: nextW, height: nextH })
        }
        const startHandleDrag = (e: React.PointerEvent) => {
          if (e.button !== 0) return
          e.preventDefault()
          e.stopPropagation()
          setSelectedImageId(ci.id)
          pushUndoSnapshot()
          const sx = e.clientX
          const sy = e.clientY
          const ox = ci.x
          const oy = ci.y
          const sc = Math.max(0.25, viewport.scale)
          startRobustPointerDrag({
            pointerId: e.pointerId,
            captureTarget: e.currentTarget,
            onMove: (ev) => {
              updateCanvasImage(ci.id, {
                x: Math.round(ox + (ev.clientX - sx) / sc),
                y: Math.round(oy + (ev.clientY - sy) / sc)
              })
            }
          })
        }
        const startCornerResize = (e: React.PointerEvent) => {
          if (e.button !== 0) return
          e.preventDefault()
          e.stopPropagation()
          setSelectedImageId(ci.id)
          pushUndoSnapshot()
          const sx = e.clientX
          const ow = ci.width
          const aspect = ci.height / Math.max(1, ci.width)
          const sc = Math.max(0.25, viewport.scale)
          startRobustPointerDrag({
            pointerId: e.pointerId,
            captureTarget: e.currentTarget,
            onMove: (ev) => {
              const nextW = Math.max(120, Math.min(1600, Math.round(ow + (ev.clientX - sx) / sc)))
              const nextH = Math.max(80, Math.round(nextW * aspect))
              updateCanvasImage(ci.id, { width: nextW, height: nextH })
            }
          })
        }
        if (ci.locked) {
          return (
            <button
              key={ci.id}
              type="button"
              onPointerDown={(e) => e.stopPropagation()}
              onClick={(e) => {
                e.stopPropagation()
                updateCanvasImage(ci.id, { locked: false })
                setSelectedImageId(ci.id)
                showToast('已解锁图片，可自由拖动 / 缩放 / 删除')
              }}
              className="absolute z-20 w-6 h-6 rounded-lg border shadow-sm flex items-center justify-center opacity-65 hover:opacity-100 hover:scale-105 transition select-none"
              style={{
                left: screenX + screenW - 26,
                top: screenY + screenH - 26,
                backgroundColor: 'var(--bg-elevated)',
                borderColor: 'var(--border-subtle)',
                color: 'var(--text-secondary)'
              }}
              title="图片已锁定（点击一下解锁）"
            >
              <Lock className="w-3 h-3" />
            </button>
          )
        }
        return (
          <React.Fragment key={ci.id}>
            {/* 图片顶部外侧迷你控制条（拖动 / 放大 / 缩小 / 锁定 / 删除） */}
            <div
              className="absolute z-20 flex items-center gap-1 px-2 py-0.5 rounded-t-xl rounded-b-md border shadow-sm text-[11px] select-none"
              style={{
                left: screenX,
                top: screenY - 28,
                backgroundColor: 'var(--bg-elevated)',
                borderColor: selectedImageId === ci.id ? '#0ea5e9' : 'var(--border-subtle)',
                color: 'var(--text-primary)'
              }}
              onPointerDown={(e) => e.stopPropagation()}
            >
              <span
                onPointerDown={startHandleDrag}
                className="cursor-move touch-none flex items-center gap-1 pr-1 font-medium opacity-80 hover:opacity-100 max-w-[130px] truncate"
                title="按住拖动题目图片位置"
              >
                <span>⋮⋮</span>
                <span className="truncate">{ci.caption || '题目图片'}</span>
              </span>
              <button
                type="button"
                onClick={() => scaleImg(1.18)}
                className="p-0.5 rounded hover:bg-slate-500/15"
                title="放大图片"
              >
                <ZoomIn className="w-3 h-3" />
              </button>
              <button
                type="button"
                onClick={() => scaleImg(0.85)}
                className="p-0.5 rounded hover:bg-slate-500/15"
                title="缩小图片"
              >
                <ZoomOut className="w-3 h-3" />
              </button>
              <button
                type="button"
                onClick={() => {
                  updateCanvasImage(ci.id, { locked: true })
                  if (selectedImageId === ci.id) setSelectedImageId(null)
                  showToast('图片已锁定（仅留右下角小锁键，点击即可解锁）')
                }}
                className="p-0.5 rounded hover:bg-amber-500/20 text-amber-500/90 hover:text-amber-400"
                title="锁定图片（隐藏工具栏与边框，防止误触；锁定后仅在右下角留解锁小键）"
              >
                <Lock className="w-3 h-3" />
              </button>
              <button
                type="button"
                onClick={() => {
                  pushUndoSnapshot()
                  removeCanvasImage(ci.id)
                  if (selectedImageId === ci.id) setSelectedImageId(null)
                }}
                className="p-0.5 rounded hover:bg-rose-500/20 text-rose-500 flex items-center gap-0.5 font-medium"
                title="删除此画布图片（支持 Ctrl+Z 撤销）"
              >
                <Trash2 className="w-3 h-3" />
              </button>
            </div>

            {/* 右下角等比拖拽缩放小角标 */}
            <div
              onPointerDown={startCornerResize}
              className="absolute z-20 w-4 h-4 rounded-full border shadow-sm flex items-center justify-center cursor-nwse-resize touch-none text-[9px] select-none opacity-75 hover:opacity-100 hover:scale-110 transition"
              style={{
                left: screenX + screenW - 8,
                top: screenY + screenH - 8,
                backgroundColor: 'var(--bg-elevated)',
                borderColor: '#0ea5e9',
                color: '#0ea5e9'
              }}
              title="按住右下角拖拽等比缩放图片"
            >
              ↘
            </div>
          </React.Fragment>
        )
      })}

      {/* 电路/数学/AI 图元放置中提示条 */}
      {tool === 'stamp' && pendingStamp && (
        <div
          className="absolute bottom-20 left-1/2 -translate-x-1/2 z-30 flex items-center gap-2 px-3 py-1.5 rounded-full border shadow-md text-xs backdrop-blur-md"
          style={{
            backgroundColor: 'var(--bg-elevated)',
            borderColor: 'var(--border-subtle)',
            color: 'var(--text-primary)'
          }}
        >
          <span>点击画布放置「{pendingStamp.label || pendingStamp.kind}」</span>
          <button
            onClick={rotatePendingStamp}
            className="flex items-center gap-1 px-2 py-0.5 rounded-full bg-sky-500/15 text-sky-600 dark:text-sky-300"
          >
            <RotateCw className="w-3 h-3" /> R 旋转 ({pendingStamp.rotation}°)
          </button>
          <button
            onClick={() => scalePendingStamp(-0.15)}
            className="px-1.5 py-0.5 rounded-full hover:bg-slate-500/12"
            title="缩小 ([)"
          >
            -
          </button>
          <span className="font-mono text-[11px]">{Math.round(pendingStamp.scale * 100)}%</span>
          <button
            onClick={() => scalePendingStamp(0.15)}
            className="px-1.5 py-0.5 rounded-full hover:bg-slate-500/12"
            title="放大 (])"
          >
            +
          </button>
          <button onClick={() => setTool('pen')} className="opacity-65 hover:opacity-100">
            取消
          </button>
        </div>
      )}

      {/* 墨笔颜色与粗细极简浮条（再次点击墨笔展开） */}
      {penPopoverOpen && (
        <div
          className="absolute bottom-20 left-1/2 -translate-x-1/2 z-30 flex items-center gap-3 px-3.5 py-2 rounded-2xl border shadow-lg backdrop-blur-md text-xs"
          style={{
            backgroundColor: 'var(--bg-elevated)',
            borderColor: 'var(--border-subtle)',
            color: 'var(--text-primary)'
          }}
        >
          <div className="flex items-center gap-1.5">
            {(isInkTheme
              ? ['#e2e8f0', '#38bdf8', '#34d399', '#fbbf24', '#c084fc']
              : ['#1e293b', '#2563eb', '#059669', '#d97706', '#7c3aed']
            ).map((c) => (
              <button
                key={c}
                onClick={() => {
                  setPenColor(c)
                  setTool('pen')
                }}
                className={`w-5 h-5 rounded-full border-2 transition ${
                  penColor.toLowerCase() === c.toLowerCase() ? 'scale-115 border-sky-500' : 'border-transparent hover:scale-105'
                }`}
                style={{ backgroundColor: c }}
                title="切换笔色"
              />
            ))}
          </div>
          <div className="w-px h-4 bg-slate-400/25" />
          <div className="flex items-center gap-1.5">
            {[
              [1.6, '细'],
              [2.6, '中'],
              [4.2, '粗']
            ].map(([w, label]) => (
              <button
                key={label}
                onClick={() => setPenWidth(Number(w))}
                className={`px-2 py-0.5 rounded-lg text-[11px] ${
                  Math.abs(penWidth - Number(w)) < 0.4
                    ? 'bg-sky-500/15 text-sky-600 dark:text-sky-300 font-medium'
                    : 'hover:bg-slate-500/10 opacity-70'
                }`}
              >
                {label}
              </button>
            ))}
            <input
              type="range"
              min={1.0}
              max={6.5}
              step={0.2}
              value={penWidth}
              onChange={(e) => setPenWidth(Number(e.target.value))}
              className="w-16 accent-sky-600"
              title={`笔迹粗细 ${penWidth.toFixed(1)}px`}
            />
          </div>
        </div>
      )}

      {/* 底部极简浮空笔具胶囊（严控图标数量，零视觉干扰；去掉 backdrop-blur 避免与画布高频重绘引发 GPU 合成卡顿） */}
      <div
        className="absolute bottom-4 left-1/2 -translate-x-1/2 z-20 flex items-center gap-1 px-2 py-1.5 rounded-2xl border shadow-md"
        style={{
          backgroundColor: 'var(--bg-elevated)',
          borderColor: 'var(--border-subtle)',
          color: 'var(--text-primary)'
        }}
      >
        <button
          onClick={() => {
            if (tool === 'pen') setPenPopoverOpen((v) => !v)
            else {
              setTool('pen')
              setPenPopoverOpen(false)
            }
          }}
          className={`relative ${capsuleBtn(tool === 'pen')}`}
          title="压感墨笔（再点一下调颜色与粗细；Shift 画直线）"
        >
          <PenTool className="w-4 h-4" />
          <span
            className="absolute bottom-1 right-1 w-2 h-2 rounded-full border border-white/80"
            style={{ backgroundColor: penColor }}
          />
        </button>
        <button
          onClick={() => {
            setTool('red_pen')
            setPenPopoverOpen(false)
          }}
          className={capsuleBtn(tool === 'red_pen')}
          title="红笔批注层（复习时可一键隐藏）"
        >
          <Highlighter className="w-4 h-4 text-rose-500" />
        </button>
        <button
          onClick={() => {
            setTool('eraser')
            setPenPopoverOpen(false)
          }}
          className={capsuleBtn(tool === 'eraser')}
          title="整笔橡皮擦"
        >
          <Eraser className="w-4 h-4" />
        </button>
        <button
          onClick={() => {
            setTool('region_select')
            setPenPopoverOpen(false)
          }}
          className={capsuleBtn(tool === 'region_select')}
          title="框选局部草稿直接发给 AI 查马虎"
        >
          <Scan className="w-4 h-4" />
        </button>
        <button
          onClick={() => {
            setTool('pan')
            setPenPopoverOpen(false)
          }}
          className={capsuleBtn(tool === 'pan')}
          title="抓手：拖动空白平移画布；点击/拖动已有图元可挪位、缩放、旋转或删除"
        >
          <Hand className="w-4 h-4" />
        </button>

        <div className="w-px h-5 mx-1 bg-slate-400/25" />

        <button
          onClick={undo}
          disabled={!canUndo}
          className="p-2 rounded-xl hover:bg-slate-500/10 disabled:opacity-30"
          title="撤销 (Ctrl+Z)"
        >
          <Undo2 className="w-4 h-4" />
        </button>
        <button
          onClick={redo}
          disabled={!canRedo}
          className="p-2 rounded-xl hover:bg-slate-500/10 disabled:opacity-30"
          title="重做 (Ctrl+Y)"
        >
          <Redo2 className="w-4 h-4" />
        </button>

        <div className="w-px h-5 mx-1 bg-slate-400/25" />

        <button
          onClick={toggleShowAnnotations}
          className={capsuleBtn(!showAnnotations)}
          title={showAnnotations ? '隐藏红笔批注层（独立重做）' : '显示红笔批注层'}
        >
          {showAnnotations ? <Eye className="w-4 h-4" /> : <EyeOff className="w-4 h-4 text-amber-500" />}
        </button>

        <button
          onClick={() => setActiveModal('command')}
          className="ml-0.5 flex items-center gap-1 px-2.5 py-1.5 rounded-xl bg-slate-900 text-white dark:bg-slate-100 dark:text-slate-900 text-xs font-medium hover:opacity-90"
          title="按需呼出隐藏理科工具与记忆库 (Ctrl+K)"
        >
          <Plus className="w-3.5 h-3.5" />
          <span>工具</span>
        </button>
      </div>

      {/* 左下角极简计时插件 */}
      <StudyTimerWidget />

      {/* 右下角极低调缩放指示（点击归位） */}
      <button
        onDoubleClick={() => setViewport({ x: 0, y: 0, scale: 1 })}
        onClick={() => setViewport({ x: 0, y: 0, scale: 1 })}
        className="absolute bottom-4 right-4 z-10 px-2 py-1 rounded-lg text-[11px] opacity-45 hover:opacity-90 transition"
        style={{ color: 'var(--text-secondary)' }}
        title="点击重置画布视角"
      >
        {Math.round(viewport.scale * 100)}%
      </button>
      </div>
    </div>
  )
}

const PinnedFormulaCard: React.FC<{
  card: PinnedCard
  viewport: Viewport
  baseFontSize: number
  boldBeigeHighlight: boolean
  onToggleBoldBeige: () => void
  onBeforeMutate: () => void
  onUpdateCard: (
    id: string,
    patch: Partial<
      Pick<PinnedCard, 'x' | 'y' | 'width' | 'height' | 'markdown' | 'fontScale' | 'collapsed' | 'locked'>
    >
  ) => void
  onRemoveCard: (id: string) => void
  onOpenInReaderPath?: (filePath: string) => void
  onToast: (msg: string) => void
}> = React.memo(({
  card,
  viewport,
  baseFontSize,
  boldBeigeHighlight,
  onToggleBoldBeige,
  onBeforeMutate,
  onUpdateCard,
  onRemoveCard,
  onOpenInReaderPath,
  onToast
}) => {
  const cardElRef = useRef<HTMLDivElement>(null)
  const bodyRef = useRef<HTMLDivElement>(null)
  const activeDragCancelRef = useRef<(() => void) | null>(null)
  const [tocOpen, setTocOpen] = useState(false)
  const [refreshing, setRefreshing] = useState(false)
  const [dragging, setDragging] = useState(false)

  useEffect(() => {
    return () => {
      activeDragCancelRef.current?.()
      activeDragCancelRef.current = null
    }
  }, [])

  const onUpdate = (
    patch: Partial<
      Pick<PinnedCard, 'x' | 'y' | 'width' | 'height' | 'markdown' | 'fontScale' | 'collapsed' | 'locked'>
    >
  ) => onUpdateCard(card.id, patch)
  const onRemove = () => onRemoveCard(card.id)
  const onOpenInReader =
    card.sourceFilePath && onOpenInReaderPath
      ? () => onOpenInReaderPath(card.sourceFilePath!)
      : undefined

  const isDoc = card.kind === 'markdown_doc' || Boolean(card.sourceFilePath)
  const cardWidth = Math.max(280, card.width || (isDoc ? 540 : 380))
  const fontScale = card.fontScale && card.fontScale >= 70 && card.fontScale <= 160 ? card.fontScale : 100
  const effectiveFontPx = Math.round(baseFontSize * (fontScale / 100) * 10) / 10
  const headings = useMemo(() => extractMarkdownHeadings(card.markdown || ''), [card.markdown])

  const startMove = (e: React.PointerEvent<HTMLDivElement>) => {
    if (e.button !== 0 || card.locked) return
    e.preventDefault()
    e.stopPropagation()
    activeDragCancelRef.current?.()

    const sx = e.clientX
    const sy = e.clientY
    const ox = card.x
    const oy = card.y
    const sc = Math.max(0.25, viewport.scale || 1)
    const vx = viewport.x
    const vy = viewport.y
    let latestX = ox
    let latestY = oy
    let moved = false
    setDragging(true)

    const cancel = startRobustPointerDrag({
      pointerId: e.pointerId,
      captureTarget: e.currentTarget,
      onMove: (ev) => {
        const nextX = Math.round(ox + (ev.clientX - sx) / sc)
        const nextY = Math.round(oy + (ev.clientY - sy) / sc)
        if (nextX === latestX && nextY === latestY) return
        latestX = nextX
        latestY = nextY
        moved = true
        // 拖动期间直接改 DOM 坐标（零 React/Store 重渲染，不卡顿不丢松手事件）
        if (cardElRef.current) {
          cardElRef.current.style.left = `${latestX * sc + vx}px`
          cardElRef.current.style.top = `${latestY * sc + vy}px`
        }
      },
      onEnd: () => {
        activeDragCancelRef.current = null
        setDragging(false)
        if (moved) {
          onBeforeMutate()
          onUpdate({ x: latestX, y: latestY })
        }
      }
    })
    activeDragCancelRef.current = cancel
  }

  const startResize = (e: React.PointerEvent<HTMLDivElement>) => {
    if (e.button !== 0 || card.locked) return
    e.preventDefault()
    e.stopPropagation()
    activeDragCancelRef.current?.()

    const sx = e.clientX
    const sy = e.clientY
    const ow = cardWidth
    const oh = card.height || bodyRef.current?.offsetHeight || 340
    const sc = Math.max(0.25, viewport.scale || 1)
    let latestW = ow
    let latestH = oh
    let resized = false
    setDragging(true)

    const cancel = startRobustPointerDrag({
      pointerId: e.pointerId,
      captureTarget: e.currentTarget,
      onMove: (ev) => {
        const nextW = Math.max(280, Math.min(1200, Math.round(ow + (ev.clientX - sx) / sc)))
        const nextH = Math.max(140, Math.min(1100, Math.round(oh + (ev.clientY - sy) / sc)))
        if (nextW === latestW && nextH === latestH) return
        latestW = nextW
        latestH = nextH
        resized = true
        if (cardElRef.current) {
          cardElRef.current.style.width = `${latestW}px`
        }
        if (bodyRef.current) {
          bodyRef.current.style.height = `${latestH}px`
          bodyRef.current.style.maxHeight = 'none'
        }
      },
      onEnd: () => {
        activeDragCancelRef.current = null
        setDragging(false)
        if (resized) {
          onBeforeMutate()
          onUpdate({ width: latestW, height: latestH })
        }
      }
    })
    activeDragCancelRef.current = cancel
  }

  const stepWidth = (delta: number) => {
    if (card.locked) return
    onBeforeMutate()
    onUpdate({ width: Math.max(280, Math.min(1200, cardWidth + delta)) })
  }

  const stepFont = (delta: number) => {
    const next = Math.max(70, Math.min(160, fontScale + delta))
    onUpdate({ fontScale: next })
  }

  const handleRefreshFromDisk = async () => {
    if (!card.sourceFilePath || refreshing) return
    setRefreshing(true)
    try {
      const fresh = await window.cwk.readMarkdownFile(card.sourceFilePath)
      if (!fresh) {
        onToast('刷新失败：原 .md 文件可能已移动或删除')
        return
      }
      onUpdate({ markdown: fresh.content })
      onToast(`已同步磁盘最新文档：${fresh.name}`)
    } finally {
      setRefreshing(false)
    }
  }

  const handleJumpHeading = (headingId: string) => {
    setTocOpen(false)
    const container = bodyRef.current
    if (!container) return
    const target = container.querySelector<HTMLElement>(`#${CSS.escape(headingId)}`)
    if (target) {
      target.scrollIntoView({ behavior: 'smooth', block: 'start' })
    }
  }

  return (
    <div
      ref={cardElRef}
      className={`absolute z-20 rounded-xl border shadow-lg flex flex-col ${
        dragging ? 'ring-2 ring-sky-500/60 shadow-2xl' : isDoc ? 'ring-1 ring-sky-500/20' : ''
      }`}
      style={{
        left: card.x * viewport.scale + viewport.x,
        top: card.y * viewport.scale + viewport.y,
        width: cardWidth,
        transform: `scale(${viewport.scale})`,
        transformOrigin: 'top left',
        backgroundColor: 'var(--bg-elevated)',
        borderColor: dragging
          ? '#0ea5e9'
          : isDoc
            ? 'rgba(14, 165, 233, 0.35)'
            : 'var(--border-subtle)',
        color: 'var(--text-primary)'
      }}
      onPointerDown={(e) => e.stopPropagation()}
      onDoubleClick={(e) => e.stopPropagation()}
    >
      {/* 顶部标题栏：左侧拖动区 + 右侧交互工具（目录 / 字号 / 刷新 / 完整阅读 / 折叠 / 锁定 / 宽窄 / 删除） */}
      <div
        className={`flex items-center justify-between gap-1.5 px-2.5 py-1.5 text-xs font-medium select-none ${
          card.collapsed ? 'rounded-xl' : 'border-b rounded-t-xl'
        }`}
        style={{ borderColor: 'var(--border-subtle)', backgroundColor: 'var(--bg-surface)' }}
      >
        <div
          onPointerDown={startMove}
          className={`flex-1 min-w-0 flex items-center gap-1.5 py-0.5 touch-none ${
            card.locked ? 'cursor-default opacity-80' : dragging ? 'cursor-grabbing opacity-100' : 'cursor-move opacity-85 hover:opacity-100'
          }`}
          title={
            card.locked
              ? '小窗已锁定（点击右侧锁图标解锁后可拖动或调大小）'
              : '按住拖动小窗口位置（跟随画布平移与缩放）'
          }
        >
          {!card.locked && <span className="opacity-50 tracking-tighter shrink-0">⋮⋮</span>}
          {isDoc && <FileText className="w-3.5 h-3.5 text-sky-500 shrink-0" />}
          <span className="truncate">{card.title || '导师要点'}</span>
          {isDoc && (
            <span className="px-1 py-0.2 rounded bg-sky-500/15 text-sky-600 dark:text-sky-300 text-[9px] font-mono shrink-0">
              .md
            </span>
          )}
        </div>

        <div
          className="flex items-center gap-0.5 shrink-0"
          onPointerDown={(e) => e.stopPropagation()}
        >
          {!card.collapsed && headings.length > 0 && (
            <button
              type="button"
              onClick={(e) => {
                e.stopPropagation()
                setTocOpen((v) => !v)
              }}
              className={`p-1 rounded transition ${
                tocOpen
                  ? 'bg-sky-500/20 text-sky-600 dark:text-sky-300'
                  : 'hover:bg-slate-500/15 opacity-70 hover:opacity-100'
              }`}
              title="章节目录快跳"
            >
              <ListTree className="w-3.5 h-3.5" />
            </button>
          )}

          {!card.collapsed && (
            <>
              <button
                type="button"
                onClick={(e) => {
                  e.stopPropagation()
                  onToggleBoldBeige()
                }}
                className={`p-1 rounded transition flex items-center gap-0.5 ${
                  boldBeigeHighlight
                    ? 'bg-amber-300/25 text-amber-700 dark:text-amber-200'
                    : 'hover:bg-slate-500/15 opacity-70 hover:opacity-100'
                }`}
                title={
                  boldBeigeHighlight
                    ? '已开启加粗重点米色荧光笔（点击关闭）'
                    : '开启加粗重点自动米色荧光笔（忽略标题）'
                }
              >
                <span
                  className="w-2.5 h-2.5 rounded-full border border-amber-500/50"
                  style={{ backgroundColor: '#eed9ae' }}
                />
              </button>
              <button
                type="button"
                onClick={(e) => {
                  e.stopPropagation()
                  stepFont(-10)
                }}
                className="px-1 py-0.5 rounded hover:bg-slate-500/15 text-[10px] font-semibold opacity-70 hover:opacity-100"
                title={`缩小文字（当前 ${fontScale}%）`}
              >
                A-
              </button>
              <button
                type="button"
                onClick={(e) => {
                  e.stopPropagation()
                  stepFont(10)
                }}
                className="px-1 py-0.5 rounded hover:bg-slate-500/15 text-[10px] font-semibold opacity-70 hover:opacity-100"
                title={`放大文字（当前 ${fontScale}%）`}
              >
                A+
              </button>
            </>
          )}

          {card.sourceFilePath && (
            <button
              type="button"
              onClick={(e) => {
                e.stopPropagation()
                void handleRefreshFromDisk()
              }}
              className="p-1 rounded hover:bg-slate-500/15 opacity-70 hover:opacity-100"
              title="从磁盘重新读取最新 .md 内容"
            >
              <RefreshCw className={`w-3.5 h-3.5 ${refreshing ? 'animate-spin' : ''}`} />
            </button>
          )}

          {onOpenInReader && (
            <button
              type="button"
              onClick={(e) => {
                e.stopPropagation()
                onOpenInReader()
              }}
              className="p-1 rounded hover:bg-sky-500/15 text-sky-600 dark:text-sky-300 opacity-80 hover:opacity-100"
              title="在完整阅读器中打开（支持荧光笔、批注与悬浮窗问导师）"
            >
              <BookOpen className="w-3.5 h-3.5" />
            </button>
          )}

          {!card.locked && !card.collapsed && (
            <>
              <button
                type="button"
                onClick={(e) => {
                  e.stopPropagation()
                  stepWidth(-70)
                }}
                className="p-1 rounded hover:bg-slate-500/15 opacity-70 hover:opacity-100"
                title="缩窄窗口"
              >
                <ZoomOut className="w-3.5 h-3.5" />
              </button>
              <button
                type="button"
                onClick={(e) => {
                  e.stopPropagation()
                  stepWidth(70)
                }}
                className="p-1 rounded hover:bg-slate-500/15 opacity-70 hover:opacity-100"
                title="加宽窗口"
              >
                <ZoomIn className="w-3.5 h-3.5" />
              </button>
            </>
          )}

          <button
            type="button"
            onClick={(e) => {
              e.stopPropagation()
              setTocOpen(false)
              onUpdate({ collapsed: !card.collapsed })
            }}
            className="p-1 rounded hover:bg-slate-500/15 opacity-70 hover:opacity-100"
            title={card.collapsed ? '展开小窗口' : '折叠成标题条（不挡画布）'}
          >
            {card.collapsed ? <ChevronDown className="w-3.5 h-3.5" /> : <ChevronUp className="w-3.5 h-3.5" />}
          </button>

          <button
            type="button"
            onClick={(e) => {
              e.stopPropagation()
              onUpdate({ locked: !card.locked })
              onToast(card.locked ? '已解锁小窗，可拖动或调整大小' : '已锁定小窗位置，防止书写误触')
            }}
            className={`p-1 rounded transition ${
              card.locked
                ? 'bg-amber-500/20 text-amber-600 dark:text-amber-300'
                : 'hover:bg-slate-500/15 opacity-70 hover:opacity-100'
            }`}
            title={card.locked ? '点击解锁窗口' : '锁定位置防止误拖'}
          >
            {card.locked ? <Lock className="w-3.5 h-3.5" /> : <Unlock className="w-3.5 h-3.5" />}
          </button>

          {!card.locked && (
            <button
              type="button"
              onClick={(e) => {
                e.stopPropagation()
                onRemove()
              }}
              className="p-1 rounded hover:bg-rose-500/20 text-rose-500/80 hover:text-rose-500 transition"
              title="从当前草稿移除此小窗口"
            >
              <X className="w-3.5 h-3.5" />
            </button>
          )}
        </div>
      </div>

      {/* 可折叠的章节目录快跳浮层 */}
      {!card.collapsed && tocOpen && headings.length > 0 && (
        <div
          className="px-2.5 py-2 border-b max-h-48 overflow-y-auto space-y-0.5 text-[11px] select-none"
          style={{ borderColor: 'var(--border-subtle)', backgroundColor: 'var(--bg-canvas)' }}
          onWheel={(e) => e.stopPropagation()}
        >
          {headings.map((h) => (
            <button
              key={h.id}
              type="button"
              onClick={() => handleJumpHeading(h.id)}
              className="block w-full text-left py-0.5 rounded hover:bg-sky-500/15 hover:text-sky-600 dark:hover:text-sky-300 truncate opacity-85 hover:opacity-100"
              style={{ paddingLeft: `${(h.level - 1) * 12 + 6}px` }}
            >
              {h.text}
            </button>
          ))}
        </div>
      )}

      {/* 小窗口正文：完整 Markdown + KaTeX + Mermaid + Callout 渲染，独立滚轮滚动 */}
      {!card.collapsed && (
        <div
          ref={bodyRef}
          className="px-3.5 py-2.5 overflow-y-auto overflow-x-auto select-text"
          style={
            {
              height: card.height ? `${card.height}px` : undefined,
              maxHeight: card.height ? undefined : '520px',
              '--ui-font-size': `${effectiveFontPx}px`,
              fontSize: `${effectiveFontPx}px`
            } as React.CSSProperties
          }
          onWheel={(e) => {
            if (e.ctrlKey || e.metaKey) return
            const el = bodyRef.current
            if (!el) return
            if (el.scrollHeight > el.clientHeight + 2 || el.scrollWidth > el.clientWidth + 2) {
              e.stopPropagation()
            }
          }}
        >
          <MarkdownMath
            content={card.markdown}
            enableHeadingIds
            boldBeigeHighlight={boldBeigeHighlight}
          />
        </div>
      )}

      {/* 右下角拉伸手柄（未锁且未折叠时显示） */}
      {!card.locked && !card.collapsed && (
        <div
          onPointerDown={startResize}
          onDoubleClick={(e) => {
            e.stopPropagation()
            onBeforeMutate()
            onUpdate({ height: undefined })
          }}
          className="absolute right-0.5 bottom-0.5 w-4 h-4 cursor-nwse-resize touch-none flex items-end justify-end p-0.5 opacity-50 hover:opacity-100"
          title="拖动调整小窗口宽高（双击恢复自适应高度）"
        >
          <svg viewBox="0 0 12 12" className="w-3 h-3 text-slate-400">
            <path d="M10 2L2 10M10 6L6 10" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" />
          </svg>
        </div>
      )}
    </div>
  )
})
