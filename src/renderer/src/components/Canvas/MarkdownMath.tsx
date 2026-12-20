import React, { useState } from 'react'
import ReactMarkdown from 'react-markdown'
import remarkGfm from 'remark-gfm'
import remarkMath from 'remark-math'
import rehypeKatex from 'rehype-katex'
import {
  Info,
  Lightbulb,
  AlertTriangle,
  Flame,
  Sparkles,
  Quote,
  Copy,
  Check
} from 'lucide-react'
import {
  makeHeadingId,
  normalizeCjkBold,
  resolveCalloutMeta,
  type CalloutTone
} from '../../../../shared/markdownUtils'
import { MermaidBlock } from './MermaidBlock'

interface MarkdownMathProps {
  content: string
  className?: string
  enableHeadingIds?: boolean
  boldBeigeHighlight?: boolean
}

/**
 * 兼容模型常见的 \[...\] 与 \(...\) LaTeX 分隔符，统一归一化为 $$...$$ 和 $...$，
 * 并修整行内 $ ... $ 首尾多余空格（避免 remark-math 拒解析），同时保护代码块不动。
 */
function normalizeMathDelimiters(text: string): string {
  const segments = text.split(/(```[\s\S]*?```|`[^`\n]+`)/g)
  return segments
    .map((seg, idx) => {
      // 奇数下标是代码段，保持原样
      if (idx % 2 === 1) return seg
      return seg
        .replace(/\\\[([\s\S]*?)\\\]/g, (_m, inner) => `\n$$\n${inner.trim()}\n$$\n`)
        .replace(/\\\(([\s\S]*?)\\\)/g, (_m, inner) => `$${inner.trim()}$`)
        .replace(/\$([^\s$\n](?:[^$\n]*?[^\s$\n])?)\$/g, (_m, inner) => `$${inner}$`)
        .replace(/\$\s+([^$\n]+?)\s+\$/g, (_m, inner) => `$${inner.trim()}$`)
    })
    .join('')
}

/**
 * 轻量 remark 插件：在 AST 阶段按出现顺序给 H1~H4 挂上稳定的 id，供文档目录大纲精准跳转
 */
function remarkHeadingIds() {
  return (tree: { children?: Array<Record<string, unknown>> }) => {
    let idx = 0
    const visit = (node: Record<string, unknown>) => {
      if (node.type === 'heading') {
        const depth = Number(node.depth || 0)
        if (depth >= 1 && depth <= 4) {
          const data = (node.data as Record<string, unknown>) || {}
          const hProperties = (data.hProperties as Record<string, unknown>) || {}
          hProperties.id = makeHeadingId(idx++)
          data.hProperties = hProperties
          node.data = data
        }
      }
      const children = node.children as Array<Record<string, unknown>> | undefined
      if (Array.isArray(children)) {
        for (const child of children) visit(child)
      }
    }
    visit(tree as Record<string, unknown>)
  }
}

const CALLOUT_REGEX = /^\s*\[!([a-zA-Z]+)\](?:[ \t]+([^\n]*))?(?:\n([\s\S]*))?$/

function renderCalloutIcon(tone: CalloutTone): React.ReactNode {
  switch (tone) {
    case 'tip':
      return <Lightbulb className="w-4 h-4 shrink-0" />
    case 'important':
      return <Sparkles className="w-4 h-4 shrink-0" />
    case 'warning':
      return <AlertTriangle className="w-4 h-4 shrink-0" />
    case 'danger':
      return <Flame className="w-4 h-4 shrink-0" />
    case 'neutral':
      return <Quote className="w-4 h-4 shrink-0" />
    default:
      return <Info className="w-4 h-4 shrink-0" />
  }
}

/**
 * 识别 Obsidian / GitHub 风格的 Callout（如 > [!WARNING] 高频踩坑点）
 */
function parseCalloutFromBlockquote(children: React.ReactNode): {
  tone: CalloutTone
  title: string
  body: React.ReactNode[]
} | null {
  const list = React.Children.toArray(children)
  const firstElemIdx = list.findIndex((c) => React.isValidElement(c))
  if (firstElemIdx === -1) return null

  const firstElem = list[firstElemIdx]
  if (!React.isValidElement<{ children?: React.ReactNode }>(firstElem)) return null

  const pChildren = React.Children.toArray(firstElem.props.children)
  if (pChildren.length === 0 || typeof pChildren[0] !== 'string') return null

  const match = pChildren[0].match(CALLOUT_REGEX)
  if (!match) return null

  const meta = resolveCalloutMeta(match[1])
  if (!meta) return null

  const title = (match[2] || '').trim() || meta.defaultTitle
  const firstLineRest = match[3] || ''
  const remainingInFirstP = pChildren.slice(1)

  const body: React.ReactNode[] = []
  if (firstLineRest.trim() || remainingInFirstP.length > 0) {
    body.push(
      <p key="callout-first-p">
        {firstLineRest}
        {remainingInFirstP}
      </p>
    )
  }

  for (let i = firstElemIdx + 1; i < list.length; i++) {
    body.push(list[i])
  }

  return { tone: meta.tone, title, body }
}

const CodeBlockCard: React.FC<{ language: string; code: string; children: React.ReactNode }> = ({
  language,
  code,
  children
}) => {
  const [copied, setCopied] = useState(false)

  const handleCopy = () => {
    void navigator.clipboard?.writeText(code).then(() => {
      setCopied(true)
      setTimeout(() => setCopied(false), 1600)
    })
  }

  return (
    <div className="mentor-code-card my-2.5 rounded-xl border overflow-hidden">
      <div className="mentor-code-header flex items-center justify-between px-3 py-1 text-[11px]">
        <span className="font-mono uppercase tracking-wider opacity-70">{language || 'code'}</span>
        <button
          type="button"
          onClick={handleCopy}
          className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded hover:bg-slate-500/15 opacity-70 hover:opacity-100 transition"
          title="复制代码"
        >
          {copied ? <Check className="w-3 h-3 text-emerald-500" /> : <Copy className="w-3 h-3" />}
          <span>{copied ? '已复制' : '复制'}</span>
        </button>
      </div>
      <pre className="!m-0 !rounded-none !border-0">{children}</pre>
    </div>
  )
}

function extractNodeText(node: React.ReactNode): string {
  if (typeof node === 'string' || typeof node === 'number') return String(node)
  if (Array.isArray(node)) return node.map(extractNodeText).join('')
  if (React.isValidElement<{ children?: React.ReactNode }>(node)) {
    return extractNodeText(node.props.children)
  }
  return ''
}

export const MarkdownMath: React.FC<MarkdownMathProps> = React.memo(
  ({ content, className = '', enableHeadingIds = false, boldBeigeHighlight = false }) => {
    const normalized = React.useMemo(
      () => normalizeMathDelimiters(normalizeCjkBold(content)),
      [content]
    )
    const remarkPlugins = React.useMemo(
      () => (enableHeadingIds ? [remarkGfm, remarkMath, remarkHeadingIds] : [remarkGfm, remarkMath]),
      [enableHeadingIds]
    )

    return (
      <div className={`mentor-prose ${boldBeigeHighlight ? 'mentor-bold-beige' : ''} ${className}`}>
        <ReactMarkdown
          remarkPlugins={remarkPlugins}
          rehypePlugins={[rehypeKatex]}
          components={{
            a: ({ href, children, ...props }) => (
              <a
                href={href}
                target="_blank"
                rel="noopener noreferrer"
                className="text-sky-600 dark:text-sky-400 underline underline-offset-2 hover:opacity-80"
                {...props}
              >
                {children}
              </a>
            ),
            table: ({ children, ...props }) => (
              <div className="mentor-table-wrap">
                <table {...props}>{children}</table>
              </div>
            ),
            blockquote: ({ children, ...props }) => {
              const callout = parseCalloutFromBlockquote(children)
              if (callout) {
                return (
                  <div className={`mentor-callout mentor-callout-${callout.tone}`}>
                    <div className="mentor-callout-title">
                      {renderCalloutIcon(callout.tone)}
                      <span>{callout.title}</span>
                    </div>
                    {callout.body.length > 0 && <div className="mentor-callout-body">{callout.body}</div>}
                  </div>
                )
              }
              return <blockquote {...props}>{children}</blockquote>
            },
            pre: ({ children, ...props }) => {
              const childArr = React.Children.toArray(children)
              const codeEl = childArr.find((c) => React.isValidElement(c))
              if (
                React.isValidElement<{ className?: string; children?: React.ReactNode }>(codeEl)
              ) {
                const cls = codeEl.props.className || ''
                const langMatch = cls.match(/language-([\w-]+)/i)
                const lang = langMatch ? langMatch[1].toLowerCase() : ''
                const rawCode = extractNodeText(codeEl.props.children).replace(/\n$/, '')
                if (lang === 'mermaid') {
                  return <MermaidBlock chart={rawCode} />
                }
                return (
                  <CodeBlockCard language={lang} code={rawCode}>
                    {children}
                  </CodeBlockCard>
                )
              }
              return <pre {...props}>{children}</pre>
            }
          }}
        >
          {normalized}
        </ReactMarkdown>
      </div>
    )
  }
)
