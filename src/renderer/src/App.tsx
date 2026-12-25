import React, { Suspense, lazy, useEffect, useState } from 'react'
import {
  Pin,
  BookMarked,
  BookOpen,
  PanelRightClose,
  PanelRightOpen,
  SlidersHorizontal,
  CircleDot,
  LayoutGrid,
  CalendarDays,
  Plus,
  X,
  Tag,
  ArrowRightLeft,
  Sliders
} from 'lucide-react'
import { DEFAULT_SUBJECTS, type SubjectId } from '../../shared/types'
import { useAppStore } from './store/useAppStore'
import { InkCanvas } from './components/Canvas/InkCanvas'
import { MentorSidebar } from './components/Mentor/MentorSidebar'
import { ActivityHeatmapPopover } from './components/Heatmap/ActivityHeatmapPopover'

// 隐藏按需弹窗全部懒加载，大幅削减首屏 JS 体积
const CommandPalette = lazy(() =>
  import('./components/CommandPalette/CommandPalette').then((m) => ({ default: m.CommandPalette }))
)
const CircuitToolModal = lazy(() =>
  import('./components/Tools/CircuitToolModal').then((m) => ({ default: m.CircuitToolModal }))
)
const MatrixToolModal = lazy(() =>
  import('./components/Tools/MatrixToolModal').then((m) => ({ default: m.MatrixToolModal }))
)
const CalculusToolModal = lazy(() =>
  import('./components/Tools/CalculusToolModal').then((m) => ({ default: m.CalculusToolModal }))
)
const HistoryMemoryModal = lazy(() =>
  import('./components/Tools/HistoryMemoryModal').then((m) => ({ default: m.HistoryMemoryModal }))
)
const GalleryModal = lazy(() =>
  import('./components/Tools/GalleryModal').then((m) => ({ default: m.GalleryModal }))
)
const StampWorkshopModal = lazy(() =>
  import('./components/Tools/StampWorkshopModal').then((m) => ({ default: m.StampWorkshopModal }))
)
const SettingsModal = lazy(() =>
  import('./components/Tools/SettingsModal').then((m) => ({ default: m.SettingsModal }))
)
const MarkdownReaderPane = lazy(() =>
  import('./components/Reader/MarkdownReaderPane').then((m) => ({ default: m.MarkdownReaderPane }))
)

