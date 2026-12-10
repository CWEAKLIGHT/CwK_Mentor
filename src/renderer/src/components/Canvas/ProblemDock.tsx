import React, { useState } from 'react'
import { ChevronDown, ChevronUp, Sparkles, Trash2, Plus, Image as ImageIcon, ImagePlus } from 'lucide-react'
import { useAppStore } from '../../store/useAppStore'

export const ProblemDock: React.FC = () => {
  const activeRecord = useAppStore((s) => s.activeRecord)
  const assetCache = useAppStore((s) => s.assetCache)
  const removeProblemImage = useAppStore((s) => s.removeProblemImage)
  const sendMentor = useAppStore((s) => s.sendMentor)
  const addProblemImage = useAppStore((s) => s.addProblemImage)
  const addCanvasImage = useAppStore((s) => s.addCanvasImage)

  const [collapsed, setCollapsed] = useState(false)
  const [selectedIdx, setSelectedIdx] = useState(0)

  if (!activeRecord) return null
  const imgs = activeRecord.problemImages
  if (imgs.length === 0 && !activeRecord.problemText.trim()) return null

  const safeIdx = Math.min(selectedIdx, Math.max(0, imgs.length - 1))
  const currentImg = imgs[safeIdx]
  const currentSrc = currentImg ? assetCache[currentImg.assetName] : null

  const handleCaptureMore = async () => {
    const dataUrl = await window.cwk.triggerCapture()
    if (dataUrl) await addProblemImage(dataUrl)
  }

  return (
    <div
      className="absolute top-3 left-1/2 -translate-x-1/2 z-20 max-w-[min(680px,calc(100%-32px))] w-fit rounded-2xl border shadow-sm backdrop-blur-md transition-all"
      style={{
        backgroundColor: 'var(--bg-surface)',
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
              onClick={async () => {
                await addCanvasImage(currentSrc, currentImg?.caption || '题目图片')
                setCollapsed(true)
              }}
              className="flex items-center gap-1 px-2 py-0.5 rounded-lg bg-emerald-500/15 text-emerald-700 dark:text-emerald-300 hover:bg-emerald-500/25 font-medium"
              title="把当前题目图片按原比例放置到画布上，方便直接对照/圈画演算"
            >
              <ImagePlus className="w-3 h-3" />
              <span>放置到画布</span>
            </button>
          )}
          <button
            onClick={() => void sendMentor('explain', '请结合题干图清晰讲解解题思路与关键推导步骤。')}
            className="flex items-center gap-1 px-2 py-0.5 rounded-lg bg-sky-500/15 text-sky-600 dark:text-sky-300 hover:bg-sky-500/25 font-medium"
            title="一键让 AI 导师讲解此题"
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
          {activeRecord.problemText.trim() && (
            <p className="mt-1.5 text-xs opacity-85 max-h-24 overflow-y-auto whitespace-pre-wrap">
              {activeRecord.problemText}
            </p>
          )}
        </div>
      )}
    </div>
  )
}
