import type { ReaderHighlight } from '../../../shared/types'

export interface TextHighlightUnit {
  kind: 'text'
  node: Text
  text: string
  start: number
  end: number
}

export interface KatexHighlightUnit {
  kind: 'katex'
  el: HTMLElement
  text: string
  /** 原始 TeX 源码（不含外层 $） */
  tex: string
  /** KaTeX 可见 HTML 文本（用于兼容历史已保存的旧格式公式高亮） */
  htmlText: string
  start: number
  end: number
}

export type HighlightUnit = TextHighlightUnit | KatexHighlightUnit

export interface HighlightDocumentIndex {
  units: HighlightUnit[]
  fullText: string
}

const HL_COLOR_CLASSES = ['mentor-hl-yellow', 'mentor-hl-pink', 'mentor-hl-cyan', 'mentor-hl-green'] as const

/**
 * 从 KaTeX DOM 元素提取稳定、干净的 LaTeX 源码文本（优先读取 MathML <annotation>）
 */
export function getKatexTexSource(katexEl: Element): string {
  const ann = katexEl.querySelector('annotation[encoding="application/x-tex"]')
  const fromAnn = ann?.textContent?.replace(/\s+/g, ' ').trim()
  if (fromAnn) return fromAnn
  const htmlEl = katexEl.querySelector('.katex-html')
  const fromHtml = htmlEl?.textContent?.replace(/\s+/g, ' ').trim()
  if (fromHtml) return fromHtml
  return (katexEl.textContent || '').replace(/\s+/g, ' ').trim()
}

export function getKatexHtmlText(katexEl: Element): string {
  const htmlEl = katexEl.querySelector('.katex-html')
  return (htmlEl?.textContent || katexEl.textContent || '').replace(/\s+/g, ' ').trim()
}

/**
 * 清理容器内之前注入的高亮：
 * 1) 拆开 <mark class="mentor-hl"> 还原干净文本节点
 * 2) 还原挂在 .katex 元素上的高亮 class / data-hl-id（不移动 React 管理的 .katex 节点）
 */
export function unwrapAllHighlights(container: HTMLElement): void {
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

  const katexMarked = container.querySelectorAll<HTMLElement>('.katex.mentor-hl')
  katexMarked.forEach((el) => {
    el.classList.remove('mentor-hl', 'mentor-hl-has-note', 'mentor-hl-flash', ...HL_COLOR_CLASSES)
    delete el.dataset.hlId
    if (el.dataset.hlOrigTitle !== undefined) {
      if (el.dataset.hlOrigTitle) {
        el.title = el.dataset.hlOrigTitle
      } else {
        el.removeAttribute('title')
      }
      delete el.dataset.hlOrigTitle
    }
  })
}

/**
 * 将渲染后的 Markdown 正文 DOM 扫描为「普通文本节点 + KaTeX 原子公式块」的统一线性序列，
 * 保证划选采集（handleArticleMouseUp）与渲染回填（applyHighlightsToDom）使用完全一致的坐标口径。
 */
export function collectHighlightUnits(container: HTMLElement): HighlightDocumentIndex {
  const units: HighlightUnit[] = []
  let fullText = ''

  const walk = (node: Node): void => {
    if (node.nodeType === 1 /* ELEMENT_NODE */) {
      const el = node as HTMLElement
      if (el.matches?.('.mentor-mermaid-card, .mentor-code-header')) {
        return
      }
      if (el.classList?.contains('katex')) {
        const tex = getKatexTexSource(el)
        if (!tex) return
        const canonical = `$${tex}$`
        const start = fullText.length
        fullText += canonical
        units.push({
          kind: 'katex',
          el,
          text: canonical,
          tex,
          htmlText: getKatexHtmlText(el),
          start,
          end: fullText.length
        })
        return
      }
      for (let child = el.firstChild; child; child = child.nextSibling) {
        walk(child)
      }
      return
    }

    if (node.nodeType === 3 /* TEXT_NODE */) {
      const t = node as Text
      const val = t.nodeValue || ''
      if (!val.length) return
      const start = fullText.length
      fullText += val
      units.push({
        kind: 'text',
        node: t,
        text: val,
        start,
        end: fullText.length
      })
    }
  }

  walk(container)
  return { units, fullText }
}

/**
 * 判断 DOM 选区 Range 是否与某个元素存在严格非空重叠（排除仅贴在元素外边界的情况）
 */
