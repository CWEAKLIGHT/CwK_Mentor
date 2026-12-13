import React, { useEffect, useMemo, useState } from 'react'
import {
  X,
  Images,
  ImagePlus,
  Calendar,
  Trash2,
  Check,
  Maximize2,
  Pin,
  Send
} from 'lucide-react'
import { DEFAULT_SUBJECTS } from '../../../../shared/types'
import { useAppStore } from '../../store/useAppStore'

export const GalleryModal: React.FC = () => {
  const activeModal = useAppStore((s) => s.activeModal)
  const setActiveModal = useAppStore((s) => s.setActiveModal)
  const settings = useAppStore((s) => s.settings)
  const activeRecord = useAppStore((s) => s.activeRecord)
  const galleryItems = useAppStore((s) => s.galleryItems)
  const assetCache = useAppStore((s) => s.assetCache)
  const refreshGallery = useAppStore((s) => s.refreshGallery)
  const deleteGalleryItem = useAppStore((s) => s.deleteGalleryItem)
  const ensureAssetLoaded = useAppStore((s) => s.ensureAssetLoaded)
  const addPendingAttachments = useAppStore((s) => s.addPendingAttachments)
  const addProblemImage = useAppStore((s) => s.addProblemImage)
  const addCanvasImage = useAppStore((s) => s.addCanvasImage)
  const showToast = useAppStore((s) => s.showToast)

  const [selectedDate, setSelectedDate] = useState<string>('ALL')
  const [checkedIds, setCheckedIds] = useState<string[]>([])
  const [previewSrc, setPreviewSrc] = useState<{ src: string; caption: string } | null>(null)
  const [viewSubjectId, setViewSubjectId] = useState<string>('')

  const subjects = settings.subjects?.length ? settings.subjects : DEFAULT_SUBJECTS
  const effectiveSubjectId = viewSubjectId || activeRecord?.subject || subjects[0]?.id || 'circuits'
  const currentSubject = subjects.find((s) => s.id === effectiveSubjectId) || subjects[0]

  useEffect(() => {
    if (activeModal === 'gallery') {
      const initSubj = activeRecord?.subject || subjects[0]?.id || 'circuits'
      setViewSubjectId(initSubj)
      setSelectedDate('ALL')
      setCheckedIds([])
      setPreviewSrc(null)
      void refreshGallery(initSubj)
    }
  }, [activeModal, activeRecord?.subject, refreshGallery])

  // 按需加载当前列表中的缩略图
  useEffect(() => {
    if (activeModal !== 'gallery') return
    for (const item of galleryItems) {
      if (!assetCache[item.assetName]) {
        void ensureAssetLoaded(item.assetName)
      }
    }
  }, [activeModal, galleryItems, assetCache, ensureAssetLoaded])

  const dateGroups = useMemo(() => {
    const map = new Map<string, number>()
    for (const item of galleryItems) {
      map.set(item.dateKey, (map.get(item.dateKey) || 0) + 1)
    }
    return Array.from(map.entries()).sort((a, b) => b[0].localeCompare(a[0]))
  }, [galleryItems])

  const visibleItems = useMemo(() => {
    if (selectedDate === 'ALL') return galleryItems
    return galleryItems.filter((i) => i.dateKey === selectedDate)
  }, [galleryItems, selectedDate])

  if (activeModal !== 'gallery') return null

  const toggleCheck = (id: string) => {
    setCheckedIds((prev) =>
      prev.includes(id) ? prev.filter((x) => x !== id) : [...prev, id]
    )
  }

  const attachSelectedToChat = async () => {
    const picked = galleryItems.filter((i) => checkedIds.includes(i.id))
    const list: Array<{ dataUrl: string; label: string }> = []
    for (const item of picked) {
      const dataUrl = assetCache[item.assetName] || (await ensureAssetLoaded(item.assetName))
      if (dataUrl) {
        list.push({ dataUrl, label: `${currentSubject.short} · ${item.caption}` })
      }
    }
    if (list.length > 0) {
      addPendingAttachments(list)
      setActiveModal('none')
    }
  }

  const sendToProblemDock = async (assetName: string, caption: string) => {
    const dataUrl = assetCache[assetName] || (await ensureAssetLoaded(assetName))
    if (!dataUrl) return
    await addProblemImage(dataUrl, caption)
    showToast('已放入当前题干参考区')
  }

  const placeSingleToCanvas = async (assetName: string, caption: string) => {
    const dataUrl = assetCache[assetName] || (await ensureAssetLoaded(assetName))
    if (!dataUrl) return
    await addCanvasImage(dataUrl, caption)
    setActiveModal('none')
  }

  const placeSelectedToCanvas = async () => {
    const picked = galleryItems.filter((i) => checkedIds.includes(i.id))
    let placed = 0
    for (const item of picked) {
      const dataUrl = assetCache[item.assetName] || (await ensureAssetLoaded(item.assetName))
      if (dataUrl) {
        await addCanvasImage(dataUrl, `${currentSubject.short} · ${item.caption}`)
        placed += 1
      }
    }
    if (placed > 0) {
      setActiveModal('none')
    }
  }

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/30 backdrop-blur-[3px]"
      onClick={() => setActiveModal('none')}
    >
      <div
        className="w-[880px] max-w-[95vw] h-[80vh] max-h-[720px] flex flex-col rounded-2xl border shadow-2xl overflow-hidden"
        style={{
          backgroundColor: 'var(--bg-elevated)',
          borderColor: 'var(--border-subtle)',
          color: 'var(--text-primary)'
        }}
        onClick={(e) => e.stopPropagation()}
      >
        {/* 顶栏：明确当前科目归属（不同科目严格隔离） */}
        <div
          className="px-5 py-3.5 border-b flex items-center justify-between gap-3 shrink-0"
          style={{ borderColor: 'var(--border-subtle)' }}
        >
          <div className="flex items-center gap-2.5 min-w-0">
            <Images className="w-4 h-4 text-sky-500 shrink-0" />
            <span className="text-sm font-semibold">全屏批注图库</span>
            <select
              value={currentSubject.id}
              onChange={(e) => {
                const nextSubj = e.target.value
                setViewSubjectId(nextSubj)
                setSelectedDate('ALL')
                setCheckedIds([])
                void refreshGallery(nextSubj)
              }}
              className="px-2.5 py-0.5 rounded-full text-xs font-medium text-white outline-none cursor-pointer shrink-0"
              style={{ backgroundColor: currentSubject.color }}
              title="切换查看不同科目的批注图库"
            >
              {subjects.map((s) => (
                <option key={s.id} value={s.id} className="text-slate-900 bg-white">
                  {s.name}
                </option>
              ))}
            </select>
            <span className="text-xs opacity-55 truncate">
              可切换查看任意科目图库，支持多选置入画布或发给导师
            </span>
          </div>
          <button
            onClick={() => setActiveModal('none')}
            className="p-1.5 rounded-lg hover:bg-slate-500/10 opacity-70 hover:opacity-100"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* 主体：左侧日期目录 + 右侧缩略图网格 */}
        <div className="flex-1 flex min-h-0">
          {/* 左侧日期目录分类 */}
          <aside
            className="w-48 shrink-0 border-r p-3 overflow-y-auto space-y-1"
            style={{ backgroundColor: 'var(--bg-panel)', borderColor: 'var(--border-subtle)' }}
          >
            <div className="px-2.5 pb-1.5 text-[11px] font-medium opacity-50 flex items-center gap-1.5">
              <Calendar className="w-3.5 h-3.5" />
              <span>日期目录</span>
            </div>

            <button
              onClick={() => setSelectedDate('ALL')}
              className={`w-full flex items-center justify-between px-3 py-2 rounded-xl text-xs transition ${
                selectedDate === 'ALL'
                  ? 'bg-sky-500/15 text-sky-600 dark:text-sky-300 font-semibold'
                  : 'opacity-75 hover:opacity-100 hover:bg-slate-500/8'
              }`}
            >
              <span>全部日期</span>
              <span className="opacity-65">{galleryItems.length}</span>
            </button>

            {dateGroups.map(([dateKey, count]) => {
              const active = selectedDate === dateKey
              return (
                <button
                  key={dateKey}
                  onClick={() => setSelectedDate(dateKey)}
                  className={`w-full flex items-center justify-between px-3 py-2 rounded-xl text-xs font-mono transition ${
                    active
                      ? 'bg-sky-500/15 text-sky-600 dark:text-sky-300 font-semibold'
                      : 'opacity-75 hover:opacity-100 hover:bg-slate-500/8'
                  }`}
                >
                  <span>{dateKey}</span>
                  <span className="opacity-65">{count}</span>
                </button>
              )
            })}
          </aside>

          {/* 右侧图片画廊 */}
          <div className="flex-1 flex flex-col min-w-0">
            <div className="flex-1 overflow-y-auto p-4">
              {visibleItems.length === 0 ? (
                <div className="h-full flex flex-col items-center justify-center text-center px-8 opacity-60 space-y-2">
                  <Images className="w-9 h-9 opacity-50" />
                  <div className="text-sm font-medium">「{currentSubject.name}」图库暂无图片</div>
                  <p className="text-xs leading-relaxed max-w-sm">
                    按 <kbd className="px-1.5 py-0.5 rounded bg-slate-500/15">{settings.canvas.floatBallShortcut || 'Alt+M'}</kbd>{' '}
                    缩成悬浮球 → 左键打开全屏透明画布批注 → 点击保存或右键悬浮球退出，合成图就会自动按日期存进这里。
                  </p>
                </div>
              ) : (
                <div className="grid grid-cols-2 sm:grid-cols-3 gap-3.5">
                  {visibleItems.map((item) => {
                    const src = assetCache[item.assetName]
                    const checked = checkedIds.includes(item.id)
                    return (
                      <div
                        key={item.id}
                        onClick={() => toggleCheck(item.id)}
                        className={`group relative rounded-xl border overflow-hidden cursor-pointer transition ${
                          checked
                            ? 'ring-2 ring-sky-500 border-sky-500'
                            : 'hover:border-sky-500/45'
                        }`}
                        style={{
                          backgroundColor: 'var(--bg-canvas)',
                          borderColor: checked ? undefined : 'var(--border-subtle)'
                        }}
                      >
                        <div className="aspect-video w-full bg-slate-900/5 overflow-hidden relative flex items-center justify-center">
                          {src ? (
                            <img
                              src={src}
                              alt={item.caption}
                              className="w-full h-full object-cover"
                              draggable={false}
                            />
                          ) : (
                            <span className="text-[11px] opacity-45">加载中…</span>
                          )}

                          {/* 勾选指示圆点 */}
                          <div
                            className={`absolute top-2 left-2 w-5 h-5 rounded-full flex items-center justify-center border transition ${
                              checked
                                ? 'bg-sky-600 border-sky-600 text-white'
                                : 'bg-black/35 border-white/70 text-transparent group-hover:border-white'
                            }`}
                          >
                            <Check className="w-3 h-3" />
                          </div>

                          {/* 悬停快捷图标 */}
                          <div className="absolute top-2 right-2 flex items-center gap-1 opacity-0 group-hover:opacity-100 transition">
                            {src && (
                              <button
                                onClick={(e) => {
                                  e.stopPropagation()
                                  setPreviewSrc({ src, caption: `${item.dateKey} · ${item.caption}` })
                                }}
                                className="p-1.5 rounded-lg bg-slate-900/75 text-white hover:bg-slate-900"
                                title="查看大图"
                              >
                                <Maximize2 className="w-3 h-3" />
                              </button>
                            )}
                            <button
                              onClick={(e) => {
                                e.stopPropagation()
                                void placeSingleToCanvas(item.assetName, item.caption)
                              }}
                              className="p-1.5 rounded-lg bg-emerald-600/90 text-white hover:bg-emerald-500"
                              title="直接放置到画布当题目"
                            >
                              <ImagePlus className="w-3 h-3" />
                            </button>
                            <button
                              onClick={(e) => {
                                e.stopPropagation()
                                void sendToProblemDock(item.assetName, item.caption)
                              }}
                              className="p-1.5 rounded-lg bg-slate-900/75 text-white hover:bg-slate-900"
                              title="放入顶部题干区"
                            >
                              <Pin className="w-3 h-3" />
                            </button>
                            <button
                              onClick={(e) => {
                                e.stopPropagation()
                                setCheckedIds((prev) => prev.filter((x) => x !== item.id))
                                void deleteGalleryItem(item.id)
                              }}
                              className="p-1.5 rounded-lg bg-rose-600/85 text-white hover:bg-rose-600"
                              title="删除图片"
                            >
                              <Trash2 className="w-3 h-3" />
                            </button>
                          </div>
                        </div>

                        <div className="px-2.5 py-2 flex items-center justify-between gap-2 text-[11px]">
                          <span className="truncate font-medium">{item.caption}</span>
                          <span className="opacity-50 font-mono shrink-0">{item.dateKey.slice(5)}</span>
                        </div>
                      </div>
                    )
                  })}
                </div>
              )}
            </div>

            {/* 底部操作栏 */}
            <div
              className="px-5 py-3 border-t flex items-center justify-between text-xs shrink-0"
              style={{ borderColor: 'var(--border-subtle)' }}
            >
              <span className="opacity-60">
                {checkedIds.length > 0
                  ? `已选中 ${checkedIds.length} 张图片，点击右侧按钮添加到 AI 提问`
                  : '点击图片卡片可单选或多选'}
              </span>
              <div className="flex items-center gap-2">
                <button
                  onClick={() => setActiveModal('none')}
                  className="px-3.5 py-1.5 rounded-xl hover:bg-slate-500/10"
                >
                  关闭
                </button>
                <button
                  disabled={checkedIds.length === 0}
                  onClick={() => void placeSelectedToCanvas()}
                  className="flex items-center gap-1.5 px-3.5 py-1.5 rounded-xl bg-emerald-600 text-white font-medium hover:bg-emerald-500 disabled:opacity-40 transition"
                >
                  <ImagePlus className="w-3.5 h-3.5" />
                  <span>放置到画布 ({checkedIds.length})</span>
                </button>
                <button
                  disabled={checkedIds.length === 0}
                  onClick={() => void attachSelectedToChat()}
                  className="flex items-center gap-1.5 px-4 py-1.5 rounded-xl bg-sky-600 text-white font-medium hover:bg-sky-500 disabled:opacity-40 transition"
                >
                  <Send className="w-3.5 h-3.5" />
                  <span>添加到提问 ({checkedIds.length})</span>
                </button>
              </div>
            </div>
          </div>
        </div>
      </div>

      {/* 高清大图灯箱预览 */}
      {previewSrc && (
        <div
          className="fixed inset-0 z-[60] bg-black/80 flex flex-col items-center justify-center p-6"
          onClick={(e) => {
            e.stopPropagation()
            setPreviewSrc(null)
          }}
        >
          <div className="mb-3 text-xs text-white/85 flex items-center gap-3">
            <span>{previewSrc.caption}</span>
            <span className="opacity-60">点击任意空白处关闭</span>
          </div>
          <img
            src={previewSrc.src}
            alt={previewSrc.caption}
            className="max-w-[92vw] max-h-[84vh] rounded-xl shadow-2xl border border-white/15 object-contain"
          />
        </div>
      )}
    </div>
  )
}
