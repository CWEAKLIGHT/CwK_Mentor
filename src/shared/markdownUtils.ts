export interface MarkdownHeading {
  id: string
  level: 1 | 2 | 3 | 4
  text: string
}

export type CalloutTone = 'info' | 'tip' | 'important' | 'warning' | 'danger' | 'neutral'

export interface CalloutMeta {
  type: string
  defaultTitle: string
  tone: CalloutTone
}

const CALLOUT_MAP: Record<string, CalloutMeta> = {
  note: { type: 'note', defaultTitle: '笔记', tone: 'info' },
  info: { type: 'info', defaultTitle: '信息', tone: 'info' },
  todo: { type: 'todo', defaultTitle: '待办', tone: 'info' },
  tip: { type: 'tip', defaultTitle: '技巧', tone: 'tip' },
  hint: { type: 'hint', defaultTitle: '提示', tone: 'tip' },
  success: { type: 'success', defaultTitle: '要点', tone: 'tip' },
  important: { type: 'important', defaultTitle: '重要', tone: 'important' },
  summary: { type: 'summary', defaultTitle: '摘要', tone: 'important' },
  abstract: { type: 'abstract', defaultTitle: '摘要', tone: 'important' },
  example: { type: 'example', defaultTitle: '示例', tone: 'important' },
  warning: { type: 'warning', defaultTitle: '注意', tone: 'warning' },
  question: { type: 'question', defaultTitle: '思考', tone: 'warning' },
  caution: { type: 'caution', defaultTitle: '警示', tone: 'danger' },
  danger: { type: 'danger', defaultTitle: '警示', tone: 'danger' },
  failure: { type: 'failure', defaultTitle: '易错', tone: 'danger' },
  bug: { type: 'bug', defaultTitle: '踩坑', tone: 'danger' },
  quote: { type: 'quote', defaultTitle: '引用', tone: 'neutral' }
}

export function resolveCalloutMeta(rawType: string): CalloutMeta | null {
  const key = rawType.trim().toLowerCase()
  return CALLOUT_MAP[key] || null
}

/**
 * 去掉标题里的常见行内 Markdown 语法（加粗、行内代码、链接等），便于大纲展示与匹配
 */
