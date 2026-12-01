import React, { Suspense, lazy, useEffect } from 'react'
import {
  Pin,
  BookMarked,
  PanelRightClose,
  PanelRightOpen,
  SlidersHorizontal,
  CircleDot,
  LayoutGrid,
  CalendarDays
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

export const App: React.FC = () => {
  const ready = useAppStore((s) => s.ready)
  const settings = useAppStore((s) => s.settings)
  const activeRecord = useAppStore((s) => s.activeRecord)
  const activeModal = useAppStore((s) => s.activeModal)
  const heatmapOpen = useAppStore((s) => s.heatmapOpen)
  const mentorOpen = useAppStore((s) => s.mentorOpen)
  const alwaysOnTop = useAppStore((s) => s.alwaysOnTop)
  const toast = useAppStore((s) => s.toast)

  const init = useAppStore((s) => s.init)
  const setMentorOpen = useAppStore((s) => s.setMentorOpen)
  const setHeatmapOpen = useAppStore((s) => s.setHeatmapOpen)
  const toggleAlwaysOnTop = useAppStore((s) => s.toggleAlwaysOnTop)
  const setActiveModal = useAppStore((s) => s.setActiveModal)
  const mutateActiveRecord = useAppStore((s) => s.mutateActiveRecord)
  const flushPendingSave = useAppStore((s) => s.flushPendingSave)
  const addProblemImage = useAppStore((s) => s.addProblemImage)
  const handleStreamEvent = useAppStore((s) => s.handleStreamEvent)
  const openRecord = useAppStore((s) => s.openRecord)
  const refreshRecords = useAppStore((s) => s.refreshRecords)
  const refreshGallery = useAppStore((s) => s.refreshGallery)
  const syncOverlaySubject = useAppStore((s) => s.syncOverlaySubject)
  const showToast = useAppStore((s) => s.showToast)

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
    refreshGallery,
    openRecord,
    flushPendingSave,
    showToast
  ])

  // 当科目或科目名称变动时，自动同步悬浮球目标科目并刷新该科目专属图库
  useEffect(() => {
    if (!activeRecord) return
    syncOverlaySubject()
    void refreshGallery()
  }, [activeRecord?.subject, settings.subjects, syncOverlaySubject, refreshGallery])

  // 全局快捷键：Ctrl+K 唤出工具箱，Ctrl+V 剪贴板图片直接贴进题干
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'k') {
        e.preventDefault()
        const cur = useAppStore.getState().activeModal
        setActiveModal(cur === 'command' ? 'none' : 'command')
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

    window.addEventListener('keydown', onKeyDown)
    window.addEventListener('paste', onPaste)
    return () => {
      window.removeEventListener('keydown', onKeyDown)
      window.removeEventListener('paste', onPaste)
    }
  }, [setActiveModal, addProblemImage])

  const isInk = settings.canvas.theme === 'ink'
  const subjects = settings.subjects?.length ? settings.subjects : DEFAULT_SUBJECTS
  const currentSubject = subjects.find((s) => s.id === activeRecord?.subject) || subjects[0]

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

          {activeRecord && (
            <>
              <select
                value={currentSubject.id}
                onChange={(e) => {
                  if (e.target.value === '__manage__') {
                    setActiveModal('settings', 'subjects')
                    return
                  }
                  mutateActiveRecord((r) => ({ ...r, subject: e.target.value as SubjectId }), true)
                }}
                className="text-xs font-medium bg-transparent outline-none cursor-pointer px-1.5 py-0.5 rounded-md hover:bg-slate-500/10"
                style={{ color: currentSubject.color }}
                title="切换当前科目（可在设置中自定义名称与新增科目）"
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
                value={activeRecord.title}
                onChange={(e) => mutateActiveRecord((r) => ({ ...r, title: e.target.value }))}
                className="text-xs bg-transparent outline-none px-1.5 py-0.5 rounded-md hover:bg-slate-500/8 focus:bg-slate-500/10 w-52 sm:w-64 truncate"
                title="点击修改当前演算页标题"
              />
            </>
          )}
        </div>

        <div className="flex items-center gap-1 pr-[136px] app-no-drag">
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

      {/* 主工作区 */}
      <main className="flex-1 flex min-h-0 relative">
        {ready ? (
          <>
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
