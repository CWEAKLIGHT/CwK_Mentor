import React, { useState } from 'react'
import { createPortal } from 'react-dom'
import { ChevronDown, ChevronUp, Sparkles, Trash2, Plus, Image as ImageIcon, ImagePlus } from 'lucide-react'
import { useAppStore } from '../../store/useAppStore'
import { startRobustPointerDrag } from '../../utils/pointerDrag'

interface ProblemDockProps {
  resolveDropWorld?: (clientX: number, clientY: number) => { x: number; y: number; inside: boolean }
}

export const ProblemDock: React.FC<ProblemDockProps> = React.memo(({ resolveDropWorld }) => {
  const problemImages = useAppStore((s) => s.activeRecord?.problemImages)
  const problemText = useAppStore((s) => s.activeRecord?.problemText ?? '')
  const assetCache = useAppStore((s) => s.assetCache)
  const removeProblemImage = useAppStore((s) => s.removeProblemImage)
  const prepareMentorPrompt = useAppStore((s) => s.prepareMentorPrompt)
  const addProblemImage = useAppStore((s) => s.addProblemImage)
  const addCanvasImage = useAppStore((s) => s.addCanvasImage)
  const showToast = useAppStore((s) => s.showToast)

  const [collapsed, setCollapsed] = useState(false)
  const [selectedIdx, setSelectedIdx] = useState(0)
  const [dragPlace, setDragPlace] = useState<{ x: number; y: number; inside: boolean } | null>(null)

  if (!problemImages) return null
  const imgs = problemImages
  if (imgs.length === 0 && !problemText.trim()) return null

  const safeIdx = Math.min(selectedIdx, Math.max(0, imgs.length - 1))
  const currentImg = imgs[safeIdx]
  const currentSrc = currentImg ? assetCache[currentImg.assetName] : null

  const handleCaptureMore = async () => {
    const dataUrl = await window.cwk.triggerCapture()
    if (dataUrl) await addProblemImage(dataUrl)
  }

  const handlePlacePointerDown = (e: React.PointerEvent<HTMLButtonElement>) => {
    if (e.button !== 0 || !currentSrc) return
    e.preventDefault()
    e.stopPropagation()

    const srcSnapshot = currentSrc
    const captionSnapshot = currentImg?.caption || '题目图片'
    const startX = e.clientX
    const startY = e.clientY
    let dragging = false
    let lastClientX = startX
    let lastClientY = startY

    startRobustPointerDrag({
      pointerId: e.pointerId,
      captureTarget: e.currentTarget,
      onMove: (ev) => {
        lastClientX = ev.clientX
        lastClientY = ev.clientY
        if (!dragging && Math.hypot(ev.clientX - startX, ev.clientY - startY) >= 6) {
          dragging = true
        }
        if (dragging) {
          const res = resolveDropWorld ? resolveDropWorld(ev.clientX, ev.clientY) : { x: 0, y: 0, inside: true }
          setDragPlace({ x: ev.clientX, y: ev.clientY, inside: res.inside })
        }
      },
      onEnd: (reason) => {
        setDragPlace(null)
        if (reason === 'escape' || reason === 'blur') return
        if (!dragging) {
          if (reason === 'pointerup' || reason === 'released') {
            void addCanvasImage(srcSnapshot, captionSnapshot)
            setCollapsed(true)
          }
          return
        }
        if (resolveDropWorld) {
          const res = resolveDropWorld(lastClientX, lastClientY)
          if (res.inside) {
            void addCanvasImage(srcSnapshot, captionSnapshot, { x: res.x, y: res.y })
            setCollapsed(true)
          } else {
            showToast('未拖入画布区域，已取消放置')
          }
        } else {
          void addCanvasImage(srcSnapshot, captionSnapshot)
          setCollapsed(true)
        }
      }
    })
  }

  return (
    <>
      <div
        className={`absolute top-3 left-1/2 -translate-x-1/2 z-20 max-w-[min(680px,calc(100%-32px))] w-fit rounded-2xl border shadow-sm transition-all ${
          dragPlace ? 'opacity-35 pointer-events-none' : ''
        }`}
        style={{
          backgroundColor: 'var(--bg-elevated)',
          borderColor: 'var(--border-subtle)',
          color: 'var(--text-primary)'
        }}
      >
        <div className="flex items-center gap-2 px-3 py-1.5 text-xs">
          <button
            onClick={() => setCollapsed((c) => !c)}
            className="flex items-center gap-1.5 font-medium hover:opacity-80"
            title={collapsed ? '展开题干区' : '折叠题干区'}
          >
            <ImageIcon className="w-3.5 h-3.5 opacity-70" />
            <span>题干参考</span>
            {imgs.length > 0 && (
              <span className="px-1.5 py-0.5 rounded-full text-[11px] bg-slate-500/15">
                {imgs.length} 图
              </span>
            )}
            {collapsed ? <ChevronDown className="w-3.5 h-3.5" /> : <ChevronUp className="w-3.5 h-3.5" />}
          </button>

          {!collapsed && imgs.length > 1 && (
            <div className="flex items-center gap-1 ml-1">
              {imgs.map((im, idx) => (
                <button
                  key={im.id}
                  onClick={() => setSelectedIdx(idx)}
                  className={`px-1.5 py-0.5 rounded text-[11px] transition ${
                    idx === safeIdx
                      ? 'bg-sky-500/20 text-sky-600 dark:text-sky-300 font-medium'
                      : 'opacity-60 hover:opacity-100'
                  }`}
                >
                  P{idx + 1}
                </button>
              ))}
            </div>
          )}

          <div className="flex items-center gap-1 ml-auto pl-2">
            <button
              onClick={handleCaptureMore}
              className="p-1 rounded-lg hover:bg-slate-500/10 opacity-70 hover:opacity-100"
              title="继续截屏追加同题多图 (Alt+S)"
            >
              <Plus className="w-3.5 h-3.5" />
            </button>
            {currentSrc && (
              <button
                type="button"
                onPointerDown={handlePlacePointerDown}
                onKeyDown={(e) => {
                  if (e.key === 'Enter' || e.key === ' ') {
                    e.preventDefault()
                    void addCanvasImage(currentSrc, currentImg?.caption || '题目图片')
                    setCollapsed(true)
                  }
                }}
                className="flex items-center gap-1 px-2 py-0.5 rounded-lg bg-emerald-500/15 text-emerald-700 dark:text-emerald-300 hover:bg-emerald-500/25 font-medium cursor-grab active:cursor-grabbing select-none touch-none"
                title="点击放到当前画面中心；按住直接拖到画布任意位置松手放置"
              >
                <ImagePlus className="w-3 h-3" />
                <span>放置到画布</span>
              </button>
            )}
            <button
              onClick={() => {
                prepareMentorPrompt(
                  'explain',
                  '请结合题干图清晰讲解解题思路与关键推导步骤。',
                  currentSrc ? [{ dataUrl: currentSrc, label: currentImg?.caption || '题干参考图' }] : undefined
                )
                showToast('已填入右侧消息栏，可自由修改提示词后按 Enter 发送')
              }}
              className="flex items-center gap-1 px-2 py-0.5 rounded-lg bg-sky-500/15 text-sky-600 dark:text-sky-300 hover:bg-sky-500/25 font-medium"
              title="带题图填入右侧消息栏，可自由修改提示词后按 Enter 发送"
            >
              <Sparkles className="w-3 h-3" />
              <span>讲这题</span>
            </button>
            {currentImg && (
              <button
                onClick={() => removeProblemImage(currentImg.id)}
                className="p-1 rounded-lg hover:bg-rose-500/15 text-rose-500/80 hover:text-rose-500"
                title="移除当前题图"
              >
                <Trash2 className="w-3.5 h-3.5" />
              </button>
            )}
          </div>
        </div>

        {!collapsed && (
          <div className="px-3 pb-2.5 pt-0.5">
            {currentSrc && (
              <img
                src={currentSrc}
                alt={currentImg?.caption || '题干截图'}
                className="max-h-52 max-w-full rounded-lg border object-contain mx-auto select-none"
                style={{ borderColor: 'var(--border-subtle)' }}
                draggable={false}
              />
            )}
            {problemText.trim() && (
              <p className="mt-1.5 text-xs opacity-85 max-h-24 overflow-y-auto whitespace-pre-wrap">
                {problemText}
              </p>
            )}
          </div>
        )}
      </div>

      {dragPlace &&
        currentSrc &&
        createPortal(
          <div
            className="fixed z-[9999] pointer-events-none select-none"
            style={{
              left: dragPlace.x,
              top: dragPlace.y,
              transform: 'translate(-50%, -50%)'
            }}
          >
            <div
              className={`rounded-xl border-2 border-dashed p-1.5 shadow-2xl backdrop-blur-sm transition-colors ${
                dragPlace.inside
                  ? 'border-emerald-400 bg-emerald-500/10'
                  : 'border-slate-400 bg-slate-500/10 opacity-65'
              }`}
            >
              <img
                src={currentSrc}
                alt="拖拽预览"
                className="max-w-[260px] max-h-[190px] object-contain rounded-lg opacity-85"
                draggable={false}
              />
              <div
                className={`mt-1 text-center text-[11px] font-medium px-2 py-0.5 rounded-full ${
                  dragPlace.inside ? 'bg-emerald-500/90 text-white' : 'bg-slate-700/90 text-slate-200'
                }`}
              >
                {dragPlace.inside ? '松手放置到此处' : '拖入画布区域放置'}
              </div>
            </div>
          </div>,
          document.body
        )}
    </>
  )
})