function rangeStrictlyIntersectsElement(range: Range, el: Element): boolean {
  const doc = el.ownerDocument
  if (!doc) return false
  const elRange = doc.createRange()
  elRange.selectNode(el)
  // Range.END_TO_START = 3 (比较 range.start vs elRange.end)
  // Range.START_TO_END = 1 (比较 range.end vs elRange.start)
  const startsBeforeElEnd = range.compareBoundaryPoints(3, elRange) < 0
  const endsAfterElStart = range.compareBoundaryPoints(1, elRange) > 0
  return startsBeforeElEnd && endsAfterElStart
}

/**
 * 从浏览器当前选区 Range 中提取基于统一索引的干净 quote / prefix / suffix：
 * - 普通文字精确到字符偏移
 * - KaTeX 公式以原子块纳入并输出规范 `$tex$`，不再混入隐藏 MathML 乱码
 */
export function extractSelectionAnchor(
  container: HTMLElement,
  range: Range
): { quote: string; prefix: string; suffix: string } | null {
  const { units, fullText } = collectHighlightUnits(container)
  if (!units.length || !fullText) return null

  let selStart = Infinity
  let selEnd = -1

  for (const unit of units) {
    if (unit.kind === 'katex') {
      if (rangeStrictlyIntersectsElement(range, unit.el)) {
        if (unit.start < selStart) selStart = unit.start
        if (unit.end > selEnd) selEnd = unit.end
      }
    } else {
      if (!range.intersectsNode(unit.node)) continue
      const localStart = range.startContainer === unit.node ? range.startOffset : 0
      const localEnd = range.endContainer === unit.node ? range.endOffset : unit.node.length
      if (localEnd <= localStart) continue
      const absStart = unit.start + localStart
      const absEnd = unit.start + localEnd
      if (absStart < selStart) selStart = absStart
      if (absEnd > selEnd) selEnd = absEnd
    }
  }

  if (selStart >= selEnd || !Number.isFinite(selStart)) return null

  // 裁去首尾纯空白，保持偏移与文本精确对齐
  while (selStart < selEnd && /\s/.test(fullText[selStart])) selStart++
  while (selEnd > selStart && /\s/.test(fullText[selEnd - 1])) selEnd--
  if (selStart >= selEnd) return null

  const quote = fullText.slice(selStart, selEnd)
  const prefix = fullText.slice(Math.max(0, selStart - 20), selStart)
  const suffix = fullText.slice(selEnd, selEnd + 20)
  return { quote, prefix, suffix }
}

/**
 * 将公式/文本归一化为纯核心字符流，用于兜底兼容早期保存的旧格式 KaTeX 混合高亮记录
 * （如 MathML 数学斜体 Unicode 符号 + 重复 HTML 文本）
 */
export function normalizeMathTextForFallback(raw: string): string {
  return raw
    .normalize('NFKD')
    // 清除组合修饰符、上划线符号（‾ / ¯）、点乘号与零宽字符
    .replace(/[\u0300-\u036f\u200b-\u200d\ufeff\u203e\u00af\u00b7\u22c5]/g, '')
    // 清除常见 LaTeX 控制词与花括号/美元符/空白
    .replace(/\\(?:overline|bar|underline|cdot|times|quad|qquad|text|mathrm|mathbf|mathit|left|right|limits|displaystyle|scriptstyle|,|;|!)/g, '')
    .replace(/[${}\\_^\s]/g, '')
}

/**
 * 在文档统一索引中查找单条高亮的匹配范围（先精确匹配，未命中时再走公式模糊兜底）
 */
