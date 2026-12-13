import React from 'react'
import ReactMarkdown from 'react-markdown'
import remarkGfm from 'remark-gfm'
import remarkMath from 'remark-math'
import rehypeKatex from 'rehype-katex'

interface MarkdownMathProps {
  content: string
  className?: string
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

export const MarkdownMath: React.FC<MarkdownMathProps> = React.memo(({ content, className = '' }) => {
  const normalized = React.useMemo(() => normalizeMathDelimiters(content), [content])
  return (
    <div className={`mentor-prose ${className}`}>
      <ReactMarkdown
        remarkPlugins={[remarkGfm, remarkMath]}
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
          )
        }}
      >
        {normalized}
      </ReactMarkdown>
    </div>
  )
})