export function stripInlineMarkdown(raw: string): string {
  return raw
    .replace(/!\[([^\]]*)\]\([^)]*\)/g, '$1')
    .replace(/\[([^\]]+)\]\([^)]*\)/g, '$1')
    .replace(/`([^`]+)`/g, '$1')
    .replace(/(\*\*|__)(.*?)\1/g, '$2')
    .replace(/(\*|_)(.*?)\1/g, '$2')
    .replace(/~~(.*?)~~/g, '$1')
    .replace(/<[^>]+>/g, '')
    .trim()
}

/**
 * 按文档出现顺序生成稳定可预测的 heading ID（避免中英文/emoji slug 碰撞）
 */
export function makeHeadingId(index: number): string {
  return `md-heading-${index}`
}

/**
 * 从 Markdown 原文中提取 H1~H4 目录大纲，自动忽略围栏代码块内的注释行（如 #include）
 */
export function extractMarkdownHeadings(markdown: string): MarkdownHeading[] {
  const lines = markdown.replace(/\r\n?/g, '\n').split('\n')
  const result: MarkdownHeading[] = []
  let fenceChar: '`' | '~' | null = null
  let fenceLen = 0
  let headingIndex = 0

  for (const line of lines) {
    const trimmed = line.trimStart()
    const fenceMatch = trimmed.match(/^(`{3,}|~{3,})/)
    if (fenceMatch) {
      const marker = fenceMatch[1]
      const ch = marker[0] as '`' | '~'
      if (!fenceChar) {
        fenceChar = ch
        fenceLen = marker.length
      } else if (fenceChar === ch && marker.length >= fenceLen) {
        fenceChar = null
        fenceLen = 0
      }
      continue
    }
    if (fenceChar) continue

    const m = trimmed.match(/^(#{1,4})\s+(.+?)\s*#*\s*$/)
    if (!m) continue
    const level = m[1].length as 1 | 2 | 3 | 4
    const text = stripInlineMarkdown(m[2])
    if (!text) continue
    result.push({
      id: makeHeadingId(headingIndex++),
      level,
      text
    })
  }

  return result
}

const CJK_OPEN_PUNCT = /[「『（【《“‘〈〔《]/
const CJK_CLOSE_PUNCT = /[」』）】》”’〉〕》！？。，、；：]/

/**
 * 修复 CommonMark 中 `**「中文」**` / `**（说明）**` 因全角标点紧贴 `**` 导致加粗失效的问题。
 * 在 `**` 内侧插入不可见的零宽字符 \u200B，使左右边界严格满足 CommonMark flanking 规则，
 * 同时跳过围栏代码块与行内代码，不引入多余空格，也无需开启不安全的 rehype-raw。
 */
export function normalizeCjkBold(markdown: string): string {
  const segments = markdown.split(/(```[\s\S]*?```|~~~[\s\S]*?~~~|`[^`\n]+`)/g)
  return segments
    .map((seg, idx) => {
      if (idx % 2 === 1) return seg
      return seg.replace(/\*\*([^*\n]+?)\*\*/g, (full, inner: string) => {
        if (!inner || inner.startsWith(' ') || inner.endsWith(' ')) return full
        const needLeft = CJK_OPEN_PUNCT.test(inner[0])
        const needRight = CJK_CLOSE_PUNCT.test(inner[inner.length - 1])
        if (!needLeft && !needRight) return full
        return `**${needLeft ? '\u200B' : ''}${inner}${needRight ? '\u200B' : ''}**`
      })
    })
    .join('')
}

/**
 * 兼容模型常见的 \[...\] 与 \(...\) LaTeX 分隔符，统一归一化为 $$...$$ 和 $...$，
 * 并仅在单行内成对 `$` 内部安全修整首尾水平空格（绝不跨换行、绝不跨越相邻公式吞正文或把 $$ 粘成 $$$$），
 * 同时保护围栏代码块与行内代码不动。
 */
export function normalizeMathDelimiters(text: string): string {
  const segments = text.split(/(```[\s\S]*?```|~~~[\s\S]*?~~~|`[^`\n]+`)/g)
  return segments
    .map((seg, idx) => {
      if (idx % 2 === 1) return seg
      const converted = seg
        .replace(/\\\[([\s\S]*?)\\\]/g, (_m, inner: string) => `\n$$\n${inner.trim()}\n$$\n`)
        .replace(/\\\(([\s\S]*?)\\\)/g, (_m, inner: string) => `$${inner.trim()}$`)

      // 逐行扫描成对单 `$`，只修整单行公式内部首尾的水平空格（[ \t]+），不碰 `$$` 与跨行内容
      return converted
        .split('\n')
        .map((line) => {
          if (!line.includes('$')) return line
          let out = ''
          let i = 0
          const len = line.length
          while (i < len) {
            // 转义 \$ 原样保留
            if (line[i] === '\\' && i + 1 < len && line[i + 1] === '$') {
              out += '\\$'
              i += 2
              continue
            }
            // 块级 $$ 原样保留
            if (line[i] === '$' && i + 1 < len && line[i + 1] === '$') {
              out += '$$'
              i += 2
              continue
            }
            if (line[i] === '$') {
              // 寻找同行内下一个未转义的单个 `$`
              let j = i + 1
              while (j < len) {
                if (line[j] === '\\' && j + 1 < len && line[j + 1] === '$') {
                  j += 2
                  continue
                }
                if (line[j] === '$') {
                  // 若遇到 $$ 则不是行内闭合
                  if (j + 1 < len && line[j + 1] === '$') {
                    j = -1
                  }
                  break
                }
                j++
              }
              if (j > i + 1 && j < len) {
                const rawInner = line.slice(i + 1, j)
                const trimmed = rawInner.trim()
                if (trimmed.length > 0 && rawInner !== trimmed) {
                  out += `$${trimmed}$`
                } else {
                  out += line.slice(i, j + 1)
                }
                i = j + 1
                continue
              }
            }
            out += line[i]
            i++
          }
          return out
        })
        .join('\n')
    })
    .join('')
}