export function locateHighlightRange(
  index: HighlightDocumentIndex,
  hl: Pick<ReaderHighlight, 'quote' | 'prefix' | 'suffix'>
): { start: number; end: number } | null {
  const { fullText, units } = index
  const q = hl.quote
  if (!q || !fullText) return null

  // 1. 精确匹配（优先带前后文锚点）
  let idx = -1
  if (hl.prefix || hl.suffix) {
    const composite = `${hl.prefix}${q}${hl.suffix}`
    const cIdx = fullText.indexOf(composite)
    if (cIdx !== -1) idx = cIdx + hl.prefix.length
  }
  if (idx === -1 && hl.prefix) {
    const pIdx = fullText.indexOf(`${hl.prefix}${q}`)
    if (pIdx !== -1) idx = pIdx + hl.prefix.length
  }
  if (idx === -1) {
    idx = fullText.indexOf(q)
  }
  if (idx !== -1) {
    return { start: idx, end: idx + q.length }
  }

  // 2. 兼容兜底：构造「规范化核心字符流 -> 原始 fullText 下标」映射表
  //    用于匹配历史已保存的旧格式 KaTeX 选区（MathML + HTML 双份拼接或带换行的旧 quote）
  const normChars: string[] = []
  const origStartMap: number[] = []
  const origEndMap: number[] = []

  for (const unit of units) {
    if (unit.kind === 'katex') {
      const folded = normalizeMathTextForFallback(unit.tex) || normalizeMathTextForFallback(unit.htmlText)
      for (let i = 0; i < folded.length; i++) {
        normChars.push(folded[i])
        origStartMap.push(unit.start)
        origEndMap.push(unit.end)
      }
    } else {
      for (let i = 0; i < unit.text.length; i++) {
        const ch = normalizeMathTextForFallback(unit.text[i])
        for (let k = 0; k < ch.length; k++) {
          normChars.push(ch[k])
          origStartMap.push(unit.start + i)
          origEndMap.push(unit.start + i + 1)
        }
      }
    }
  }

  const normDoc = normChars.join('')
  if (!normDoc) return null

  const normQuote = normalizeMathTextForFallback(q)
  if (!normQuote) return null

  // 生成候选匹配串：原始规范化串，以及针对「MathML + HTML 重复两遍」旧格式的半截去重候选
  const candidates: string[] = [normQuote]
  const rawLines = q
    .split(/\r?\n/)
    .map((s) => s.trim())
    .filter(Boolean)
  if (rawLines.length > 1) {
    const lastLineNorm = normalizeMathTextForFallback(rawLines[rawLines.length - 1])
    if (lastLineNorm.length >= 4 && !candidates.includes(lastLineNorm)) {
      candidates.push(lastLineNorm)
    }
  }
  // 检测前半段公式被重复拼接（如 X + X + 后缀文字）
  for (let splitLen = Math.floor(normQuote.length / 2); splitLen >= 3; splitLen--) {
    if (normQuote.slice(0, splitLen) === normQuote.slice(splitLen, splitLen * 2)) {
      const deduped = normQuote.slice(splitLen)
      if (!candidates.includes(deduped)) {
        candidates.push(deduped)
      }
      break
    }
  }

  const normPrefix = hl.prefix ? normalizeMathTextForFallback(hl.prefix) : ''
  const normSuffix = hl.suffix ? normalizeMathTextForFallback(hl.suffix) : ''

  for (const cand of candidates) {
    if (!cand) continue
    let pos = -1
    if (normPrefix || normSuffix) {
      const cPos = normDoc.indexOf(`${normPrefix}${cand}${normSuffix}`)
      if (cPos !== -1) pos = cPos + normPrefix.length
    }
    if (pos === -1 && normPrefix) {
      const pPos = normDoc.indexOf(`${normPrefix}${cand}`)
      if (pPos !== -1) pos = pPos + normPrefix.length
    }
    if (pos === -1) {
      pos = normDoc.indexOf(cand)
    }
    if (pos !== -1) {
      const start = origStartMap[pos]
      const end = origEndMap[pos + cand.length - 1]
      if (start !== undefined && end !== undefined && end > start) {
        return { start, end }
      }
    }
  }

  return null
}

/**
 * 在渲染后的 Markdown 正文 DOM 中安全渲染文本与 KaTeX 公式持久化高亮
 */
export function applyHighlightsToDom(container: HTMLElement, highlights: ReaderHighlight[]): void {
  unwrapAllHighlights(container)
  if (!highlights.length) return

  const index = collectHighlightUnits(container)
  if (!index.fullText) return

  interface MatchSpan {
    start: number
    end: number
    hl: ReaderHighlight
  }
  const spans: MatchSpan[] = []

  for (const hl of highlights) {
    const found = locateHighlightRange(index, hl)
    if (found) {
      spans.push({ start: found.start, end: found.end, hl })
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

  const { units } = index
  for (let i = nonOverlapping.length - 1; i >= 0; i--) {
    const { start, end, hl } = nonOverlapping[i]
    for (let u = units.length - 1; u >= 0; u--) {
      const unit = units[u]
      if (unit.end <= start || unit.start >= end) continue

      if (unit.kind === 'katex') {
        const el = unit.el
        el.dataset.hlOrigTitle = el.getAttribute('title') || ''
        el.classList.add('mentor-hl', `mentor-hl-${hl.color}`)
        if (hl.note.trim()) {
          el.classList.add('mentor-hl-has-note')
          el.title = `批注：${hl.note.trim()}`
        }
        el.dataset.hlId = hl.id
        continue
      }

      const localStart = Math.max(0, start - unit.start)
      const localEnd = Math.min(unit.node.length, end - unit.start)
      if (localEnd <= localStart) continue

      let middleNode = unit.node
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
