import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import {
  BookOpen,
  FolderOpen,
  FileText,
  RefreshCw,
  Maximize2,
  Minimize2,
  PanelLeftClose,
  PanelLeftOpen,
  X,
  ListTree,
  FolderTree,
  StickyNote,
  Clock,
  Search,
  Sparkles,
  Pin,
  Minus,
  Plus,
  ExternalLink,
  Upload,
  Highlighter,
  PenTool,
  Eraser,
  MousePointer2,
  Scan,
  SearchCheck,
  Undo2,
  Trash2,
  Copy,
  MessageSquarePlus,
  Download
} from 'lucide-react'
import type {
  ReaderHighlight,
  ReaderHighlightColor,
  ReaderInkStroke
} from '../../../../shared/types'
import { extractMarkdownHeadings } from '../../../../shared/markdownUtils'
import { useAppStore } from '../../store/useAppStore'
import { MarkdownMath } from '../Canvas/MarkdownMath'
import { ReaderAiFloatingModal, type PendingReaderAsk } from './ReaderAiFloatingModal'
import { ReaderInkOverlay, type ReaderInkMode } from './ReaderInkOverlay'

const FONT_SCALE_KEY = 'cwk_reader_font_scale_v1'

const HIGHLIGHT_COLORS: Array<{
  key: ReaderHighlightColor
  label: string
  swatch: string
  inkHex: string
}> = [
  { key: 'yellow', label: '暖黄荧光', swatch: '#facc15', inkHex: '#facc15' },
  { key: 'pink', label: '樱粉荧光', swatch: '#f472b6', inkHex: '#ec4899' },
  { key: 'cyan', label: '晴青荧光', swatch: '#38bdf8', inkHex: '#38bdf8' },
  { key: 'green', label: '嫩绿荧光', swatch: '#34d399', inkHex: '#10b981' }
]

const PEN_COLORS = [
  { label: '批注红', hex: '#f43f5e' },
  { label: '天际蓝', hex: '#38bdf8' },
  { label: '高亮黄', hex: '#fbbf24' },
  { label: '翡翠绿', hex: '#34d399' }
]

function loadSavedFontScale(): number {
  try {
    const v = Number(localStorage.getItem(FONT_SCALE_KEY))
    if (Number.isFinite(v) && v >= 70 && v <= 180) return Math.round(v)
  } catch {}
  return 100
}

/**
 * 清理容器内之前注入的 <mark class="mentor-hl">，还原为干净文本节点（避免和 React diff 冲突）
 */
function unwrapAllHighlights(container: HTMLElement): void {
  const marks = container.querySelectorAll('mark.mentor-hl')
  marks.forEach((mark) => {
    const parent = mark.parentNode
    if (!parent) return
    while (mark.firstChild) {
      parent.insertBefore(mark.firstChild, mark)
    }
    parent.removeChild(mark)
    parent.normalize()
  })
}

/**
 * 在渲染后的 Markdown 正文 DOM 中安全地把持久化高亮渲染为 <mark>
 */
function applyHighlightsToDom(container: HTMLElement, highlights: ReaderHighlight[]): void {
  unwrapAllHighlights(container)
  if (!highlights.length) return

  const walker = document.createTreeWalker(container, NodeFilter.SHOW_TEXT, {
    acceptNode(node) {
      if (!node.nodeValue || !node.nodeValue.length) return NodeFilter.FILTER_REJECT
      const parentEl = node.parentElement
      if (!parentEl) return NodeFilter.FILTER_REJECT
      if (parentEl.closest('.mentor-mermaid-card, .katex, .mentor-code-header')) {
        return NodeFilter.FILTER_REJECT
      }
      return NodeFilter.FILTER_ACCEPT
    }
  })

  interface TextSegment {
    node: Text
    start: number
    end: number
  }
  const segments: TextSegment[] = []
  let fullText = ''
  let cur: Node | null
  while ((cur = walker.nextNode())) {
    const t = cur as Text
    const val = t.nodeValue || ''
    const start = fullText.length
    fullText += val
    segments.push({ node: t, start, end: fullText.length })
  }
  if (!fullText) return

  interface MatchSpan {
    start: number
    end: number
    hl: ReaderHighlight
  }
  const spans: MatchSpan[] = []

  for (const hl of highlights) {
    const q = hl.quote
    if (!q) continue
    let idx = -1
    if (hl.prefix || hl.suffix) {
      const composite = `${hl.prefix}${q}${hl.suffix}`
      const cIdx = fullText.indexOf(composite)
      if (cIdx !== -1) {
        idx = cIdx + hl.prefix.length
      }
    }
    if (idx === -1 && hl.prefix) {
      const pIdx = fullText.indexOf(`${hl.prefix}${q}`)
      if (pIdx !== -1) idx = pIdx + hl.prefix.length
    }
    if (idx === -1) {
      idx = fullText.indexOf(q)
    }
    if (idx !== -1) {
      spans.push({ start: idx, end: idx + q.length, hl })
    }
  }

  // 过滤重叠并按起始位置从后往前包裹，确保文本节点切分偏移永远准确
  spans.sort((a, b) => a.start - b.start)
  const nonOverlapping: MatchSpan[] = []
  let lastEnd = -1
  for (const sp of spans) {
    if (sp.start >= lastEnd) {
      nonOverlapping.push(sp)
      lastEnd = sp.end
    }
  }

  for (let i = nonOverlapping.length - 1; i >= 0; i--) {
    const { start, end, hl } = nonOverlapping[i]
    for (let s = segments.length - 1; s >= 0; s--) {
      const seg = segments[s]
      if (seg.end <= start || seg.start >= end) continue
      const localStart = Math.max(0, start - seg.start)
      const localEnd = Math.min(seg.node.length, end - seg.start)
      if (localEnd <= localStart) continue

      const targetTextNode = seg.node
      let middleNode = targetTextNode
      if (localEnd < middleNode.length) {
        middleNode.splitText(localEnd)
      }
      if (localStart > 0) {
        middleNode = middleNode.splitText(localStart)
      }

      const mark = document.createElement('mark')
      mark.className = `mentor-hl mentor-hl-${hl.color}${hl.note.trim() ? ' mentor-hl-has-note' : ''}`
      mark.dataset.hlId = hl.id
      if (hl.note.trim()) {
        mark.title = `批注：${hl.note.trim()}`
      }
      middleNode.parentNode?.insertBefore(mark, middleNode)
      mark.appendChild(middleNode)
    }
  }
}

