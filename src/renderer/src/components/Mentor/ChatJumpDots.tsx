import React, { useEffect, useState } from 'react'

export interface ChatJumpItem {
  id: string
  preview: string
}

interface ChatJumpDotsProps {
  items: ChatJumpItem[]
  scrollContainerRef: React.RefObject<HTMLDivElement | null>
  className?: string
}

/**
 * 极简垂直圆点时间线导航（悬停预览旧提问摘要，点击一秒平滑定位，滚动时实时点亮当前圆点）
 */
export const ChatJumpDots: React.FC<ChatJumpDotsProps> = ({
  items,
  scrollContainerRef,
  className = ''
}) => {
  const [activeId, setActiveId] = useState<string>('')
  const [hovered, setHovered] = useState<{
    idx: number
    preview: string
    top: number
    right: number
  } | null>(null)

  useEffect(() => {
    if (items.length === 0) {
      setActiveId('')
      return
    }
    setActiveId((prev) => (items.some((x) => x.id === prev) ? prev : items[items.length - 1].id))
  }, [items])

  useEffect(() => {
    const scroller = scrollContainerRef.current
    if (!scroller || items.length < 2) return

    let rafId = 0
    const computeActive = () => {
      rafId = 0
      const rect = scroller.getBoundingClientRect()
      const atBottom = scroller.scrollHeight - scroller.scrollTop - scroller.clientHeight <= 18
      if (atBottom) {
        setActiveId(items[items.length - 1].id)
        return
      }
      let current = items[0].id
      for (const item of items) {
        const el = scroller.querySelector<HTMLElement>(
          `[data-chat-jump-id="${CSS.escape(item.id)}"]`
        )
        if (!el) continue
        const topOffset = el.getBoundingClientRect().top - rect.top
        if (topOffset <= rect.height * 0.42) {
          current = item.id
        } else {
          break
        }
      }
      setActiveId(current)
    }

    const onScroll = () => {
      if (!rafId) rafId = requestAnimationFrame(computeActive)
    }

    computeActive()
    scroller.addEventListener('scroll', onScroll, { passive: true })
    return () => {
      if (rafId) cancelAnimationFrame(rafId)
      scroller.removeEventListener('scroll', onScroll)
    }
  }, [items, scrollContainerRef])

  if (items.length < 2) return null

  const jumpTo = (id: string) => {
    const scroller = scrollContainerRef.current
    if (!scroller) return
    const el = scroller.querySelector<HTMLElement>(`[data-chat-jump-id="${CSS.escape(id)}"]`)
    if (!el) return
    setActiveId(id)
    el.scrollIntoView({ behavior: 'smooth', block: 'start' })
    el.classList.add('ring-2', 'ring-sky-400/75')
    setTimeout(() => {
      el.classList.remove('ring-2', 'ring-sky-400/75')
    }, 1100)
  }

  return (
    <>
      <div
        className={`pointer-events-auto absolute right-1.5 top-1/2 -translate-y-1/2 z-20 flex flex-col items-center gap-1.5 py-2 px-1 rounded-full max-h-[72%] overflow-y-auto select-none ${className}`}
        style={{ scrollbarWidth: 'none' }}
        onMouseLeave={() => setHovered(null)}
      >
        {items.map((item, idx) => {
          const isActive = item.id === activeId
          const isHovered = hovered?.idx === idx
          return (
            <button
              key={item.id}
              type="button"
              onMouseEnter={(e) => {
                const r = e.currentTarget.getBoundingClientRect()
                setHovered({
                  idx,
                  preview: item.preview,
                  top: Math.max(48, Math.min(window.innerHeight - 60, r.top + r.height / 2)),
                  right: Math.max(24, window.innerWidth - r.left + 10)
                })
              }}
              onClick={() => jumpTo(item.id)}
              className="p-0.5 flex items-center justify-center shrink-0"
              aria-label={`跳转到第 ${idx + 1} 条提问`}
            >
              <span
                className={`block rounded-full transition-all duration-150 ${
                  isActive
                    ? 'w-2 h-2 bg-slate-500 dark:bg-slate-200 scale-110 shadow-xs'
                    : isHovered
                      ? 'w-2 h-2 bg-sky-500/85 scale-110'
                      : 'w-1.5 h-1.5 bg-slate-400/35 dark:bg-slate-500/45 hover:bg-slate-400/75'
                }`}
              />
            </button>
          )
        })}
      </div>

      {hovered && (
        <div
          className="pointer-events-none fixed z-[90] max-w-[240px] -translate-y-1/2 px-2.5 py-1.5 rounded-xl border shadow-xl backdrop-blur-md text-[11px] leading-snug"
          style={{
            top: `${hovered.top}px`,
            right: `${hovered.right}px`,
            backgroundColor: 'var(--bg-elevated)',
            borderColor: 'var(--border-subtle)',
            color: 'var(--text-primary)'
          }}
        >
          <span className="font-mono text-[10px] text-sky-500 mr-1">#{hovered.idx + 1}</span>
          <span className="line-clamp-2">{hovered.preview}</span>
        </div>
      )}
    </>
  )
}