export const App: React.FC = () => {
  const ready = useAppStore((s) => s.ready)
  const settings = useAppStore((s) => s.settings)
  const records = useAppStore((s) => s.records)
  const activeSubjectId = useAppStore((s) => s.activeSubjectId)
  const openRecordIds = useAppStore((s) => s.openRecordIds)
  const activeRecordId = useAppStore((s) => s.activeRecord?.id ?? null)
  const activeRecordTitle = useAppStore((s) => s.activeRecord?.title ?? '')
  const activeRecordSubject = useAppStore((s) => s.activeRecord?.subject)
  const activeRecordTags = useAppStore((s) => s.activeRecord?.tags)
  const activeModal = useAppStore((s) => s.activeModal)
  const heatmapOpen = useAppStore((s) => s.heatmapOpen)
  const mentorOpen = useAppStore((s) => s.mentorOpen)
  const docReaderOpen = useAppStore((s) => s.docReaderOpen)
  const docReaderMinimized = useAppStore((s) => s.docReaderMinimized)
  const alwaysOnTop = useAppStore((s) => s.alwaysOnTop)
  const toast = useAppStore((s) => s.toast)

  const init = useAppStore((s) => s.init)
  const setMentorOpen = useAppStore((s) => s.setMentorOpen)
  const setDocReaderOpen = useAppStore((s) => s.setDocReaderOpen)
  const setDocReaderMinimized = useAppStore((s) => s.setDocReaderMinimized)
  const openMarkdownFileDialog = useAppStore((s) => s.openMarkdownFileDialog)
  const openDroppedMarkdownFile = useAppStore((s) => s.openDroppedMarkdownFile)
  const setHeatmapOpen = useAppStore((s) => s.setHeatmapOpen)
  const toggleAlwaysOnTop = useAppStore((s) => s.toggleAlwaysOnTop)
  const setActiveModal = useAppStore((s) => s.setActiveModal)
  const mutateActiveRecord = useAppStore((s) => s.mutateActiveRecord)
  const flushPendingSave = useAppStore((s) => s.flushPendingSave)
  const addProblemImage = useAppStore((s) => s.addProblemImage)
  const handleStreamEvent = useAppStore((s) => s.handleStreamEvent)
  const switchSubject = useAppStore((s) => s.switchSubject)
  const openRecord = useAppStore((s) => s.openRecord)
  const closeRecordTab = useAppStore((s) => s.closeRecordTab)
  const createNewRecord = useAppStore((s) => s.createNewRecord)
  const moveRecordToSubject = useAppStore((s) => s.moveRecordToSubject)
  const addRecordTag = useAppStore((s) => s.addRecordTag)
  const removeRecordTag = useAppStore((s) => s.removeRecordTag)
  const refreshRecords = useAppStore((s) => s.refreshRecords)
  const refreshSettings = useAppStore((s) => s.refreshSettings)
  const refreshGallery = useAppStore((s) => s.refreshGallery)
  const syncOverlaySubject = useAppStore((s) => s.syncOverlaySubject)
  const showToast = useAppStore((s) => s.showToast)

  const [addingTag, setAddingTag] = useState(false)
  const [newTagText, setNewTagText] = useState('')
  const [tabContextMenu, setTabContextMenu] = useState<{
    recordId: string
    title: string
    subjectId: SubjectId
    x: number
    y: number
  } | null>(null)

  useEffect(() => {
    if (!tabContextMenu) return
    const close = () => setTabContextMenu(null)
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setTabContextMenu(null)
    }
    window.addEventListener('pointerdown', close)
    window.addEventListener('keydown', onKey)
    window.addEventListener('resize', close)
    return () => {
      window.removeEventListener('pointerdown', close)
      window.removeEventListener('keydown', onKey)
      window.removeEventListener('resize', close)
    }
  }, [tabContextMenu])

  useEffect(() => {
    void init()
  }, [init])

  // 全局字号实时联动
  useEffect(() => {
    const fs = settings.canvas.fontSize || 14
    document.documentElement.style.setProperty('--ui-font-size', `${fs}px`)
    document.documentElement.style.fontSize = `${Math.round(fs * 1.07 + 1)}px`
  }, [settings.canvas.fontSize])

  // 订阅主进程事件：流式回复、全局截屏、ACP 外部修改、图库更新、关窗前同步落盘、快捷键冲突提示
  useEffect(() => {
    const offStream = window.cwk.onMentorStream((ev) => handleStreamEvent(ev))
    const offCap = window.cwk.onCapturedImage((dataUrl) => {
      void addProblemImage(dataUrl, '截屏题图')
    })
    const offExt = window.cwk.onRecordExternalUpdated((recordId) => {
      void refreshRecords()
      if (useAppStore.getState().activeRecord?.id === recordId) {
        void openRecord(recordId)
        showToast('ACP Agent 已更新当前笔记档案')
      }
    })
    const offGal = window.cwk.onGalleryUpdated(() => {
      void refreshSettings()
      void refreshGallery()
    })
    const offFlush = window.cwk.onFlushBeforeQuit(() => {
      void flushPendingSave().finally(() => {
        window.cwk.notifyFlushDone()
      })
    })
    const offShortcutWarn = window.cwk.onShortcutWarning((msg) => {
      showToast(msg)
    })
    return () => {
      offStream()
      offCap()
      offExt()
      offGal()
      offFlush()
      offShortcutWarn()
    }
  }, [
    handleStreamEvent,
    addProblemImage,
    refreshRecords,
    refreshSettings,
    refreshGallery,
    openRecord,
    flushPendingSave,
    showToast
  ])

  // 当科目或科目名称变动时，自动同步悬浮球目标科目并刷新该科目专属图库
  useEffect(() => {
    if (!ready) return
    syncOverlaySubject()
    void refreshGallery(activeSubjectId)
  }, [ready, activeSubjectId, settings.subjects, syncOverlaySubject, refreshGallery])

  // 全局快捷键：Ctrl+K 唤出工具箱，Ctrl+O 打开本地 .md 文档，Ctrl+V 剪贴板图片直接贴进题干
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'k') {
        e.preventDefault()
        const cur = useAppStore.getState().activeModal
        setActiveModal(cur === 'command' ? 'none' : 'command')
      } else if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'o') {
        e.preventDefault()
        void openMarkdownFileDialog()
      } else if (e.key === 'Escape') {
        const cur = useAppStore.getState().activeModal
        if (cur !== 'none') setActiveModal('none')
        if (useAppStore.getState().heatmapOpen) setHeatmapOpen(false)
      }
    }

    const onPaste = async (e: ClipboardEvent) => {
      const target = e.target as HTMLElement | null
      if (target && (target.tagName === 'INPUT' || target.tagName === 'TEXTAREA')) return
      const imgData = await window.cwk.readClipboardImage()
      if (imgData) {
        e.preventDefault()
        await addProblemImage(imgData, '粘贴题图')
      }
    }

    const onWindowDragOver = (e: DragEvent) => {
      if (e.dataTransfer?.types?.includes('Files')) {
        e.preventDefault()
      }
    }

    const onWindowDrop = (e: DragEvent) => {
      const mdFile = Array.from(e.dataTransfer?.files || []).find((f) =>
        /\.(md|markdown|mdx|txt)$/i.test(f.name)
      )
      if (mdFile) {
        e.preventDefault()
        void openDroppedMarkdownFile(mdFile)
      }
    }

    window.addEventListener('keydown', onKeyDown)
    window.addEventListener('paste', onPaste)
    window.addEventListener('dragover', onWindowDragOver)
    window.addEventListener('drop', onWindowDrop)
    return () => {
      window.removeEventListener('keydown', onKeyDown)
      window.removeEventListener('paste', onPaste)
      window.removeEventListener('dragover', onWindowDragOver)
      window.removeEventListener('drop', onWindowDrop)
    }
  }, [setActiveModal, setHeatmapOpen, addProblemImage, openMarkdownFileDialog, openDroppedMarkdownFile])

  const isInk = settings.canvas.theme === 'ink'
  const subjects = settings.subjects?.length ? settings.subjects : DEFAULT_SUBJECTS
  const currentSubject =
    subjects.find((s) => s.id === activeSubjectId) ||
    subjects.find((s) => s.id === activeRecordSubject) ||
    subjects[0]

  return (
    <div
      className={`w-full h-full flex flex-col overflow-hidden ${
        isInk ? 'theme-ink dark' : 'theme-paper'
      }`}
      style={{
        backgroundColor: 'var(--bg-canvas)',
        color: 'var(--text-primary)'
      }}
    >
      {/* 极简无压迫感顶栏 */}
      <header
        className="h-9 px-3 border-b flex items-center justify-between gap-2 shrink-0 app-drag"
        style={{
          backgroundColor: 'var(--bg-panel)',
          borderColor: 'var(--border-subtle)'
        }}
      >
        <div className="flex items-center gap-2 min-w-0 app-no-drag">
          <button
            onClick={() => setActiveModal('settings', 'api')}
            className="p-1.5 rounded-lg hover:bg-slate-500/12 opacity-75 hover:opacity-100 transition"
            title="打开设置中心（API / 代理 / ACP / 向量 / 科目 / 外观）"
          >
            <SlidersHorizontal className="w-3.5 h-3.5" />
          </button>
          <span className="text-xs font-bold tracking-tight opacity-85 select-none">CwK_Mentor</span>
          <span className="opacity-25">/</span>

          {activeRecordId && (
            <>
              <select
                value={currentSubject.id}
                onChange={(e) => {
                  if (e.target.value === '__manage__') {
                    setActiveModal('settings', 'subjects')
                    return
                  }
                  void switchSubject(e.target.value as SubjectId)
                }}
                className="text-xs font-medium bg-transparent outline-none cursor-pointer px-1.5 py-0.5 rounded-md hover:bg-slate-500/10"
                style={{ color: currentSubject.color }}
                title="切换科目专属工作区（各科目独享独立的笔记与草稿；如需改单篇笔记所属科目可在历史记忆库中编辑）"
              >
                {subjects.map((s) => (
                  <option key={s.id} value={s.id} className="text-slate-900">
                    {s.short || s.name}
                  </option>
                ))}
                <option value="__manage__" className="text-slate-500">
                  + 自定义科目…
                </option>
              </select>

              <input
                value={activeRecordTitle}
                onChange={(e) => mutateActiveRecord((r) => ({ ...r, title: e.target.value }))}
                className="text-xs bg-transparent outline-none px-1.5 py-0.5 rounded-md hover:bg-slate-500/8 focus:bg-slate-500/10 w-52 sm:w-64 truncate"
                title="点击修改当前演算页标题"
              />
            </>
          )}
        </div>

        <div className="flex items-center gap-1 pr-[136px] app-no-drag">
          <button
            onClick={() => {
              if (!docReaderOpen) setDocReaderOpen(true)
              else if (docReaderMinimized) setDocReaderMinimized(false)
              else setDocReaderOpen(false)
            }}
            className={`flex items-center gap-1 px-2 py-1 rounded-lg text-[11px] transition ${
              docReaderOpen && !docReaderMinimized
                ? 'bg-sky-500/18 text-sky-600 dark:text-sky-300 font-medium'
                : 'hover:bg-slate-500/10 opacity-75 hover:opacity-100'
            }`}
            title="打开/还原 Obsidian 风格 Markdown 文档阅读器（Ctrl+O 选文件，或直接把 .md 拖进窗口）"
          >
            <BookOpen className="w-3.5 h-3.5" />
            <span>{docReaderOpen && docReaderMinimized ? '还原文档' : '读文档'}</span>
          </button>

          <button
            onClick={() => setActiveModal('command')}
            className="flex items-center gap-1 px-2 py-1 rounded-lg hover:bg-slate-500/10 text-[11px] opacity-75 hover:opacity-100"
            title="打开工具箱（含功能详细介绍）"
          >
            <LayoutGrid className="w-3.5 h-3.5" />
            <span>工具箱</span>
          </button>

          <button
            onClick={() => void window.cwk.toggleFloatBall()}
            className="flex items-center gap-1 px-2 py-1 rounded-lg hover:bg-sky-500/12 text-[11px] text-sky-600 dark:text-sky-300 font-medium"
            title={`缩成桌面悬浮球（全局快捷键 ${settings.canvas.floatBallShortcut || 'Alt+M'}；中键悬浮球恢复主窗）`}
          >
            <CircleDot className="w-3.5 h-3.5" />
            <span>悬浮球</span>
          </button>

          <button
            onClick={() => setHeatmapOpen(!heatmapOpen)}
            className={`p-1.5 rounded-lg transition ${
              heatmapOpen
                ? 'bg-emerald-500/18 text-emerald-600 dark:text-emerald-300'
                : 'hover:bg-slate-500/10 opacity-70 hover:opacity-100'
            }`}
            title="每日分科学习热力图"
          >
            <CalendarDays className="w-3.5 h-3.5" />
          </button>

          <button
            onClick={() => setActiveModal('history')}
            className="p-1.5 rounded-lg hover:bg-slate-500/10 opacity-70 hover:opacity-100"
            title="历史记忆库 & 错题重做"
          >
            <BookMarked className="w-3.5 h-3.5" />
          </button>

          <button
            onClick={() => void toggleAlwaysOnTop()}
            className={`p-1.5 rounded-lg transition ${
              alwaysOnTop
                ? 'bg-sky-500/18 text-sky-600 dark:text-sky-300'
                : 'hover:bg-slate-500/10 opacity-70 hover:opacity-100'
            }`}
            title={alwaysOnTop ? '取消窗口置顶' : '窗口置顶（边看网课边演草）'}
          >
            <Pin className="w-3.5 h-3.5" />
          </button>

          <button
            onClick={() => setMentorOpen(!mentorOpen)}
            className="p-1.5 rounded-lg hover:bg-slate-500/10 opacity-70 hover:opacity-100"
            title={mentorOpen ? '收起 AI 导师栏进入纯净白板' : '展开 AI 导师栏'}
          >
            {mentorOpen ? <PanelRightClose className="w-3.5 h-3.5" /> : <PanelRightOpen className="w-3.5 h-3.5" />}
          </button>
        </div>
      </header>

      {/* 笔记标签栏：左侧多篇笔记自由切换 + 新建笔记；右侧当前笔记 #知识标签 快捷区 */}
      {ready && (
        <div
          className="h-8 px-2 border-b flex items-center justify-between gap-2 shrink-0 select-none"
          style={{
            backgroundColor: 'var(--bg-canvas)',
            borderColor: 'var(--border-subtle)'
          }}
        >
          {/* 左侧：已打开笔记多标签页 */}
          <div className="flex items-center gap-1 min-w-0 flex-1 overflow-x-auto h-full py-1">
            {openRecordIds.map((rid) => {
              const isAct = activeRecordId === rid
              const summary = records.find((r) => r.id === rid)
              const tabTitle = isAct
                ? activeRecordTitle || '未命名笔记'
                : summary?.title || '未命名笔记'
              const tabSubjId = isAct ? activeRecordSubject : summary?.subject
              const tabSubj = subjects.find((s) => s.id === tabSubjId) || subjects[0]
              return (
                <div
                  key={rid}
                  onClick={() => {
                    if (!isAct) void openRecord(rid)
                  }}
                  onContextMenu={(e) => {
                    e.preventDefault()
                    e.stopPropagation()
                    const menuW = 228
                    const menuH = Math.min(360, 120 + subjects.length * 32)
                    const x = Math.max(8, Math.min(e.clientX, window.innerWidth - menuW - 8))
                    const y = Math.max(8, Math.min(e.clientY, window.innerHeight - menuH - 8))
                    setTabContextMenu({
                      recordId: rid,
                      title: tabTitle,
                      subjectId: tabSubj.id,
                      x,
                      y
                    })
                  }}
                  className={`group flex items-center gap-1.5 h-6 pl-2.5 pr-1.5 rounded-lg border text-[11px] cursor-pointer transition shrink-0 max-w-[190px] ${
                    isAct ? 'font-semibold shadow-xs' : 'opacity-65 hover:opacity-100 border-transparent hover:bg-slate-500/8'
                  }`}
                  style={
                    isAct
                      ? {
                          backgroundColor: 'var(--bg-elevated)',
                          borderColor: 'var(--border-subtle)',
                          color: 'var(--text-primary)'
                        }
                      : undefined
                  }
                  title={`[${tabSubj.name}] ${tabTitle}（右键可转移到其他科目）`}
                >
                  <span
                    className="w-2 h-2 rounded-full shrink-0"
                    style={{ backgroundColor: tabSubj.color }}
                  />
                  <span className="truncate">{tabTitle}</span>
                  {openRecordIds.length > 1 && (
                    <button
                      type="button"
                      onClick={(e) => {
                        e.stopPropagation()
                        void closeRecordTab(rid)
                      }}
                      className="p-0.5 rounded hover:bg-rose-500/15 hover:text-rose-500 opacity-35 group-hover:opacity-100 transition shrink-0"
                      title="关闭此笔记标签（不会删除历史档案）"
                    >
                      <X className="w-2.5 h-2.5" />
                    </button>
                  )}
                </div>
              )
            })}
            <button
              type="button"
              onClick={() => void createNewRecord(currentSubject.id)}
              className="flex items-center gap-0.5 h-6 px-2 rounded-lg text-[11px] opacity-65 hover:opacity-100 hover:bg-slate-500/10 transition shrink-0"
              title={`在「${currentSubject.short || currentSubject.name}」下新建空白笔记标签页`}
            >
              <Plus className="w-3.5 h-3.5" />
              <span>新笔记</span>
            </button>
          </div>

          {/* 右侧：当前笔记 #知识标签 快捷编辑 */}
          {activeRecordId && (
            <div className="flex items-center gap-1 shrink-0 max-w-[42%] overflow-x-auto">
              <Tag className="w-3 h-3 opacity-45 shrink-0" />
              {(activeRecordTags || []).map((tag) => (
                <span
                  key={tag}
                  className="group inline-flex items-center gap-0.5 h-5 px-1.5 rounded-md text-[10px] bg-sky-500/12 text-sky-600 dark:text-sky-300 shrink-0"
                >
                  <span>#{tag}</span>
                  <button
                    type="button"
                    onClick={() => removeRecordTag(tag)}
                    className="opacity-45 hover:opacity-100 hover:text-rose-500"
                    title={`移除标签 #${tag}`}
                  >
                    <X className="w-2.5 h-2.5" />
                  </button>
                </span>
              ))}
              {addingTag ? (
                <input
                  autoFocus
                  value={newTagText}
                  onChange={(e) => setNewTagText(e.target.value)}
                  onBlur={() => {
                    if (newTagText.trim()) addRecordTag(newTagText)
                    setNewTagText('')
                    setAddingTag(false)
                  }}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter') {
                      if (newTagText.trim()) addRecordTag(newTagText)
                      setNewTagText('')
                      setAddingTag(false)
                    } else if (e.key === 'Escape') {
                      setNewTagText('')
                      setAddingTag(false)
                    }
                  }}
                  placeholder="标签回车..."
                  maxLength={20}
                  className="w-20 h-5 px-1.5 rounded-md text-[10px] border border-sky-400/70 bg-transparent outline-none"
                />
              ) : (
                <button
                  type="button"
                  onClick={() => setAddingTag(true)}
                  className="inline-flex items-center gap-0.5 h-5 px-1.5 rounded-md text-[10px] opacity-55 hover:opacity-100 hover:bg-slate-500/10 transition shrink-0"
                  title="为当前笔记添加 #知识标签"
                >
                  <Plus className="w-2.5 h-2.5" />
                  <span>标签</span>
                </button>
              )}
            </div>
          )}
        </div>
      )}

      {/* 主工作区 */}
      <main className="flex-1 flex min-h-0 relative">
        {ready ? (
          <>
            {docReaderOpen && (
              <Suspense fallback={null}>
                <MarkdownReaderPane />
              </Suspense>
            )}
            <InkCanvas />
            <MentorSidebar />
          </>
        ) : (
          <div className="flex-1 flex items-center justify-center text-xs opacity-60">
            正在载入 CwK_Mentor 本地记忆库…
          </div>
        )}
      </main>

      {/* 顶栏分科学习热力图下拉面板 */}
      <ActivityHeatmapPopover />

      {/* 懒加载按需弹出层 */}
      {activeModal !== 'none' && (
        <Suspense fallback={null}>
          {activeModal === 'command' && <CommandPalette />}
          {activeModal === 'circuits' && <CircuitToolModal />}
          {activeModal === 'matrix' && <MatrixToolModal />}
          {activeModal === 'calculus' && <CalculusToolModal />}
          {activeModal === 'history' && <HistoryMemoryModal />}
          {activeModal === 'gallery' && <GalleryModal />}
          {activeModal === 'stamp_workshop' && <StampWorkshopModal />}
          {activeModal === 'settings' && <SettingsModal />}
        </Suspense>
      )}

      {/* 笔记本标签右键菜单：快速转移到其他科目 */}
      {tabContextMenu && (
        <div
          onPointerDown={(e) => e.stopPropagation()}
          onContextMenu={(e) => e.preventDefault()}
          className="fixed z-[70] w-56 rounded-xl border shadow-xl backdrop-blur-md py-1.5 text-xs select-none"
          style={{
            left: tabContextMenu.x,
            top: tabContextMenu.y,
            backgroundColor: 'var(--bg-elevated)',
            borderColor: 'var(--border-subtle)',
            color: 'var(--text-primary)'
          }}
        >
          <div
            className="px-3 py-1.5 border-b mb-1"
            style={{ borderColor: 'var(--border-subtle)' }}
          >
            <div className="text-[11px] font-semibold truncate" title={tabContextMenu.title}>
              {tabContextMenu.title}
            </div>
            <div className="text-[10px] opacity-55 flex items-center gap-1 mt-0.5">
              <ArrowRightLeft className="w-3 h-3" />
              <span>转移此笔记本到其他科目</span>
            </div>
          </div>

          <div className="max-h-56 overflow-y-auto px-1 space-y-0.5">
            {subjects
              .filter((s) => s.id !== tabContextMenu.subjectId)
              .map((s) => (
                <button
                  key={s.id}
                  type="button"
                  onClick={() => {
                    const targetRid = tabContextMenu.recordId
                    setTabContextMenu(null)
                    void moveRecordToSubject(targetRid, s.id)
                  }}
                  className="w-full flex items-center gap-2 px-2.5 py-1.5 rounded-lg text-left hover:bg-sky-500/12 transition"
                >
                  <span
                    className="w-2.5 h-2.5 rounded-full shrink-0"
                    style={{ backgroundColor: s.color }}
                  />
                  <span className="truncate flex-1">{s.name}</span>
                  <span className="text-[10px] opacity-45">移入</span>
                </button>
              ))}
          </div>

          <div
            className="mt-1 pt-1 px-1 border-t space-y-0.5"
            style={{ borderColor: 'var(--border-subtle)' }}
          >
            <button
              type="button"
              onClick={async () => {
                const targetRid = tabContextMenu.recordId
                setTabContextMenu(null)
                if (activeRecordId !== targetRid) {
                  await openRecord(targetRid)
                }
                setActiveModal('history')
              }}
              className="w-full flex items-center gap-2 px-2.5 py-1.5 rounded-lg text-left opacity-80 hover:opacity-100 hover:bg-slate-500/10 transition"
            >
              <Sliders className="w-3.5 h-3.5 opacity-70" />
              <span>在历史记忆库中管理</span>
            </button>
            {openRecordIds.length > 1 && (
              <button
                type="button"
                onClick={() => {
                  const targetRid = tabContextMenu.recordId
                  setTabContextMenu(null)
                  void closeRecordTab(targetRid)
                }}
                className="w-full flex items-center gap-2 px-2.5 py-1.5 rounded-lg text-left text-rose-500 hover:bg-rose-500/12 transition"
              >
                <X className="w-3.5 h-3.5" />
                <span>关闭此标签页</span>
              </button>
            )}
          </div>
        </div>
      )}

      {/* 轻提示 Toast */}
      {toast && (
        <div
          className="fixed top-12 left-1/2 -translate-x-1/2 z-[60] px-3.5 py-1.5 rounded-full text-xs border shadow-lg backdrop-blur-md pointer-events-none"
          style={{
            backgroundColor: 'var(--bg-elevated)',
            borderColor: 'var(--border-subtle)',
            color: 'var(--text-primary)'
          }}
        >
          {toast}
        </div>
      )}
    </div>
  )
}