export const MarkdownReaderPane: React.FC = () => {
  const open = useAppStore((s) => s.docReaderOpen)
  const expanded = useAppStore((s) => s.docReaderExpanded)
  const minimized = useAppStore((s) => s.docReaderMinimized)
  const width = useAppStore((s) => s.docReaderWidth)
  const file = useAppStore((s) => s.docReaderFile)
  const folder = useAppStore((s) => s.docReaderFolder)
  const recent = useAppStore((s) => s.docReaderRecent)
  const boldBeigeHighlight = useAppStore((s) => s.boldBeigeHighlight)
  const baseFontSize = useAppStore((s) => s.settings.canvas.fontSize || 14)

  const setOpen = useAppStore((s) => s.setDocReaderOpen)
  const setExpanded = useAppStore((s) => s.setDocReaderExpanded)
  const setMinimized = useAppStore((s) => s.setDocReaderMinimized)
  const setWidth = useAppStore((s) => s.setDocReaderWidth)
  const setBoldBeigeHighlight = useAppStore((s) => s.setBoldBeigeHighlight)
  const openFileDialog = useAppStore((s) => s.openMarkdownFileDialog)
  const openFolderDialog = useAppStore((s) => s.openMarkdownFolderDialog)
  const openByPath = useAppStore((s) => s.openMarkdownByPath)
  const openDropped = useAppStore((s) => s.openDroppedMarkdownFile)
  const refreshFile = useAppStore((s) => s.refreshCurrentMarkdownFile)
  const removeRecent = useAppStore((s) => s.removeRecentMarkdown)
  const pinCardToCanvas = useAppStore((s) => s.pinCardToCanvas)
  const addCanvasImage = useAppStore((s) => s.addCanvasImage)
  const showToast = useAppStore((s) => s.showToast)

  const [navOpen, setNavOpen] = useState(true)
  const [navTab, setNavTab] = useState<'toc' | 'files' | 'notes'>('toc')
  const [fileFilter, setFileFilter] = useState('')
  const [activeHeadingId, setActiveHeadingId] = useState<string>('')
  const [fontScale, setFontScale] = useState<number>(loadSavedFontScale)
  const [dragOver, setDragOver] = useState(false)

  // 文档标注状态（荧光笔文字高亮 + 批注 + 数位板手写涂鸦）
  const [highlights, setHighlights] = useState<ReaderHighlight[]>([])
  const [inkStrokes, setInkStrokes] = useState<ReaderInkStroke[]>([])
  const [inkMode, setInkMode] = useState<ReaderInkMode>('browse')
  const [inkColor, setInkColor] = useState<string>('#ec4899')
  const [inkWidth, setInkWidth] = useState<number>(18)

  // 划选文字快捷气泡
  const [selectionMenu, setSelectionMenu] = useState<{
    quote: string
    prefix: string
    suffix: string
    x: number
    y: number
  } | null>(null)

  // 点击高亮后的批注编辑浮卡
  const [editingHl, setEditingHl] = useState<{
    id: string
    x: number
    y: number
    draftNote: string
  } | null>(null)

  // 独立悬浮 AI 导师答疑窗 + 框选截图确认条
  const [aiModalOpen, setAiModalOpen] = useState(false)
  const [pendingAiAsk, setPendingAiAsk] = useState<PendingReaderAsk | null>(null)
  const [capturedRegion, setCapturedRegion] = useState<{
    dataUrl: string
    x: number
    y: number
  } | null>(null)

  const scrollContainerRef = useRef<HTMLDivElement | null>(null)
  const articleRef = useRef<HTMLDivElement | null>(null)
  const tocItemRefs = useRef<Record<string, HTMLButtonElement | null>>({})
  const programmaticScrollUntilRef = useRef<number>(0)
  const saveAnnoTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null)
  const loadedDocPathRef = useRef<string>('')

  const headings = useMemo(() => (file ? extractMarkdownHeadings(file.content) : []), [file])

  const filteredFolderFiles = useMemo(() => {
    const list = folder?.files || []
    const q = fileFilter.trim().toLowerCase()
    if (!q) return list
    return list.filter(
      (f) => f.name.toLowerCase().includes(q) || f.relativePath.toLowerCase().includes(q)
    )
  }, [folder, fileFilter])

  // 持久化字号缩放比例
  useEffect(() => {
    try {
      localStorage.setItem(FONT_SCALE_KEY, String(fontScale))
    } catch {}
  }, [fontScale])

  // 加载当前文档的荧光笔高亮、批注和手绘笔迹
  useEffect(() => {
    let cancelled = false
    setSelectionMenu(null)
    setEditingHl(null)

    if (!file?.path) {
      loadedDocPathRef.current = ''
      setHighlights([])
      setInkStrokes([])
      return
    }

    loadedDocPathRef.current = file.path
    void window.cwk.loadReaderAnnotations(file.path).then((data) => {
      if (cancelled) return
      setHighlights(data?.highlights || [])
      setInkStrokes(data?.strokes || [])
    })

    return () => {
      cancelled = true
    }
  }, [file?.path])

  // 防抖落盘标注数据
  const persistAnnotations = useCallback(
    (nextHighlights: ReaderHighlight[], nextStrokes: ReaderInkStroke[]) => {
      const targetPath = file?.path
      if (!targetPath || targetPath !== loadedDocPathRef.current) return
      if (saveAnnoTimerRef.current) clearTimeout(saveAnnoTimerRef.current)
      saveAnnoTimerRef.current = setTimeout(() => {
        void window.cwk.saveReaderAnnotations({
          filePath: targetPath,
          highlights: nextHighlights,
          strokes: nextStrokes,
          updatedAt: Date.now()
        })
      }, 260)
    },
    [file?.path]
  )

  const updateHighlights = useCallback(
    (updater: (prev: ReaderHighlight[]) => ReaderHighlight[]) => {
      setHighlights((prev) => {
        const next = updater(prev)
        persistAnnotations(next, inkStrokes)
        return next
      })
    },
    [inkStrokes, persistAnnotations]
  )

  const updateInkStrokes = useCallback(
    (next: ReaderInkStroke[]) => {
      setInkStrokes(next)
      persistAnnotations(highlights, next)
    },
    [highlights, persistAnnotations]
  )

  // 将高亮列表应用到渲染后的正文 DOM，并在卸载/变更前安全清理
  useEffect(() => {
    const container = articleRef.current
    if (!container || !file) return
    const timer = window.setTimeout(() => {
      if (articleRef.current) {
        applyHighlightsToDom(articleRef.current, highlights)
      }
    }, 30)
    return () => {
      window.clearTimeout(timer)
      if (container) unwrapAllHighlights(container)
    }
  }, [file?.path, file?.mtimeMs, file?.content, highlights])

  // Esc 快捷键：优先关闭悬浮编辑卡/气泡 -> 关闭 AI 浮窗 -> 退出宽屏
  useEffect(() => {
    if (!open) return
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key !== 'Escape') return
      if (capturedRegion) {
        setCapturedRegion(null)
      } else if (editingHl) {
        setEditingHl(null)
      } else if (selectionMenu) {
        setSelectionMenu(null)
      } else if (aiModalOpen) {
        setAiModalOpen(false)
      } else if (expanded) {
        setExpanded(false)
      }
    }
    window.addEventListener('keydown', onKeyDown)
    return () => window.removeEventListener('keydown', onKeyDown)
  }, [open, capturedRegion, editingHl, selectionMenu, aiModalOpen, expanded, setExpanded])

  // 点击空白处关闭划选气泡
  useEffect(() => {
    if (!selectionMenu) return
    const onDown = (e: PointerEvent) => {
      const target = e.target as HTMLElement | null
      if (target?.closest('[data-reader-popover="true"]')) return
      setSelectionMenu(null)
    }
    window.addEventListener('pointerdown', onDown)
    return () => window.removeEventListener('pointerdown', onDown)
  }, [selectionMenu])

  if (!open) return null

  // 真实像素字号（彻底修复 CSS 变量自引用循环导致 110% 无效的 Bug）
  const effectiveFontPx = Math.round(baseFontSize * (fontScale / 100) * 10) / 10

  const openFloatingAiWithSelection = (
    selectionText?: string,
    options?: { customPrompt?: string; autoSend?: boolean; images?: Array<{ dataUrl: string; label: string }> }
  ) => {
    setSelectionMenu(null)
    setEditingHl(null)
    setCapturedRegion(null)
    setAiModalOpen(true)
    const hasPayload = Boolean(
      selectionText || options?.customPrompt || (options?.images && options.images.length > 0)
    )
    if (hasPayload) {
      const autoSend = options?.autoSend !== undefined ? options.autoSend : true
      setPendingAiAsk({
        id: Date.now(),
        selection: selectionText,
        images: options?.images,
        autoSend,
        prompt:
          options?.customPrompt ||
          (autoSend
            ? options?.images?.length
              ? '请结合这张截图（包含原文与我的手写内容），检查我写得对不对并帮我讲清楚要点。'
              : '请用通俗直观的方式帮我讲清楚这段重点，点出最容易考错的坑，并举一个简短例子。'
            : '')
      })
    }
  }

  const createHighlight = (
    quote: string,
    prefix: string,
    suffix: string,
    color: ReaderHighlightColor,
    openNoteEditor = false,
    anchor?: { x: number; y: number }
  ) => {
    const now = Date.now()
    const item: ReaderHighlight = {
      id: `hl_${now}_${Math.random().toString(36).slice(2, 6)}`,
      quote,
      prefix,
      suffix,
      color,
      note: '',
      createdAt: now,
      updatedAt: now
    }
    updateHighlights((prev) => [item, ...prev])
    window.getSelection()?.removeAllRanges()
    setSelectionMenu(null)
    if (openNoteEditor && anchor) {
      setEditingHl({
        id: item.id,
        x: Math.max(12, Math.min(anchor.x - 140, window.innerWidth - 310)),
        y: Math.max(60, Math.min(anchor.y + 14, window.innerHeight - 240)),
        draftNote: ''
      })
    } else {
      showToast('已荧光笔高亮标记（自动保存）')
    }
  }

  const handleArticleMouseUp = () => {
    if (inkMode !== 'browse' || !file) return
    const sel = window.getSelection()
    if (!sel || sel.isCollapsed || sel.rangeCount === 0) return
    const text = sel.toString().trim()
    if (!text || text.length < 1) return

    const container = articleRef.current
    if (!container || !sel.anchorNode || !container.contains(sel.anchorNode)) return

    const range = sel.getRangeAt(0)
    const rect = range.getBoundingClientRect()
    if (rect.width === 0 && rect.height === 0) return

    // 采集前后上下文作为锚点，确保多次出现同词也能精准定位
    const full = container.textContent || ''
    const idx = full.indexOf(text)
    const prefix = idx > 0 ? full.slice(Math.max(0, idx - 18), idx) : ''
    const suffix = idx >= 0 ? full.slice(idx + text.length, idx + text.length + 18) : ''

    const popW = 310
    const x = Math.max(12, Math.min(rect.left + rect.width / 2 - popW / 2, window.innerWidth - popW - 12))
    const y = Math.max(54, rect.top - 48)
    setEditingHl(null)
    setSelectionMenu({ quote: text, prefix, suffix, x, y })
  }

  const handleArticleClick = (e: React.MouseEvent<HTMLDivElement>) => {
    if (inkMode !== 'browse') return
    const target = e.target as HTMLElement | null
    const mark = target?.closest('mark.mentor-hl') as HTMLElement | null
    if (!mark) {
      if (editingHl) setEditingHl(null)
      return
    }
    const hlId = mark.dataset.hlId
    if (!hlId) return
    const found = highlights.find((h) => h.id === hlId)
    if (!found) return
    e.stopPropagation()
    const rect = mark.getBoundingClientRect()
    setSelectionMenu(null)
    setEditingHl({
      id: found.id,
      x: Math.max(12, Math.min(rect.left, window.innerWidth - 310)),
      y: Math.max(60, Math.min(rect.bottom + 8, window.innerHeight - 250)),
      draftNote: found.note
    })
  }

  const handleJumpToHighlight = (hlId: string) => {
    const container = scrollContainerRef.current
    if (!container) return
    const mark = container.querySelector<HTMLElement>(`mark[data-hl-id="${CSS.escape(hlId)}"]`)
    if (!mark) {
      showToast('原文中未定位到该高亮（可能原文档已修改）')
      return
    }
    mark.scrollIntoView({ behavior: 'smooth', block: 'center' })
    mark.classList.add('mentor-hl-flash')
    setTimeout(() => mark.classList.remove('mentor-hl-flash'), 1200)
  }

  const handleExportNotes = () => {
    if (highlights.length === 0) {
      showToast('当前文档还没有荧光笔或批注')
      return
    }
    const lines = [
      `# ${file?.name || '文档'} · 划重点与批注摘录`,
      '',
      ...highlights.map((h, i) => {
        const block = [`${i + 1}. > ${h.quote.replace(/\n/g, '\n   > ')}`]
        if (h.note.trim()) block.push(`   - **批注**：${h.note.trim()}`)
        return block.join('\n')
      })
    ]
    void navigator.clipboard?.writeText(lines.join('\n\n')).then(() => {
      showToast(`已复制全部 ${highlights.length} 条高亮与批注到剪贴板`)
    })
  }

  // Scroll Spy：滚动 .md 正文时，左侧大纲实时追踪高亮当前所在章节，并自动滚入目录视野
  useEffect(() => {
    const scroller = scrollContainerRef.current
    if (!scroller || !file || headings.length === 0) {
      setActiveHeadingId('')
      return
    }

    let rafId = 0
    const syncActiveHeading = () => {
      rafId = 0
      if (Date.now() < programmaticScrollUntilRef.current) return
      const scrollerRect = scroller.getBoundingClientRect()
      const atBottom = scroller.scrollHeight - scroller.scrollTop - scroller.clientHeight <= 24
      if (atBottom) {
        setActiveHeadingId(headings[headings.length - 1].id)
        return
      }
      let currentId = headings[0].id
      for (const h of headings) {
        const el = scroller.querySelector<HTMLElement>(`#${CSS.escape(h.id)}`)
        if (!el) continue
        const topOffset = el.getBoundingClientRect().top - scrollerRect.top
        if (topOffset <= 88) {
          currentId = h.id
        } else {
          break
        }
      }
      setActiveHeadingId(currentId)
    }

    const onScroll = () => {
      if (!rafId) rafId = requestAnimationFrame(syncActiveHeading)
    }

    const initTimer = window.setTimeout(syncActiveHeading, 80)
    scroller.addEventListener('scroll', onScroll, { passive: true })
    return () => {
      window.clearTimeout(initTimer)
      if (rafId) cancelAnimationFrame(rafId)
      scroller.removeEventListener('scroll', onScroll)
    }
  }, [file?.path, file?.mtimeMs, headings, expanded, minimized])

  // 当高亮章节变化时，自动让左侧大纲列表里的该项保持在可见区域内
  useEffect(() => {
    if (!activeHeadingId || navTab !== 'toc') return
    const btn = tocItemRefs.current[activeHeadingId]
    if (btn) {
      btn.scrollIntoView({ block: 'nearest', behavior: 'smooth' })
    }
  }, [activeHeadingId, navTab])

  const handleJumpHeading = (id: string) => {
    programmaticScrollUntilRef.current = Date.now() + 550
    setActiveHeadingId(id)
    const container = scrollContainerRef.current
    if (!container) return
    const el = container.querySelector<HTMLElement>(`#${CSS.escape(id)}`)
    if (el) {
      el.scrollIntoView({ behavior: 'smooth', block: 'start' })
    }
  }

  const handleWheelZoom = (e: React.WheelEvent<HTMLDivElement>) => {
    if (!e.ctrlKey) return
    e.preventDefault()
    setFontScale((prev) => {
      const next = prev + (e.deltaY < 0 ? 10 : -10)
      return Math.max(70, Math.min(180, next))
    })
  }

  const handleStartResize = (e: React.PointerEvent<HTMLDivElement>) => {
    if (expanded || minimized || e.button !== 0) return
    e.preventDefault()
    const startX = e.clientX
    const startWidth = width
    const onMove = (ev: PointerEvent) => {
      setWidth(startWidth + (ev.clientX - startX))
    }
    const onUp = () => {
      window.removeEventListener('pointermove', onMove)
      window.removeEventListener('pointerup', onUp)
    }
    window.addEventListener('pointermove', onMove)
    window.addEventListener('pointerup', onUp)
  }

  const handleDragOver = (e: React.DragEvent) => {
    e.preventDefault()
    e.stopPropagation()
    setDragOver(true)
  }

  const handleDragLeave = (e: React.DragEvent) => {
    e.preventDefault()
    e.stopPropagation()
    setDragOver(false)
  }

  const handleDrop = (e: React.DragEvent) => {
    e.preventDefault()
    e.stopPropagation()
    setDragOver(false)
    const dropped = Array.from(e.dataTransfer.files || []).find((f) =>
      /\.(md|markdown|mdx|txt)$/i.test(f.name)
    )
    if (dropped) {
      void openDropped(dropped)
    } else {
      showToast('请拖入 .md / .markdown / .txt 文档')
    }
  }

  const showSideNav = expanded ? navOpen : navOpen && width >= 560
  const activeEditingHighlight = editingHl
    ? highlights.find((h) => h.id === editingHl.id) || null
    : null

  return (
    <>
      {/* 最小化后的极窄侧边展开条（保留阅读进度，随时秒恢复） */}
      {minimized && (
        <aside
          className="w-9 h-full border-r flex flex-col items-center py-2.5 gap-2 shrink-0 select-none z-20"
          style={{
            backgroundColor: 'var(--bg-panel)',
            borderColor: 'var(--border-subtle)',
            color: 'var(--text-primary)'
          }}
          title="Markdown 阅读器已最小化，点击还原"
        >
          <button
            type="button"
            onClick={() => setMinimized(false)}
            className="p-1.5 rounded-lg bg-sky-500/15 text-sky-600 dark:text-sky-300 hover:bg-sky-500/25 transition"
            title="还原文档阅读栏"
          >
            <PanelLeftOpen className="w-4 h-4" />
          </button>

          <button
            type="button"
            onClick={() => setExpanded(true)}
            className="p-1.5 rounded-lg hover:bg-slate-500/12 opacity-75 hover:opacity-100 transition"
            title="直接进入宽屏沉浸阅读"
          >
            <Maximize2 className="w-3.5 h-3.5" />
          </button>

          <button
            type="button"
            onClick={() => setMinimized(false)}
            className="flex-1 min-h-0 flex items-center justify-center px-1 opacity-75 hover:opacity-100 transition overflow-hidden"
            title={file?.name || 'Markdown 文档'}
          >
            <span
              className="text-[11px] font-medium tracking-wider truncate max-h-[260px]"
              style={{ writingMode: 'vertical-rl' }}
            >
              {file ? file.name.replace(/\.md$/i, '') : 'Markdown 阅读器'}
            </span>
          </button>

          {highlights.length > 0 && (
            <span
              className="w-5 h-5 rounded-full bg-amber-500/20 text-amber-600 dark:text-amber-300 text-[10px] font-semibold flex items-center justify-center"
              title={`已有 ${highlights.length} 条高亮/批注`}
            >
              {highlights.length}
            </span>
          )}

          <button
            type="button"
            onClick={() => {
              setMinimized(false)
              setExpanded(false)
              setOpen(false)
            }}
            className="p-1.5 rounded-lg hover:bg-rose-500/15 hover:text-rose-500 opacity-60 hover:opacity-100 transition"
            title="关闭阅读器"
          >
            <X className="w-3.5 h-3.5" />
          </button>
        </aside>
      )}

      {/* 主阅读面板（最小化时用 hidden 保持 DOM 与滚动位置不丢失） */}
      <aside
        onDragOver={handleDragOver}
        onDragLeave={handleDragLeave}
        onDrop={handleDrop}
        className={
          minimized
            ? 'hidden'
            : expanded
              ? 'absolute inset-0 z-30 flex flex-col overflow-hidden'
              : 'relative h-full border-r flex flex-col shrink-0 overflow-hidden z-20'
        }
        style={{
          width: expanded ? '100%' : `${width}px`,
          backgroundColor: 'var(--bg-panel)',
          borderColor: 'var(--border-subtle)',
          color: 'var(--text-primary)'
        }}
      >
        {/* 顶栏第 1 行：大纲切换 + 文件名 + 窗口控制（最小化 / 宽屏 / 关闭，绝不被挤出屏幕） */}
        <div
          className="h-9 px-2.5 border-b flex items-center justify-between gap-2 shrink-0 select-none"
          style={{ borderColor: 'var(--border-subtle)', backgroundColor: 'var(--bg-surface)' }}
        >
          <div className="flex items-center gap-1 min-w-0 flex-1">
            <button
              type="button"
              onClick={() => setNavOpen((v) => !v)}
              className={`p-1.5 rounded-lg transition shrink-0 ${
                navOpen
                  ? 'bg-sky-500/15 text-sky-600 dark:text-sky-300'
                  : 'hover:bg-slate-500/10 opacity-70 hover:opacity-100'
              }`}
              title={
                expanded
                  ? navOpen
                    ? '收起大纲/文档/笔记侧栏'
                    : '展开大纲/文档/笔记侧栏'
                  : '切换左侧大纲栏（并排宽度 ≥ 560px 或宽屏模式展开）'
              }
            >
              <ListTree className="w-3.5 h-3.5" />
            </button>

            <BookOpen className="w-3.5 h-3.5 text-sky-500 shrink-0" />
            <span
              className="text-xs font-semibold truncate"
              title={file?.path || file?.name || 'Markdown 文档阅读器'}
            >
              {file ? file.name : 'Markdown 阅读器'}
            </span>

            {file?.path && (
              <button
                type="button"
                onClick={() => void window.cwk.showFileInFolder(file.path)}
                className="p-1 rounded-md hover:bg-slate-500/10 opacity-55 hover:opacity-100 transition shrink-0"
                title={`在资源管理器中定位：${file.path}`}
              >
                <ExternalLink className="w-3 h-3" />
              </button>
            )}
          </div>

          {/* 窗口三态控制：最小化 -> 分屏/宽屏 -> 关闭 */}
          <div className="flex items-center gap-0.5 shrink-0">
            <button
              type="button"
              onClick={() => setMinimized(true)}
              className="p-1.5 rounded-lg hover:bg-slate-500/12 opacity-75 hover:opacity-100 transition"
              title="最小化为左侧细条（保留当前阅读位置，随时一键展开）"
            >
              <PanelLeftClose className="w-3.5 h-3.5" />
            </button>

            <button
              type="button"
              onClick={() => setExpanded(!expanded)}
              className={`p-1.5 rounded-lg transition ${
                expanded
                  ? 'bg-sky-500/15 text-sky-600 dark:text-sky-300'
                  : 'hover:bg-slate-500/12 opacity-75 hover:opacity-100'
              }`}
              title={expanded ? '恢复并排对照（边看提纲边画画）' : '宽屏沉浸阅读（Obsidian 模式）'}
            >
              {expanded ? <Minimize2 className="w-3.5 h-3.5" /> : <Maximize2 className="w-3.5 h-3.5" />}
            </button>

            <button
              type="button"
              onClick={() => {
                setExpanded(false)
                setMinimized(false)
                setOpen(false)
              }}
              className="p-1.5 rounded-lg hover:bg-rose-500/15 hover:text-rose-500 opacity-70 hover:opacity-100 transition"
              title="关闭阅读器"
            >
              <X className="w-3.5 h-3.5" />
            </button>
          </div>
        </div>

        {/* 顶栏第 2 行：文档动作 + 字号缩放 + 荧光笔/手写笔记工具 + 浮窗问导师 */}
        <div
          className="px-2.5 py-1.5 border-b flex flex-wrap items-center justify-between gap-1.5 shrink-0 select-none text-[11px]"
          style={{ borderColor: 'var(--border-subtle)', backgroundColor: 'var(--bg-canvas)' }}
        >
          {/* 左组：文件操作 + 缩放 */}
          <div className="flex items-center gap-1 flex-wrap">
            <button
              type="button"
              onClick={() => void openFileDialog()}
              className="inline-flex items-center gap-1 px-2 py-1 rounded-lg hover:bg-slate-500/12 opacity-80 hover:opacity-100 transition"
              title="打开本地 .md 文件 (Ctrl+O)"
            >
              <FileText className="w-3.5 h-3.5" />
              <span>打开</span>
            </button>

            <button
              type="button"
              onClick={() => void openFolderDialog()}
              className="inline-flex items-center gap-1 px-2 py-1 rounded-lg hover:bg-slate-500/12 opacity-80 hover:opacity-100 transition"
              title="打开笔记文件夹（类似 Obsidian Vault）"
            >
              <FolderOpen className="w-3.5 h-3.5" />
              <span>文件夹</span>
            </button>

            {file && (
              <>
                <button
                  type="button"
                  onClick={() => void refreshFile()}
                  className="p-1.5 rounded-lg hover:bg-slate-500/12 opacity-70 hover:opacity-100 transition"
                  title="刷新磁盘最新内容"
                >
                  <RefreshCw className="w-3.5 h-3.5" />
                </button>

                {/* 字号缩放（支持 Ctrl+滚轮，点百分比一键重置 100%） */}
                <div className="flex items-center gap-0.5 px-1 py-0.5 rounded-lg bg-slate-500/10">
                  <button
                    type="button"
                    onClick={() => setFontScale((v) => Math.max(70, v - 10))}
                    className="p-0.5 rounded hover:bg-slate-500/15 opacity-75 hover:opacity-100"
                    title="缩小文档字号（也支持 Ctrl+滚轮）"
                  >
                    <Minus className="w-3 h-3" />
                  </button>
                  <button
                    type="button"
                    onClick={() => setFontScale(100)}
                    className="text-[10px] w-9 text-center opacity-80 hover:opacity-100 font-mono"
                    title={`当前 ${effectiveFontPx}px，点击重置为 100%`}
                  >
                    {fontScale}%
                  </button>
                  <button
                    type="button"
                    onClick={() => setFontScale((v) => Math.min(180, v + 10))}
                    className="p-0.5 rounded hover:bg-slate-500/15 opacity-75 hover:opacity-100"
                    title="放大文档字号（也支持 Ctrl+滚轮）"
                  >
                    <Plus className="w-3 h-3" />
                  </button>
                </div>
              </>
            )}
          </div>

          {/* 右组：加粗自动米色荧光开关 + 手写荧光笔/笔记工具 + 放草稿 + 浮窗问导师 */}
          {file && (
            <div className="flex items-center gap-1 flex-wrap">
              <button
                type="button"
                onClick={() => {
                  const next = !boldBeigeHighlight
                  setBoldBeigeHighlight(next)
                  showToast(
                    next
                      ? '已开启「加粗重点米色荧光笔」（忽略标题，支持再叠涂其他荧光色）'
                      : '已关闭加粗重点米色荧光笔'
                  )
                }}
                className={`inline-flex items-center gap-1 px-2 py-1 rounded-lg border transition ${
                  boldBeigeHighlight
                    ? 'border-amber-400/60 bg-amber-200/30 dark:bg-amber-300/18 text-amber-800 dark:text-amber-200 font-medium'
                    : 'border-transparent hover:bg-slate-500/12 opacity-75 hover:opacity-100'
                }`}
                title="开启后正文中的加粗重点自动用米色荧光笔涂绘（自动忽略标题/表头，支持叠加涂绘）"
              >
                <span
                  className="w-2.5 h-2.5 rounded-full shrink-0 border border-amber-500/40"
                  style={{ backgroundColor: '#eed9ae' }}
                />
                <span>加粗荧光</span>
              </button>

              <div className="flex items-center gap-0.5 px-1 py-0.5 rounded-lg bg-slate-500/10">
                <button
                  type="button"
                  onClick={() => setInkMode('browse')}
                  className={`p-1 rounded-md transition ${
                    inkMode === 'browse'
                      ? 'bg-sky-500/20 text-sky-600 dark:text-sky-300'
                      : 'opacity-65 hover:opacity-100'
                  }`}
                  title="浏览/划选模式（划选文字可一键荧光笔高亮、写批注或问导师）"
                >
                  <MousePointer2 className="w-3.5 h-3.5" />
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setInkMode('highlighter')
                    setInkWidth(18)
                    if (!HIGHLIGHT_COLORS.some((c) => c.inkHex === inkColor)) {
                      setInkColor('#ec4899')
                    }
                  }}
                  className={`p-1 rounded-md transition ${
                    inkMode === 'highlighter'
                      ? 'bg-pink-500/20 text-pink-600 dark:text-pink-300'
                      : 'opacity-65 hover:opacity-100'
                  }`}
                  title="手写荧光笔（数位板/鼠标直接在文档上涂重点）"
                >
                  <Highlighter className="w-3.5 h-3.5" />
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setInkMode('pen')
                    setInkWidth(2.6)
                    if (!PEN_COLORS.some((c) => c.hex === inkColor)) {
                      setInkColor('#f43f5e')
                    }
                  }}
                  className={`p-1 rounded-md transition ${
                    inkMode === 'pen'
                      ? 'bg-rose-500/20 text-rose-600 dark:text-rose-300'
                      : 'opacity-65 hover:opacity-100'
                  }`}
                  title="手写批注钢笔（在文档空白处手写注记）"
                >
                  <PenTool className="w-3.5 h-3.5" />
                </button>
                <button
                  type="button"
                  onClick={() => setInkMode('eraser')}
                  className={`p-1 rounded-md transition ${
                    inkMode === 'eraser'
                      ? 'bg-amber-500/20 text-amber-600 dark:text-amber-300'
                      : 'opacity-65 hover:opacity-100'
                  }`}
                  title="橡皮擦（也支持直接按数位板侧键/橡皮键擦除）"
                >
                  <Eraser className="w-3.5 h-3.5" />
                </button>
                <button
                  type="button"
                  onClick={() => setInkMode('region_select')}
                  className={`p-1 rounded-md transition ${
                    inkMode === 'region_select'
                      ? 'bg-violet-500/20 text-violet-600 dark:text-violet-300'
                      : 'opacity-65 hover:opacity-100'
                  }`}
                  title="框选原文 + 手写推导截图发给浮窗导师（看图查错/讲解）"
                >
                  <Scan className="w-3.5 h-3.5" />
                </button>
              </div>

              {/* 手写颜色快速选择 */}
              {(inkMode === 'highlighter' || inkMode === 'pen') && (
                <div className="flex items-center gap-1 px-1.5 py-1 rounded-lg bg-slate-500/10">
                  {(inkMode === 'highlighter'
                    ? HIGHLIGHT_COLORS.map((c) => ({ label: c.label, hex: c.inkHex }))
                    : PEN_COLORS
                  ).map((c) => (
                    <button
                      key={c.hex}
                      type="button"
                      onClick={() => setInkColor(c.hex)}
                      className={`w-3.5 h-3.5 rounded-full transition ${
                        inkColor === c.hex ? 'ring-2 ring-offset-1 ring-sky-400 scale-110' : 'opacity-75 hover:opacity-100'
                      }`}
                      style={{ backgroundColor: c.hex }}
                      title={c.label}
                    />
                  ))}
                </div>
              )}

              {inkStrokes.length > 0 && (
                <div className="flex items-center gap-0.5">
                  <button
                    type="button"
                    onClick={() => updateInkStrokes(inkStrokes.slice(0, -1))}
                    className="p-1 rounded-lg hover:bg-slate-500/12 opacity-70 hover:opacity-100"
                    title="撤销上一笔手写"
                  >
                    <Undo2 className="w-3.5 h-3.5" />
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      updateInkStrokes([])
                      showToast('已清空当前文档手写荧光笔/笔迹')
                    }}
                    className="p-1 rounded-lg hover:bg-rose-500/15 hover:text-rose-500 opacity-65 hover:opacity-100"
                    title="清空当前文档全部手写笔迹"
                  >
                    <Trash2 className="w-3.5 h-3.5" />
                  </button>
                </div>
              )}

              <button
                type="button"
                onClick={() => {
                  if (!file) return
                  pinCardToCanvas(
                    file.name.replace(/\.(md|markdown|mdx)$/i, ''),
                    file.content,
                    {
                      kind: 'markdown_doc',
                      sourceFilePath: file.path || undefined,
                      width: 540,
                      height: 480,
                      fontScale
                    }
                  )
                  if (expanded) setExpanded(false)
                }}
                className="inline-flex items-center gap-1 px-2 py-1 rounded-lg bg-emerald-500/15 text-emerald-600 dark:text-emerald-300 hover:bg-emerald-500/25 font-medium transition"
                title="把整篇 .md 作为可交互小窗口放到当前草稿画布（可拖动、缩放、滚动阅读、锁定）"
              >
                <Pin className="w-3.5 h-3.5" />
                <span>放草稿</span>
              </button>

              <button
                type="button"
                onClick={() => openFloatingAiWithSelection()}
                className={`inline-flex items-center gap-1 px-2.5 py-1 rounded-lg font-medium transition ${
                  aiModalOpen
                    ? 'bg-sky-500 text-white shadow-xs'
                    : 'bg-sky-500/15 text-sky-600 dark:text-sky-300 hover:bg-sky-500/25'
                }`}
                title="打开悬浮窗直接向 AI 导师提问（不退出阅读模式，支持划选直问）"
              >
                <Sparkles className="w-3.5 h-3.5" />
                <span>问导师</span>
              </button>
            </div>
          )}
        </div>

        {/* 主体：左侧导航（大纲 / 文档 / 笔记标注） + 右侧文档正文与手写叠层 */}
        <div className="flex-1 flex min-h-0 relative">
          {showSideNav && (
            <div
              className="w-60 shrink-0 border-r flex flex-col min-h-0 select-none"
              style={{ borderColor: 'var(--border-subtle)', backgroundColor: 'var(--bg-canvas)' }}
            >
              <div
                className="flex items-center p-1.5 gap-1 border-b shrink-0"
                style={{ borderColor: 'var(--border-subtle)' }}
              >
                <button
                  type="button"
                  onClick={() => setNavTab('toc')}
                  className={`flex-1 flex items-center justify-center gap-1 py-1 rounded-lg text-[11px] font-medium transition ${
                    navTab === 'toc'
                      ? 'bg-sky-500/15 text-sky-600 dark:text-sky-300'
                      : 'opacity-65 hover:opacity-100 hover:bg-slate-500/10'
                  }`}
                >
                  <ListTree className="w-3 h-3" />
                  <span>大纲</span>
                </button>
                <button
                  type="button"
                  onClick={() => setNavTab('files')}
                  className={`flex-1 flex items-center justify-center gap-1 py-1 rounded-lg text-[11px] font-medium transition ${
                    navTab === 'files'
                      ? 'bg-sky-500/15 text-sky-600 dark:text-sky-300'
                      : 'opacity-65 hover:opacity-100 hover:bg-slate-500/10'
                  }`}
                >
                  <FolderTree className="w-3 h-3" />
                  <span>文档</span>
                </button>
                <button
                  type="button"
                  onClick={() => setNavTab('notes')}
                  className={`flex-1 flex items-center justify-center gap-1 py-1 rounded-lg text-[11px] font-medium transition ${
                    navTab === 'notes'
                      ? 'bg-amber-500/18 text-amber-600 dark:text-amber-300'
                      : 'opacity-65 hover:opacity-100 hover:bg-slate-500/10'
                  }`}
                >
                  <StickyNote className="w-3 h-3" />
                  <span>笔记{highlights.length > 0 ? `(${highlights.length})` : ''}</span>
                </button>
              </div>

              {navTab === 'toc' ? (
                <div className="flex-1 overflow-y-auto p-2 space-y-0.5">
                  {headings.length === 0 ? (
                    <div className="text-[11px] opacity-50 px-2 py-6 text-center leading-relaxed">
                      {file ? '当前文档没有 # 标题目录' : '打开 .md 文档后将自动生成目录大纲'}
                    </div>
                  ) : (
                    headings.map((h) => {
                      const indent =
                        h.level === 1
                          ? 'pl-2 font-semibold'
                          : h.level === 2
                            ? 'pl-3.5'
                            : h.level === 3
                              ? 'pl-6 opacity-85'
                              : 'pl-8 opacity-75'
                      const isAct = activeHeadingId === h.id
                      return (
                        <button
                          key={h.id}
                          ref={(node) => {
                            tocItemRefs.current[h.id] = node
                          }}
                          type="button"
                          onClick={() => handleJumpHeading(h.id)}
                          className={`relative w-full text-left text-[11px] py-1 pr-2 rounded-md truncate transition ${indent} ${
                            isAct
                              ? 'bg-sky-500/18 text-sky-600 dark:text-sky-300 font-semibold'
                              : 'hover:bg-slate-500/10 opacity-75 hover:opacity-100'
                          }`}
                          title={h.text}
                        >
                          {isAct && (
                            <span className="absolute left-0.5 top-1 bottom-1 w-0.5 rounded-full bg-sky-500" />
                          )}
                          {h.text}
                        </button>
                      )
                    })
                  )}
                </div>
              ) : navTab === 'notes' ? (
                <div className="flex-1 flex flex-col min-h-0">
                  <div className="px-2.5 py-1.5 flex items-center justify-between border-b" style={{ borderColor: 'var(--border-subtle)' }}>
                    <span className="text-[10px] opacity-65">划选文字可高亮并写批注</span>
                    {highlights.length > 0 && (
                      <button
                        type="button"
                        onClick={handleExportNotes}
                        className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded hover:bg-slate-500/15 text-[10px] text-sky-600 dark:text-sky-400"
                        title="复制全部划重点与批注"
                      >
                        <Download className="w-3 h-3" />
                        <span>复制全部</span>
                      </button>
                    )}
                  </div>
                  <div className="flex-1 overflow-y-auto p-2 space-y-2">
                    {highlights.length === 0 ? (
                      <div className="text-[11px] opacity-50 px-2 py-8 text-center leading-relaxed">
                        还没有高亮或批注哦～
                        <br />
                        在右侧直接划选文字即可用荧光笔标记或写笔记！
                      </div>
                    ) : (
                      highlights.map((hl) => {
                        const swatch =
                          HIGHLIGHT_COLORS.find((c) => c.key === hl.color)?.swatch || '#facc15'
                        return (
                          <div
                            key={hl.id}
                            onClick={() => handleJumpToHighlight(hl.id)}
                            className="group p-2 rounded-xl border cursor-pointer hover:border-sky-500/40 transition"
                            style={{
                              backgroundColor: 'var(--bg-elevated)',
                              borderColor: 'var(--border-subtle)',
                              borderLeftWidth: '3px',
                              borderLeftColor: swatch
                            }}
                          >
                            <div className="text-[11px] line-clamp-3 leading-relaxed opacity-90">
                              “{hl.quote}”
                            </div>
                            {hl.note.trim() && (
                              <div className="mt-1.5 pt-1.5 border-t text-[11px] text-amber-700 dark:text-amber-300 whitespace-pre-wrap" style={{ borderColor: 'var(--border-subtle)' }}>
                                ✎ {hl.note}
                              </div>
                            )}
                            <div className="mt-1.5 flex items-center justify-end gap-1 opacity-0 group-hover:opacity-100 transition">
                              <button
                                type="button"
                                onClick={(e) => {
                                  e.stopPropagation()
                                  openFloatingAiWithSelection(hl.quote)
                                }}
                                className="px-1.5 py-0.5 rounded bg-sky-500/12 text-sky-600 dark:text-sky-300 text-[10px]"
                              >
                                问导师
                              </button>
                              <button
                                type="button"
                                onClick={(e) => {
                                  e.stopPropagation()
                                  updateHighlights((prev) => prev.filter((x) => x.id !== hl.id))
                                }}
                                className="p-0.5 rounded hover:bg-rose-500/15 hover:text-rose-500"
                                title="删除此标注"
                              >
                                <Trash2 className="w-3 h-3" />
                              </button>
                            </div>
                          </div>
                        )
                      })
                    )}
                  </div>
                </div>
              ) : (
                <div className="flex-1 flex flex-col min-h-0">
                  <div className="p-2 pb-1">
                    <div
                      className="flex items-center gap-1.5 px-2 py-1 rounded-lg border text-[11px]"
                      style={{
                        borderColor: 'var(--border-subtle)',
                        backgroundColor: 'var(--bg-elevated)'
                      }}
                    >
                      <Search className="w-3 h-3 opacity-50 shrink-0" />
                      <input
                        value={fileFilter}
                        onChange={(e) => setFileFilter(e.target.value)}
                        placeholder="筛选当前目录 .md..."
                        className="w-full bg-transparent outline-none text-[11px]"
                      />
                    </div>
                  </div>

                  <div className="flex-1 overflow-y-auto p-2 pt-1 space-y-3">
                    {folder && (
                      <div>
                        <div className="flex items-center justify-between px-1.5 mb-1">
                          <span
                            className="text-[10px] font-semibold uppercase tracking-wider opacity-60 truncate"
                            title={folder.dir}
                          >
                            📁 {folder.name} ({filteredFolderFiles.length})
                          </span>
                        </div>
                        <div className="space-y-0.5">
                          {filteredFolderFiles.map((entry) => {
                            const isCurrent =
                              file?.path && file.path.toLowerCase() === entry.path.toLowerCase()
                            return (
                              <button
                                key={entry.path}
                                type="button"
                                onClick={() => void openByPath(entry.path)}
                                className={`w-full text-left px-2 py-1.5 rounded-lg text-[11px] transition flex items-center gap-1.5 ${
                                  isCurrent
                                    ? 'bg-sky-500/15 text-sky-600 dark:text-sky-300 font-medium'
                                    : 'hover:bg-slate-500/10 opacity-80 hover:opacity-100'
                                }`}
                                title={entry.relativePath}
                              >
                                <FileText className="w-3 h-3 shrink-0 opacity-65" />
                                <span className="truncate">{entry.name.replace(/\.md$/i, '')}</span>
                              </button>
                            )
                          })}
                          {filteredFolderFiles.length === 0 && (
                            <div className="text-[11px] opacity-50 px-2 py-2">无匹配文档</div>
                          )}
                        </div>
                      </div>
                    )}

                    {recent.length > 0 && (
                      <div>
                        <div className="flex items-center gap-1 px-1.5 mb-1 text-[10px] font-semibold uppercase tracking-wider opacity-60">
                          <Clock className="w-3 h-3" />
                          <span>最近打开</span>
                        </div>
                        <div className="space-y-0.5">
                          {recent.map((item) => {
                            const isCurrent =
                              file?.path && file.path.toLowerCase() === item.path.toLowerCase()
                            return (
                              <div
                                key={item.path}
                                className={`group flex items-center gap-1 rounded-lg px-2 py-1 text-[11px] transition ${
                                  isCurrent
                                    ? 'bg-sky-500/15 text-sky-600 dark:text-sky-300 font-medium'
                                    : 'hover:bg-slate-500/10 opacity-75 hover:opacity-100'
                                }`}
                              >
                                <button
                                  type="button"
                                  onClick={() => void openByPath(item.path)}
                                  className="flex-1 text-left truncate"
                                  title={item.path}
                                >
                                  {item.name.replace(/\.md$/i, '')}
                                </button>
                                <button
                                  type="button"
                                  onClick={() => removeRecent(item.path)}
                                  className="opacity-0 group-hover:opacity-70 hover:!opacity-100 hover:text-rose-500 p-0.5"
                                  title="从最近列表移除"
                                >
                                  <X className="w-2.5 h-2.5" />
                                </button>
                              </div>
                            )
                          })}
                        </div>
                      </div>
                    )}
                  </div>
                </div>
              )}
            </div>
          )}

          {/* 正文阅读区（支持 Ctrl+滚轮缩放、文字荧光笔、数位板手写批注叠层） */}
          <div
            ref={scrollContainerRef}
            onWheel={handleWheelZoom}
            className="flex-1 overflow-y-auto px-5 py-5 sm:px-8 sm:py-6 min-w-0 relative"
            style={{ backgroundColor: 'var(--bg-panel)' }}
          >
            {file ? (
              <div
                className={`relative ${expanded ? 'max-w-4xl mx-auto pb-20' : 'max-w-3xl mx-auto pb-16'}`}
                style={
                  {
                    '--ui-font-size': `${effectiveFontPx}px`,
                    fontSize: `${effectiveFontPx}px`
                  } as React.CSSProperties
                }
              >
                {/* 窄栏时的小目录折页 */}
                {!showSideNav && headings.length > 0 && (
                  <details
                    className="mb-4 rounded-xl border px-3 py-2 text-xs"
                    style={{
                      borderColor: 'var(--border-subtle)',
                      backgroundColor: 'var(--bg-surface)'
                    }}
                  >
                    <summary className="cursor-pointer font-medium opacity-80 select-none">
                      📑 文档目录（共 {headings.length} 节，点击展开跳转）
                    </summary>
                    <div className="mt-2 space-y-0.5 max-h-56 overflow-y-auto">
                      {headings.map((h) => (
                        <button
                          key={h.id}
                          type="button"
                          onClick={() => handleJumpHeading(h.id)}
                          className="block w-full text-left py-1 rounded hover:bg-slate-500/10 truncate opacity-85 hover:opacity-100"
                          style={{ paddingLeft: `${(h.level - 1) * 12 + 6}px` }}
                        >
                          {h.text}
                        </button>
                      ))}
                    </div>
                  </details>
                )}

                {/* 手写/框选模式提示条 */}
                {inkMode !== 'browse' && (
                  <div className="mb-3 px-3 py-1.5 rounded-xl bg-pink-500/12 border border-pink-500/25 text-xs flex items-center justify-between gap-2 select-none">
                    <span>
                      {inkMode === 'highlighter'
                        ? '🖍️ 手写荧光笔模式：草稿同款笔尖，按住笔侧键/橡皮键可直接擦除'
                        : inkMode === 'pen'
                          ? '✍️ 手写钢笔模式：按住笔侧键可直接擦除，点「框选」可把原文+手写发给导师'
                          : inkMode === 'region_select'
                            ? '✂️ 框选问导师模式：拖出一个方框即可截取「原文 + 你的手写推导」发给浮窗导师'
                            : '🧽 橡皮擦模式：划过手写笔迹即可擦除'}
                    </span>
                    <button
                      type="button"
                      onClick={() => setInkMode('browse')}
                      className="px-2 py-0.5 rounded-md bg-sky-500/20 text-sky-600 dark:text-sky-300 font-medium hover:bg-sky-500/30 shrink-0"
                    >
                      切回浏览/选字
                    </button>
                  </div>
                )}

                {/* 正文容器 + 透明手写叠层 */}
                <div
                  ref={articleRef}
                  onMouseUp={handleArticleMouseUp}
                  onClick={handleArticleClick}
                  className="relative"
                >
                  <MarkdownMath
                    key={`${file.path || file.name}:${file.mtimeMs}`}
                    content={file.content}
                    enableHeadingIds
                    boldBeigeHighlight={boldBeigeHighlight}
                    className={`mentor-doc-reader ${inkMode === 'browse' ? 'select-text' : 'select-none'}`}
                  />
                  <ReaderInkOverlay
                    mode={inkMode}
                    color={inkColor}
                    width={inkWidth}
                    strokes={inkStrokes}
                    scrollContainerRef={scrollContainerRef}
                    onChangeStrokes={updateInkStrokes}
                    onRegionCaptured={(dataUrl, anchor) => {
                      setCapturedRegion({
                        dataUrl,
                        x: Math.max(12, Math.min(anchor.x - 190, window.innerWidth - 400)),
                        y: Math.max(60, Math.min(anchor.y + 10, window.innerHeight - 70))
                      })
                    }}
                  />
                </div>
              </div>
            ) : (
              <div className="h-full flex flex-col items-center justify-center text-center max-w-md mx-auto py-8">
                <div
                  className="w-14 h-14 rounded-2xl flex items-center justify-center mb-4 border shadow-xs"
                  style={{
                    backgroundColor: 'var(--bg-elevated)',
                    borderColor: 'var(--border-subtle)'
                  }}
                >
                  <BookOpen className="w-7 h-7 text-sky-500" />
                </div>
                <h3 className="text-sm font-semibold mb-1.5">Obsidian 风格 Markdown 阅读器</h3>
                <p className="text-xs opacity-65 leading-relaxed mb-5">
                  支持 GFM 表格、KaTeX 公式、Mermaid 流程图、Callout 提示框、
                  <strong>荧光笔划重点 / 批注笔记 / 数位板手写涂鸦</strong>与
                  <strong>悬浮窗实时问导师</strong>。
                </p>

                <div className="flex items-center gap-2.5 mb-6">
                  <button
                    type="button"
                    onClick={() => void openFileDialog()}
                    className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl text-xs font-medium bg-sky-500 text-white hover:bg-sky-600 shadow-xs transition"
                  >
                    <FileText className="w-3.5 h-3.5" />
                    <span>打开 .md 文件</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => void openFolderDialog()}
                    className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl text-xs font-medium border hover:bg-slate-500/10 transition"
                    style={{ borderColor: 'var(--border-subtle)' }}
                  >
                    <FolderOpen className="w-3.5 h-3.5" />
                    <span>打开笔记文件夹</span>
                  </button>
                </div>

                {recent.length > 0 && (
                  <div className="w-full text-left">
                    <div className="text-[11px] font-medium opacity-55 mb-2 flex items-center gap-1">
                      <Clock className="w-3 h-3" />
                      <span>最近阅读</span>
                    </div>
                    <div className="space-y-1">
                      {recent.slice(0, 6).map((item) => (
                        <button
                          key={item.path}
                          type="button"
                          onClick={() => void openByPath(item.path)}
                          className="w-full flex items-center justify-between gap-2 px-3 py-2 rounded-xl border text-left hover:bg-slate-500/8 transition"
                          style={{
                            borderColor: 'var(--border-subtle)',
                            backgroundColor: 'var(--bg-surface)'
                          }}
                        >
                          <div className="min-w-0">
                            <div className="text-xs font-medium truncate">{item.name}</div>
                            <div className="text-[10px] opacity-50 truncate">{item.dir}</div>
                          </div>
                          <FileText className="w-3.5 h-3.5 opacity-45 shrink-0" />
                        </button>
                      ))}
                    </div>
                  </div>
                )}
              </div>
            )}

            {/* 拖放高亮遮罩 */}
            {dragOver && (
              <div className="absolute inset-3 z-40 rounded-2xl border-2 border-dashed border-sky-500 bg-sky-500/10 backdrop-blur-[2px] flex flex-col items-center justify-center gap-2 pointer-events-none">
                <Upload className="w-8 h-8 text-sky-500" />
                <div className="text-sm font-semibold text-sky-600 dark:text-sky-300">
                  松开即可打开 Markdown 文档
                </div>
              </div>
            )}
          </div>
        </div>

        {/* 右侧拖拽调宽手柄 */}
        {!expanded && (
          <div
            onPointerDown={handleStartResize}
            className="absolute top-0 right-0 w-1.5 h-full cursor-col-resize hover:bg-sky-500/35 transition"
            title="左右拖拽调整阅读栏宽度"
          />
        )}
      </aside>

      {/* 划选文字后的悬浮快捷气泡：荧光笔 4 色 + 写批注 + 浮窗问导师 + 钉画布 + 复制 */}
      {selectionMenu && (
        <div
          data-reader-popover="true"
          className="fixed z-[68] flex items-center gap-1 px-2 py-1.5 rounded-xl border shadow-2xl backdrop-blur-xl text-xs select-none"
          style={{
            left: `${selectionMenu.x}px`,
            top: `${selectionMenu.y}px`,
            backgroundColor: 'var(--bg-elevated)',
            borderColor: 'var(--border-subtle)',
            color: 'var(--text-primary)'
          }}
        >
          <div className="flex items-center gap-1 pr-1.5 border-r" style={{ borderColor: 'var(--border-subtle)' }}>
            {HIGHLIGHT_COLORS.map((c) => (
              <button
                key={c.key}
                type="button"
                onClick={() =>
                  createHighlight(selectionMenu.quote, selectionMenu.prefix, selectionMenu.suffix, c.key)
                }
                className="w-4 h-4 rounded-full hover:scale-115 transition ring-1 ring-black/15"
                style={{ backgroundColor: c.swatch }}
                title={`用${c.label}笔高亮`}
              />
            ))}
          </div>

          <button
            type="button"
            onClick={() =>
              createHighlight(
                selectionMenu.quote,
                selectionMenu.prefix,
                selectionMenu.suffix,
                'yellow',
                true,
                { x: selectionMenu.x + 120, y: selectionMenu.y + 36 }
              )
            }
            className="inline-flex items-center gap-1 px-2 py-1 rounded-lg hover:bg-amber-500/15 text-amber-600 dark:text-amber-300 transition"
            title="高亮并写一条批注笔记"
          >
            <MessageSquarePlus className="w-3.5 h-3.5" />
            <span>批注</span>
          </button>

          <button
            type="button"
            onClick={() => openFloatingAiWithSelection(selectionMenu.quote)}
            className="inline-flex items-center gap-1 px-2 py-1 rounded-lg bg-sky-500/15 text-sky-600 dark:text-sky-300 hover:bg-sky-500/25 font-medium transition"
            title="在悬浮窗中一键问 AI 导师"
          >
            <Sparkles className="w-3.5 h-3.5" />
            <span>问导师</span>
          </button>

          <button
            type="button"
            onClick={() =>
              openFloatingAiWithSelection(selectionMenu.quote, { autoSend: false })
            }
            className="inline-flex items-center gap-1 px-2 py-1 rounded-lg hover:bg-violet-500/15 text-violet-600 dark:text-violet-300 transition"
            title="把这段文字挂进浮窗，由你输入自定义提示词后再发"
          >
            <span>自定问</span>
          </button>

          <button
            type="button"
            onClick={() => {
              pinCardToCanvas(
                file?.name?.replace(/\.[^.]+$/, '') || '文档摘录',
                selectionMenu.quote
              )
              setSelectionMenu(null)
              window.getSelection()?.removeAllRanges()
              showToast('已将选中片段钉成画布参考卡片')
            }}
            className="p-1 rounded-lg hover:bg-emerald-500/15 text-emerald-600 dark:text-emerald-400 transition"
            title="钉到画布作参考卡片"
          >
            <Pin className="w-3.5 h-3.5" />
          </button>

          <button
            type="button"
            onClick={() => {
              void navigator.clipboard?.writeText(selectionMenu.quote)
              setSelectionMenu(null)
              showToast('已复制选中内容')
            }}
            className="p-1 rounded-lg hover:bg-slate-500/12 opacity-75 hover:opacity-100 transition"
            title="复制选中文字"
          >
            <Copy className="w-3.5 h-3.5" />
          </button>
        </div>
      )}

      {/* 点击高亮后弹出的批注编辑 / 换色 / 删除浮卡 */}
      {editingHl && activeEditingHighlight && (
        <div
          data-reader-popover="true"
          className="fixed z-[68] w-72 rounded-2xl border shadow-2xl backdrop-blur-xl p-3 space-y-2.5 text-xs"
          style={{
            left: `${editingHl.x}px`,
            top: `${editingHl.y}px`,
            backgroundColor: 'var(--bg-elevated)',
            borderColor: 'var(--border-subtle)',
            color: 'var(--text-primary)'
          }}
        >
          <div className="flex items-center justify-between gap-2">
            <div className="flex items-center gap-1.5">
              {HIGHLIGHT_COLORS.map((c) => (
                <button
                  key={c.key}
                  type="button"
                  onClick={() =>
                    updateHighlights((prev) =>
                      prev.map((h) =>
                        h.id === activeEditingHighlight.id
                          ? { ...h, color: c.key, updatedAt: Date.now() }
                          : h
                      )
                    )
                  }
                  className={`w-4 h-4 rounded-full transition ${
                    activeEditingHighlight.color === c.key
                      ? 'ring-2 ring-offset-1 ring-sky-400 scale-110'
                      : 'opacity-70 hover:opacity-100'
                  }`}
                  style={{ backgroundColor: c.swatch }}
                  title={`切换为${c.label}`}
                />
              ))}
            </div>
            <div className="flex items-center gap-1">
              <button
                type="button"
                onClick={() => openFloatingAiWithSelection(activeEditingHighlight.quote)}
                className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded-md bg-sky-500/15 text-sky-600 dark:text-sky-300 text-[11px]"
              >
                <Sparkles className="w-3 h-3" />
                <span>问导师</span>
              </button>
              <button
                type="button"
                onClick={() => {
                  updateHighlights((prev) => prev.filter((h) => h.id !== activeEditingHighlight.id))
                  setEditingHl(null)
                  showToast('已移除荧光笔标记')
                }}
                className="p-1 rounded-md hover:bg-rose-500/15 hover:text-rose-500 opacity-70 hover:opacity-100"
                title="删除此高亮"
              >
                <Trash2 className="w-3.5 h-3.5" />
              </button>
              <button
                type="button"
                onClick={() => setEditingHl(null)}
                className="p-1 rounded-md hover:bg-slate-500/12 opacity-65 hover:opacity-100"
              >
                <X className="w-3.5 h-3.5" />
              </button>
            </div>
          </div>

          <textarea
            autoFocus
            rows={3}
            value={editingHl.draftNote}
            onChange={(e) => setEditingHl({ ...editingHl, draftNote: e.target.value })}
            placeholder="写下你的批注、记忆口诀或踩坑提醒…"
            className="w-full rounded-xl border px-2.5 py-1.5 text-xs bg-transparent outline-none focus:border-sky-500/60 resize-none"
            style={{ borderColor: 'var(--border-subtle)' }}
          />

          <div className="flex justify-end gap-1.5">
            <button
              type="button"
              onClick={() => setEditingHl(null)}
              className="px-2.5 py-1 rounded-lg hover:bg-slate-500/12 opacity-75"
            >
              取消
            </button>
            <button
              type="button"
              onClick={() => {
                const noteVal = editingHl.draftNote.trim()
                updateHighlights((prev) =>
                  prev.map((h) =>
                    h.id === activeEditingHighlight.id
                      ? { ...h, note: noteVal, updatedAt: Date.now() }
                      : h
                  )
                )
                setEditingHl(null)
                showToast(noteVal ? '批注已保存' : '已清除批注')
              }}
              className="px-3 py-1 rounded-lg bg-sky-500 text-white hover:bg-sky-600 font-medium"
            >
              保存批注
            </button>
          </div>
        </div>
      )}

      {/* 框选手写内容+原文截图后的快捷操作条 */}
      {capturedRegion && (
        <div
          data-reader-popover="true"
          className="fixed z-[68] flex items-center gap-1.5 px-2.5 py-1.5 rounded-2xl border shadow-2xl backdrop-blur-xl text-xs select-none"
          style={{
            left: `${capturedRegion.x}px`,
            top: `${capturedRegion.y}px`,
            backgroundColor: 'var(--bg-elevated)',
            borderColor: 'var(--border-subtle)',
            color: 'var(--text-primary)'
          }}
        >
          <button
            type="button"
            onClick={() =>
              openFloatingAiWithSelection(undefined, {
                images: [{ dataUrl: capturedRegion.dataUrl, label: '文档手写推导截图' }],
                customPrompt: '请结合这张截图里的原文和我手写的内容，帮我检查推导对不对，如果错了请直接指出错在哪一步并给出正确过程。',
                autoSend: true
              })
            }
            className="inline-flex items-center gap-1 px-2.5 py-1 rounded-xl bg-amber-500/15 text-amber-600 dark:text-amber-300 hover:bg-amber-500/25 font-medium transition"
          >
            <SearchCheck className="w-3.5 h-3.5" />
            <span>查我手写对不对</span>
          </button>

          <button
            type="button"
            onClick={() =>
              openFloatingAiWithSelection(undefined, {
                images: [{ dataUrl: capturedRegion.dataUrl, label: '文档局部截图' }],
                customPrompt: '请帮我通俗讲透截图里的这部分内容，并补充一个容易理解的小例子。',
                autoSend: true
              })
            }
            className="inline-flex items-center gap-1 px-2 py-1 rounded-xl bg-sky-500/15 text-sky-600 dark:text-sky-300 hover:bg-sky-500/25 font-medium transition"
          >
            <Sparkles className="w-3.5 h-3.5" />
            <span>讲解这块</span>
          </button>

          <button
            type="button"
            onClick={() =>
              openFloatingAiWithSelection(undefined, {
                images: [{ dataUrl: capturedRegion.dataUrl, label: '文档手写截图' }],
                autoSend: false
              })
            }
            className="inline-flex items-center gap-1 px-2 py-1 rounded-xl hover:bg-violet-500/15 text-violet-600 dark:text-violet-300 transition"
            title="把截图挂入浮窗输入框，输入你自己的自定义提问词再发"
          >
            <span>自定义提问</span>
          </button>

          <button
            type="button"
            onClick={() => {
              void addCanvasImage(
                capturedRegion.dataUrl,
                `${file?.name?.replace(/\.[^.]+$/, '') || '文档'} · 局部手写`
              )
              setCapturedRegion(null)
              if (expanded) setExpanded(false)
              showToast('已将该块原文与手写截图贴入当前草稿画布')
            }}
            className="p-1.5 rounded-xl hover:bg-emerald-500/15 text-emerald-600 dark:text-emerald-400 transition"
            title="把这张含手写的局部截图贴进当前草稿画布"
          >
            <Pin className="w-3.5 h-3.5" />
          </button>

          <button
            type="button"
            onClick={() => setCapturedRegion(null)}
            className="p-1 rounded-xl hover:bg-slate-500/15 opacity-60 hover:opacity-100"
            title="取消"
          >
            <X className="w-3.5 h-3.5" />
          </button>
        </div>
      )}

      {/* 独立可拖拽悬浮 AI 导师答疑窗 */}
      <ReaderAiFloatingModal
        open={aiModalOpen}
        docName={file?.name || 'Markdown 文档'}
        docContent={file?.content || ''}
        pendingAsk={pendingAiAsk}
        onClose={() => setAiModalOpen(false)}
        onPinToCanvas={(title, markdown) => {
          pinCardToCanvas(title, markdown)
          showToast('已将导师解答钉到画布')
        }}
        onSaveAsNote={(quote, noteText) => {
          const shortNote = noteText.length > 360 ? `${noteText.slice(0, 360)}...` : noteText
          const existing = highlights.find((h) => h.quote === quote)
          if (existing) {
            updateHighlights((prev) =>
              prev.map((h) =>
                h.id === existing.id
                  ? { ...h, note: h.note ? `${h.note}\n\n${shortNote}` : shortNote, updatedAt: Date.now() }
                  : h
              )
            )
          } else {
            const now = Date.now()
            updateHighlights((prev) => [
              {
                id: `hl_${now}_${Math.random().toString(36).slice(2, 6)}`,
                quote,
                prefix: '',
                suffix: '',
                color: 'cyan',
                note: shortNote,
                createdAt: now,
                updatedAt: now
              },
              ...prev
            ])
          }
          showToast('已将 AI 解答保存为该段落的文档批注')
        }}
      />
    </>
  )
}
