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
 * 兼容模型常见的 \[...\] 与 \(...\) LaTeX 分隔符，统一归一化为 $$...$$ 和 $...$
 */
function normalizeMathDelimiters(text: string): string {
  return text
    .replace(/\\\[([\s\S]*?)\\\]/g, (_m, inner) => `\n$$\n${inner.trim()}\n$$\n`)
    .replace(/\\\(([\s\S]*?)\\\)/g, (_m, inner) => `$${inner.trim()}$`)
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
          )
        }}
      >
        {normalized}
      </ReactMarkdown>
    </div>
  )
})
