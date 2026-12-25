import React, { useEffect, useRef, useState } from 'react'
import {
  SearchCheck,
  Lightbulb,
  Sparkles,
  Send,
  Square,
  Pin,
  Camera,
  Database,
  ChevronDown,
  ChevronRight,
  CheckCircle2,
  Loader2,
  AlertCircle,
  Images,
  ImagePlus,
  Minimize2,
  RotateCw,
  Trash2,
  ListChecks,
  Eraser,
  RefreshCw,
  Search,
  Check,
  X,
  MessageSquarePlus
} from 'lucide-react'
import type { MentorActionMode, ToolEventBadge } from '../../../../shared/types'
import { resolvePenButtons, shouldToggleFloatBallFromSidebar } from '../../../../shared/penButton'
import { useAppStore } from '../../store/useAppStore'
import { startRobustPointerDrag } from '../../utils/pointerDrag'
import { MarkdownMath } from '../Canvas/MarkdownMath'
import { ChatJumpDots } from './ChatJumpDots'

export const MentorSidebar: React.FC = React.memo(() => {
  const activeRecordId = useAppStore((s) => s.activeRecord?.id ?? null)
  const activeRecordSubject = useAppStore((s) => s.activeRecord?.subject)
  const activeRecordTitle = useAppStore((s) => s.activeRecord?.title ?? '')
  const activeRecordMessages = useAppStore((s) => s.activeRecord?.messages)
  const activeRecordProblemImages = useAppStore((s) => s.activeRecord?.problemImages)
  const settings = useAppStore((s) => s.settings)
  const acpStatus = useAppStore((s) => s.acpStatus)
  const mentorOpen = useAppStore((s) => s.mentorOpen)
  const streamingRequestId = useAppStore((s) => s.streamingRequestId)
  const streamingText = useAppStore((s) => s.streamingText)
  const streamingThinking = useAppStore((s) => s.streamingThinking)
  const streamingTools = useAppStore((s) => s.streamingTools)
  const pendingDraftImage = useAppStore((s) => s.pendingDraftImage)
  const pendingAttachments = useAppStore((s) => s.pendingAttachments)
  const composerDraft = useAppStore((s) => s.composerDraft)
  const captureCanvasSnapshot = useAppStore((s) => s.captureCanvasSnapshot)
  const galleryItems = useAppStore((s) => s.galleryItems)

  const sendMentor = useAppStore((s) => s.sendMentor)
  const stopMentor = useAppStore((s) => s.stopMentor)
  const compactCurrentConversation = useAppStore((s) => s.compactCurrentConversation)
  const cleanupInvalidMessages = useAppStore((s) => s.cleanupInvalidMessages)
  const deleteMessages = useAppStore((s) => s.deleteMessages)
  const clearCurrentConversation = useAppStore((s) => s.clearCurrentConversation)
  const regenerateMessage = useAppStore((s) => s.regenerateMessage)
  const setActiveModal = useAppStore((s) => s.setActiveModal)
  const pinCardToCanvas = useAppStore((s) => s.pinCardToCanvas)
  const addProblemImage = useAppStore((s) => s.addProblemImage)
  const addCanvasImage = useAppStore((s) => s.addCanvasImage)
  const setPendingDraftImage = useAppStore((s) => s.setPendingDraftImage)
  const addPendingAttachments = useAppStore((s) => s.addPendingAttachments)
  const removePendingAttachment = useAppStore((s) => s.removePendingAttachment)
  const prepareMentorPrompt = useAppStore((s) => s.prepareMentorPrompt)
  const clearComposerDraft = useAppStore((s) => s.clearComposerDraft)
  const openRecord = useAppStore((s) => s.openRecord)
  const createNewRecord = useAppStore((s) => s.createNewRecord)
  const updateSettings = useAppStore((s) => s.updateSettings)
  const showToast = useAppStore((s) => s.showToast)

  const [input, setInput] = useState('')
  const [pendingMode, setPendingMode] = useState<MentorActionMode>('chat')
  const [expandedThinking, setExpandedThinking] = useState<Record<string, boolean>>({})
  const [compacting, setCompacting] = useState(false)
  const [batchMode, setBatchMode] = useState(false)
  const [selectedMsgIds, setSelectedMsgIds] = useState<string[]>([])
  const [confirmClear, setConfirmClear] = useState(false)
  const [modelPickerOpen, setModelPickerOpen] = useState(false)
  const [modelSearch, setModelSearch] = useState('')
  const [loadingModels, setLoadingModels] = useState(false)
  const [sidebarWidth, setSidebarWidth] = useState(settings.canvas.mentorWidth || 430)
  const [inputHeight, setInputHeight] = useState(112)
  const listRef = useRef<HTMLDivElement>(null)
  const textareaRef = useRef<HTMLTextAreaElement>(null)
  const lastFloatToggleAtRef = useRef(0)
  const suppressContextMenuUntilRef = useRef(0)

  // 接收外部动作（「讲这题」/ 框选画布 / 截屏提问）填入可编辑提示词并自动聚焦
  useEffect(() => {
    if (!composerDraft) return
    setInput(composerDraft.text)
    setPendingMode(composerDraft.mode || 'chat')
    clearComposerDraft()
    requestAnimationFrame(() => {
      const el = textareaRef.current
      if (el) {
        el.focus()
        el.select()
      }
    })
  }, [composerDraft, clearComposerDraft])

  useEffect(() => {
    if (settings.canvas.mentorWidth) {
      setSidebarWidth(settings.canvas.mentorWidth)
    }
  }, [settings.canvas.mentorWidth])

  useEffect(() => {
    if (listRef.current) {
      listRef.current.scrollTop = listRef.current.scrollHeight
    }
  }, [activeRecordMessages?.length, streamingText, streamingThinking, streamingTools.length])

  useEffect(() => {
    setBatchMode(false)
    setSelectedMsgIds([])
    setConfirmClear(false)
  }, [activeRecordId])

  if (!mentorOpen || !activeRecordId) return null
  const messages = activeRecordMessages || []
  const problemImages = activeRecordProblemImages || []

  const isStreaming = Boolean(streamingRequestId)

  const handleCompact = async () => {
    if (compacting || isStreaming) return
    setCompacting(true)
    try {
      await compactCurrentConversation()
    } finally {
      setCompacting(false)
    }
  }

  const toggleSelectMsg = (id: string) => {
    setSelectedMsgIds((prev) => (prev.includes(id) ? prev.filter((x) => x !== id) : [...prev, id]))
  }

  const handleBatchDelete = async () => {
    if (selectedMsgIds.length === 0) return
    await deleteMessages(selectedMsgIds)
    setSelectedMsgIds([])
    setBatchMode(false)
  }

  // 拖拽左侧边栏调宽
  const startWidthResize = (e: React.PointerEvent) => {
    if (e.button !== 0) return
    e.preventDefault()
    const startX = e.clientX
    const startW = sidebarWidth
    let latestW = startW

    startRobustPointerDrag({
      pointerId: e.pointerId,
      captureTarget: e.currentTarget,
      onMove: (ev) => {
        const maxW = Math.min(760, Math.round(window.innerWidth * 0.62))
        latestW = Math.max(340, Math.min(maxW, startW + (startX - ev.clientX)))
        setSidebarWidth(latestW)
      },
      onEnd: () => {
        if (latestW !== settings.canvas.mentorWidth) {
          void updateSettings({
            ...settings,
            canvas: { ...settings.canvas, mentorWidth: latestW }
          })
        }
      }
    })
  }

  // 拖拽输入区顶部调高
  const startInputResize = (e: React.PointerEvent) => {
    if (e.button !== 0) return
    e.preventDefault()
    const startY = e.clientY
    const startH = inputHeight
    startRobustPointerDrag({
      pointerId: e.pointerId,
      captureTarget: e.currentTarget,
      onMove: (ev) => {
        const nextH = Math.max(88, Math.min(300, startH + (startY - ev.clientY)))
        setInputHeight(nextH)
      }
    })
  }

  const handleSend = async (modeOverride?: MentorActionMode, presetText?: string) => {
    const mode = modeOverride ?? pendingMode ?? 'chat'
    const raw = (presetText ?? input).trim()
    const hasImg = pendingAttachments.length > 0 || !!pendingDraftImage
    const text = raw || (hasImg ? '请结合附图清晰讲解并指出关键思路或易错点。' : '')
    if (!text) return
    if (!presetText) {
      setInput('')
      setPendingMode('chat')
    }
    await sendMentor(mode, text)
  }

  const handleTextareaPaste = async (e: React.ClipboardEvent<HTMLTextAreaElement>) => {
    // 1. 优先从浏览器剪贴板直接读取图片文件（支持多图粘贴）
    const items = Array.from(e.clipboardData?.items || [])
    const imgItems = items.filter((it) => it.kind === 'file' && it.type.startsWith('image/'))
    if (imgItems.length > 0) {
      e.preventDefault()
      const loaded: Array<{ dataUrl: string; label: string }> = []
      for (const it of imgItems) {
        const file = it.getAsFile()
        if (!file) continue
        const dataUrl = await new Promise<string | null>((resolve) => {
          const reader = new FileReader()
          reader.onload = () => resolve(typeof reader.result === 'string' ? reader.result : null)
          reader.onerror = () => resolve(null)
          reader.readAsDataURL(file)
        })
        if (dataUrl) loaded.push({ dataUrl, label: '粘贴截图' })
      }
      if (loaded.length > 0) {
        addPendingAttachments(loaded)
        showToast(`已粘贴 ${loaded.length} 张截图到消息栏（可直接提问或点「放置画布」）`)
      }
      return
    }

    // 2. 兜底：若剪贴板无纯文本，通过 Electron 主进程读取系统剪贴板位图（兼容 QQ/微信/系统截图）
    const plainText = e.clipboardData?.getData('text/plain') || ''
    if (!plainText) {
      const imgData = await window.cwk.readClipboardImage()
      if (imgData) {
        e.preventDefault()
        addPendingAttachments([{ dataUrl: imgData, label: '粘贴截图' }])
        showToast('已粘贴截图到消息栏（可直接提问或点「放置画布」）')
      }
    }
  }

  const handleQuickCaptureAsk = async () => {
    if (!captureCanvasSnapshot) {
      showToast('草稿画布尚未就绪，请稍候再试')
      return
    }
    const snap = await captureCanvasSnapshot()
    if (!snap) {
      showToast('当前草稿画布为空，先写两笔或放张题图再截取吧')
      return
    }
    prepareMentorPrompt('chat', '请结合我当前的草稿画面，帮我分析思路或解答：', [
      { dataUrl: snap, label: '当前草稿截图' }
    ])
    showToast('已截取当前草稿并填入消息栏，修改提示词后按 Enter 发送')
  }

  const toggleEngineQuick = async () => {
    const nextEngine = settings.activeEngine === 'api' ? 'acp' : 'api'
    setModelPickerOpen(false)
    await updateSettings({ ...settings, activeEngine: nextEngine })
  }

  const refreshSidebarModels = async () => {
    setLoadingModels(true)
    try {
      const models = await window.cwk.fetchModels(settings, 'api')
      await updateSettings({
        ...settings,
        api: { ...settings.api, availableModels: models }
      })
      showToast(`已刷新 ${models.length} 个可用模型`)
    } catch (err) {
      showToast(`拉取模型失败：${err instanceof Error ? err.message : String(err)}`)
    } finally {
      setLoadingModels(false)
    }
  }

  const switchModelQuick = async (modelId: string) => {
    setModelPickerOpen(false)
    setModelSearch('')
    if (modelId === settings.api.model) return
    await updateSettings({
      ...settings,
      api: { ...settings.api, model: modelId }
    })
    showToast(`已切换模型：${modelId}`)
  }

  const renderToolBadges = (badges?: ToolEventBadge[]) => {
    if (!badges || badges.length === 0) return null
    return (
      <div className="flex flex-col gap-1 my-1.5">
        {badges.map((b) => (
          <div
            key={b.id}
            className="flex items-center gap-1.5 px-2.5 py-1 rounded-lg text-xs border"
            style={{
              backgroundColor: 'var(--bg-canvas)',
              borderColor: 'var(--border-subtle)',
              color: 'var(--text-secondary)'
            }}
          >
            {b.status === 'running' ? (
              <Loader2 className="w-3.5 h-3.5 animate-spin text-sky-500 shrink-0" />
            ) : b.status === 'error' ? (
              <AlertCircle className="w-3.5 h-3.5 text-rose-500 shrink-0" />
            ) : (
              <CheckCircle2 className="w-3.5 h-3.5 text-emerald-500 shrink-0" />
            )}
            <span className="truncate flex-1">{b.summary}</span>
            {b.recordId && (
              <button
                onClick={() => void openRecord(b.recordId!)}
                className="text-sky-600 dark:text-sky-400 hover:underline shrink-0"
              >
                查看
              </button>
            )}
          </div>
        ))}
      </div>
    )
  }

  // 在右侧 AI 导师区域内：鼠标中键 或 数位板「移动画布 (pan)」按键 → 快捷切换悬浮球
  const handleSidebarPointerDownCapture = (e: React.PointerEvent<HTMLElement>) => {
    const bindings = resolvePenButtons(settings.canvas)
    if (!shouldToggleFloatBallFromSidebar(e, bindings)) return
    e.preventDefault()
    e.stopPropagation()
    if (e.button === 2 || (e.buttons & 2) !== 0) {
      suppressContextMenuUntilRef.current = Date.now() + 500
    }
    const now = Date.now()
    if (now - lastFloatToggleAtRef.current < 260) return
    lastFloatToggleAtRef.current = now
    setModelPickerOpen(false)
    void window.cwk.toggleFloatBall()
  }

  const handleSidebarMouseDownCapture = (e: React.MouseEvent<HTMLElement>) => {
    // 阻止 Chromium 默认的中键自动滚屏（autoscroll）图标闪出
    if (e.button === 1) {
      e.preventDefault()
    }
  }

  const handleSidebarAuxClickCapture = (e: React.MouseEvent<HTMLElement>) => {
    if (e.button === 1) {
      e.preventDefault()
      e.stopPropagation()
    }
  }

  const handleSidebarContextMenuCapture = (e: React.MouseEvent<HTMLElement>) => {
    if (Date.now() < suppressContextMenuUntilRef.current) {
      e.preventDefault()
      e.stopPropagation()
    }
  }

  return (
    <aside
      onPointerDownCapture={handleSidebarPointerDownCapture}
      onMouseDownCapture={handleSidebarMouseDownCapture}
      onAuxClickCapture={handleSidebarAuxClickCapture}
      onContextMenuCapture={handleSidebarContextMenuCapture}
      className="relative h-full border-l flex flex-col shrink-0"
      style={{
        width: `${sidebarWidth}px`,
        backgroundColor: 'var(--bg-panel)',
        borderColor: 'var(--border-subtle)',
        color: 'var(--text-primary)'
      }}
    >
      {/* 左侧拖拽调宽手柄 */}
      <div
        onPointerDown={startWidthResize}
        className="absolute left-0 top-0 bottom-0 w-1.5 -translate-x-1/2 cursor-col-resize touch-none z-20 hover:bg-sky-500/40 transition-colors"
        title="左右拖动调整 AI 导师面板宽度"
      />

      {/* 极简导师头部 */}
      <div
        className="relative flex items-center justify-between px-4 py-2.5 border-b text-xs"
        style={{ borderColor: 'var(--border-subtle)' }}
      >
        <div className="flex items-center gap-2 min-w-0">
          <span
            className={`w-2 h-2 rounded-full shrink-0 ${
              settings.activeEngine === 'acp'
                ? acpStatus.connected
                  ? 'bg-emerald-500'
                  : 'bg-amber-400'
                : settings.api.apiKey
                  ? 'bg-emerald-500'
                  : 'bg-slate-400'
            }`}
          />
          <button
            onClick={() => void toggleEngineQuick()}
            className="px-1.5 py-0.5 rounded-md bg-slate-500/12 hover:bg-slate-500/20 text-[11px] font-semibold shrink-0 transition"
            title="点击快速切换 API / ACP 引擎"
          >
            {settings.activeEngine === 'acp' ? 'ACP' : 'API'}
          </button>

          {settings.activeEngine === 'api' ? (
            <button
              onClick={() => {
                const next = !modelPickerOpen
                setModelPickerOpen(next)
                if (next && (!settings.api.availableModels || settings.api.availableModels.length === 0)) {
                  void refreshSidebarModels()
                }
              }}
              className="flex items-center gap-1 font-semibold truncate hover:opacity-80 text-sm min-w-0"
              title="点击快速搜索切换模型"
            >
              <span className="truncate">{settings.api.model || '选择模型'}</span>
              <ChevronDown className="w-3.5 h-3.5 opacity-60 shrink-0" />
            </button>
          ) : (
            <button
              onClick={() => setActiveModal('settings', 'acp')}
              className="font-semibold truncate hover:opacity-80 text-sm"
              title="点击管理 ACP Agent 连接"
            >
              {acpStatus.agentName || acpStatus.profileName || '未连接'}
            </button>
          )}

          {settings.activeEngine === 'api' && settings.api.proxy.enabled && (
            <span className="px-1.5 py-0.5 rounded bg-sky-500/15 text-sky-600 dark:text-sky-300 text-[11px] shrink-0">
              代理
            </span>
          )}
          {settings.embedding.enabled && (
            <span
              className="px-1.5 py-0.5 rounded bg-violet-500/15 text-violet-600 dark:text-violet-300 text-[11px] flex items-center gap-0.5 shrink-0"
              title="向量记忆库已启用"
            >
              <Database className="w-3 h-3" /> 记忆
            </span>
          )}
        </div>

        {/* 导师栏顶部一键搜索切模型浮层 */}
        {modelPickerOpen && settings.activeEngine === 'api' && (() => {
          const allModels = settings.api.availableModels || []
          const filteredModels = modelSearch.trim()
            ? allModels.filter((m) => m.toLowerCase().includes(modelSearch.trim().toLowerCase()))
            : allModels
          return (
            <>
              <div className="fixed inset-0 z-30" onClick={() => setModelPickerOpen(false)} />
              <div
                className="absolute left-3 right-3 top-full mt-1 z-40 rounded-xl border shadow-2xl overflow-hidden"
                style={{
                  backgroundColor: 'var(--bg-elevated)',
                  borderColor: 'var(--border-subtle)',
                  color: 'var(--text-primary)'
                }}
              >
                <div
                  className="flex items-center gap-2 px-3 py-2 border-b"
                  style={{ borderColor: 'var(--border-subtle)' }}
                >
                  <Search className="w-3.5 h-3.5 opacity-50 shrink-0" />
                  <input
                    value={modelSearch}
                    onChange={(e) => setModelSearch(e.target.value)}
                    placeholder={`搜索切换模型（共 ${allModels.length} 个）…`}
                    className="flex-1 bg-transparent text-xs outline-none"
                    autoFocus
                  />
                  <button
                    disabled={loadingModels}
                    onClick={() => void refreshSidebarModels()}
                    className="p-1 rounded-lg hover:bg-slate-500/12 opacity-70 hover:opacity-100"
                    title="重新从接口拉取可用模型"
                  >
                    <RefreshCw className={`w-3.5 h-3.5 ${loadingModels ? 'animate-spin text-sky-500' : ''}`} />
                  </button>
                </div>
                <div className="max-h-64 overflow-y-auto p-1">
                  {loadingModels ? (
                    <div className="py-5 text-center text-xs opacity-60">正在拉取可用模型…</div>
                  ) : filteredModels.length === 0 ? (
                    <div className="py-5 text-center text-xs opacity-55">
                      {allModels.length === 0 ? '暂无模型列表，点击右上角刷新拉取或前往设置配置' : '无匹配模型'}
                    </div>
                  ) : (
                    filteredModels.map((m) => {
                      const active = m === settings.api.model
                      return (
                        <button
                          key={m}
                          onClick={() => void switchModelQuick(m)}
                          className={`w-full flex items-center justify-between gap-2 px-2.5 py-1.5 rounded-lg text-left text-xs font-mono transition ${
                            active
                              ? 'bg-sky-500/15 text-sky-600 dark:text-sky-300 font-semibold'
                              : 'hover:bg-slate-500/10'
                          }`}
                        >
                          <span className="truncate">{m}</span>
                          {active && <Check className="w-3.5 h-3.5 shrink-0" />}
                        </button>
                      )
                    })
                  )}
                </div>
              </div>
            </>
          )
        })()}

        {/* 对话管理快捷图标：开新对话 / 压缩 / 清理无效 / 批量勾选删 / 清空 */}
        <div className="flex items-center gap-0.5 shrink-0">
          <button
            disabled={isStreaming}
            onClick={() => {
              void createNewRecord(activeRecordSubject)
              showToast('已开新对话页（原笔记与对话保留在顶部标签栏）')
            }}
            className="p-1.5 rounded-lg hover:bg-sky-500/15 text-sky-600 dark:text-sky-300 opacity-85 hover:opacity-100 disabled:opacity-25 transition"
            title="开启全新对话页（当前笔记与对话完整保留）"
          >
            <MessageSquarePlus className="w-3.5 h-3.5" />
          </button>
          {messages.length > 0 && (
            <>
              <button
                disabled={isStreaming || compacting || messages.length < 4}
              onClick={() => void handleCompact()}
              className="p-1.5 rounded-lg hover:bg-slate-500/10 opacity-70 hover:opacity-100 disabled:opacity-25 transition"
              title="压缩对话：把较早的多轮聊天浓缩成高密度要点，节省 Token"
            >
              {compacting ? <Loader2 className="w-3.5 h-3.5 animate-spin text-sky-500" /> : <Minimize2 className="w-3.5 h-3.5" />}
            </button>
            <button
              disabled={isStreaming}
              onClick={() => void cleanupInvalidMessages()}
              className="p-1.5 rounded-lg hover:bg-slate-500/10 opacity-70 hover:opacity-100 disabled:opacity-25 transition"
              title="一键清理无效内容（空回复 / 报错中断 / 测试水句）"
            >
              <Eraser className="w-3.5 h-3.5" />
            </button>
            <button
              disabled={isStreaming}
              onClick={() => {
                setBatchMode((b) => !b)
                setSelectedMsgIds([])
              }}
              className={`p-1.5 rounded-lg transition ${
                batchMode
                  ? 'bg-sky-500/18 text-sky-600 dark:text-sky-300'
                  : 'hover:bg-slate-500/10 opacity-70 hover:opacity-100'
              }`}
              title="批量勾选删除多余对话"
            >
              <ListChecks className="w-3.5 h-3.5" />
            </button>
            {confirmClear ? (
              <button
                onClick={() => {
                  setConfirmClear(false)
                  void clearCurrentConversation()
                }}
                onMouseLeave={() => setConfirmClear(false)}
                className="px-2 py-1 rounded-lg bg-rose-600 text-white text-[11px] font-medium"
                title="点击确认清空当前所有对话"
              >
                确认清空
              </button>
            ) : (
              <button
                disabled={isStreaming}
                onClick={() => setConfirmClear(true)}
                className="p-1.5 rounded-lg hover:bg-rose-500/15 hover:text-rose-500 opacity-65 hover:opacity-100 disabled:opacity-25 transition"
                title="清空当前对话（保留画布草稿与题干）"
              >
                <Trash2 className="w-3.5 h-3.5" />
              </button>
            )}
            </>
          )}
        </div>
      </div>

      {/* 批量勾选删除浮动条 */}
      {batchMode && (
        <div
          className="px-3.5 py-2 border-b flex items-center justify-between text-xs bg-sky-500/8"
          style={{ borderColor: 'var(--border-subtle)' }}
        >
          <span>已选中 {selectedMsgIds.length} 条对话</span>
          <div className="flex items-center gap-1.5">
            <button
              onClick={() => {
                setBatchMode(false)
                setSelectedMsgIds([])
              }}
              className="px-2 py-1 rounded-lg hover:bg-slate-500/10"
            >
              取消
            </button>
            <button
              disabled={selectedMsgIds.length === 0}
              onClick={() => void handleBatchDelete()}
              className="px-2.5 py-1 rounded-lg bg-rose-600 text-white font-medium disabled:opacity-40"
            >
              删除所选
            </button>
          </div>
        </div>
      )}

      {/* 三大高频学习快捷动作 */}
      <div
        className="grid grid-cols-3 gap-2 px-3.5 py-2.5 border-b text-xs"
        style={{ borderColor: 'var(--border-subtle)' }}
      >
        <button
          disabled={isStreaming}
          onClick={() =>
            void handleSend(
              'check_careless',
              '请仔细核对我的手写推导过程，帮我抓出最先出现的符号、计算或逻辑马虎错误，先不要直接剧透最终答案。'
            )
          }
          className="flex items-center justify-center gap-1.5 py-2 px-2 rounded-xl bg-amber-500/12 text-amber-700 dark:text-amber-300 hover:bg-amber-500/20 font-medium transition disabled:opacity-45"
          title="自动把题干 + 你的手写草稿发给导师抓马虎"
        >
          <SearchCheck className="w-3.5 h-3.5" />
          <span>帮查马虎</span>
        </button>
        <button
          disabled={isStreaming}
          onClick={() =>
            void handleSend('hint', '我写到这里卡住了，请结合我的草稿只给下一步启发提示。')
          }
          className="flex items-center justify-center gap-1.5 py-2 px-2 rounded-xl bg-sky-500/12 text-sky-700 dark:text-sky-300 hover:bg-sky-500/20 font-medium transition disabled:opacity-45"
          title="结合当前草稿只给一步思路提示"
        >
          <Lightbulb className="w-3.5 h-3.5" />
          <span>给点提示</span>
        </button>
        <button
          disabled={isStreaming}
          onClick={() => void handleQuickCaptureAsk()}
          className="flex items-center justify-center gap-1.5 py-2 px-2 rounded-xl bg-violet-500/12 text-violet-700 dark:text-violet-300 hover:bg-violet-500/20 font-medium transition disabled:opacity-45"
          title="截取当前草稿画布画面，填入消息栏自由编辑提示词后提问"
        >
          <Camera className="w-3.5 h-3.5" />
          <span>截草稿问</span>
        </button>
      </div>

      {/* 对话历史流 + 右侧极简圆点快捷导航 */}
      <div className="flex-1 min-h-0 relative flex">
        <div
          ref={listRef}
          className={`flex-1 overflow-y-auto px-4 ${
            messages.filter((m) => m.role === 'user').length >= 2 ? 'pr-7' : ''
          } py-3.5 space-y-3.5 select-text`}
        >
        {messages.length === 0 && !isStreaming && (
          <div className="h-full flex flex-col items-center justify-center text-center px-6 opacity-60">
            <Sparkles className="w-8 h-8 mb-3 opacity-65" />
            <p className="text-sm font-medium mb-1.5">数位板演算 · AI 随时伴学</p>
            <p className="text-xs leading-relaxed">
              用数位板写完几步点「帮查马虎」，或按 <kbd className="px-1.5 py-0.5 rounded bg-slate-500/15">Alt+S</kbd>{' '}
              截屏问网课难题。
              <br />
              按 <kbd className="px-1.5 py-0.5 rounded bg-slate-500/15">Ctrl+K</kbd> 随时呼出隐藏理科工具与记忆库。
            </p>
          </div>
        )}

        {messages.map((msg, msgIdx) => {
          const isUser = msg.role === 'user'
          const isSystem = msg.role === 'system'
          const showThink = expandedThinking[msg.id]
          const isChecked = selectedMsgIds.includes(msg.id)

          // 解析与当前消息关联的提问附图（用户消息取自身附图；AI 解答自动关联紧邻上一条用户提问附图，兜底取题干图）
          let relatedImageNames: string[] = []
          if (isUser) {
            relatedImageNames = msg.images || []
          } else if (!isSystem) {
            for (let k = msgIdx - 1; k >= 0; k--) {
              const prev = messages[k]
              if (prev.role === 'user') {
                relatedImageNames = prev.images || []
                break
              }
            }
            if (relatedImageNames.length === 0 && problemImages.length > 0) {
              relatedImageNames = problemImages.map((p) => p.assetName)
            }
          }

          const openRelatedFloatingImages = () => {
            if (relatedImageNames.length === 0) return
            void window.cwk.openImageViewer({
              title: `${activeRecordTitle || '提问附图'} · 独立悬浮对照窗`,
              images: relatedImageNames.map((src, i) => ({
                src,
                label: `提问附图 #${i + 1}`
              }))
            })
          }

          return (
            <div
              key={msg.id}
              data-chat-jump-id={isUser ? msg.id : undefined}
              onClick={() => batchMode && toggleSelectMsg(msg.id)}
              className={`group flex items-start gap-2 rounded-2xl transition-shadow ${isUser ? 'flex-row-reverse' : 'flex-row'} ${
                batchMode ? 'cursor-pointer' : ''
              }`}
            >
              {batchMode && (
                <input
                  type="checkbox"
                  checked={isChecked}
                  onChange={() => toggleSelectMsg(msg.id)}
                  onClick={(e) => e.stopPropagation()}
                  className="mt-2.5 w-3.5 h-3.5 accent-sky-600 shrink-0"
                />
              )}

              <div
                className={`max-w-[94%] min-w-0 overflow-hidden rounded-2xl px-3.5 py-2.5 border transition ${
                  isChecked ? 'ring-2 ring-rose-500/60' : ''
                } ${
                  isUser
                    ? 'bg-sky-500/12 border-sky-500/20'
                    : isSystem
                      ? 'border-dashed bg-amber-500/6 border-amber-500/35 w-full max-w-full'
                      : ''
                }`}
                style={
                  !isUser && !isSystem
                    ? {
                        backgroundColor: 'var(--bg-elevated)',
                        borderColor: 'var(--border-subtle)'
                      }
                    : undefined
                }
              >
                {msg.thinking && (
                  <div className="mb-1.5">
                    <button
                      onClick={() =>
                        setExpandedThinking((prev) => ({ ...prev, [msg.id]: !prev[msg.id] }))
                      }
                      className="flex items-center gap-1 text-xs opacity-60 hover:opacity-100"
                    >
                      {showThink ? <ChevronDown className="w-3.5 h-3.5" /> : <ChevronRight className="w-3.5 h-3.5" />}
                      <span>思考过程</span>
                    </button>
                    {showThink && (
                      <div className="mt-1 pl-2.5 border-l-2 border-slate-400/30 text-xs opacity-70 whitespace-pre-wrap">
                        {msg.thinking}
                      </div>
                    )}
                  </div>
                )}

                {renderToolBadges(msg.toolEvents)}

                {isUser ? (
                  <>
                    <div
                      className="whitespace-pre-wrap leading-relaxed"
                      style={{ fontSize: 'var(--ui-font-size, 14px)' }}
                    >
                      {msg.content}
                    </div>
                    {msg.images && msg.images.length > 0 && (
                      <button
                        type="button"
                        onClick={openRelatedFloatingImages}
                        className="mt-1.5 inline-flex items-center gap-1 px-2 py-0.5 rounded-lg text-[11px] bg-sky-500/15 text-sky-700 dark:text-sky-300 hover:bg-sky-500/25 transition"
                        title="在独立置顶悬浮窗口中打开提问附图，方便对照解答观看"
                      >
                        <Images className="w-3 h-3" />
                        <span>附带 {msg.images.length} 张图 · 悬浮看图</span>
                      </button>
                    )}
                  </>
                ) : (
                  <MarkdownMath content={msg.content} />
                )}

                {/* 单条气泡悬停操作：重新生成 / 悬浮看图 / 钉到画布 / 删除此条 */}
                {!batchMode && (
                  <div
                    className="mt-1.5 pt-1 border-t flex items-center justify-end gap-2.5 flex-wrap opacity-0 group-hover:opacity-100 focus-within:opacity-100 transition text-[11px]"
                    style={{ borderColor: 'var(--border-subtle)' }}
                  >
                    {!isSystem && (
                      <button
                        disabled={isStreaming}
                        onClick={() => void regenerateMessage(msg.id)}
                        className="flex items-center gap-1 opacity-75 hover:opacity-100 hover:text-sky-600 dark:hover:text-sky-300 disabled:opacity-30"
                        title={isUser ? '以这句重新发送生成回复' : '重新生成这条回答'}
                      >
                        <RotateCw className="w-3 h-3" />
                        <span>{isUser ? '重试' : '重新生成'}</span>
                      </button>
                    )}
                    {!isSystem && relatedImageNames.length > 0 && (
                      <button
                        type="button"
                        onClick={openRelatedFloatingImages}
                        className="flex items-center gap-1 opacity-80 hover:opacity-100 hover:text-violet-600 dark:hover:text-violet-300"
                        title="弹出独立置顶悬浮窗口查看本次提问附图，方便边看解答边对照"
                      >
                        <Images className="w-3 h-3" />
                        <span>
                          悬浮看图{relatedImageNames.length > 1 ? `(${relatedImageNames.length})` : ''}
                        </span>
                      </button>
                    )}
                    {!isUser && !isSystem && (
                      <button
                        onClick={() => {
                          const firstLine = msg.content
                            .split('\n')
                            .map((l) => l.replace(/^[#>*\-\s`]+/, '').replace(/[*_`]+/g, '').trim())
                            .find((l) => l.length > 0 && !l.startsWith('|'))
                          const cardTitle = firstLine ? firstLine.slice(0, 22) : '导师要点'
                          pinCardToCanvas(cardTitle, msg.content)
                        }}
                        className="flex items-center gap-1 opacity-75 hover:opacity-100 hover:text-sky-600 dark:hover:text-sky-300"
                        title="把这条完整要点/公式钉到画布上对照演算"
                      >
                        <Pin className="w-3 h-3" />
                        <span>钉到画布</span>
                      </button>
                    )}
                    <button
                      disabled={isStreaming}
                      onClick={() => void deleteMessages([msg.id])}
                      className="flex items-center gap-1 opacity-70 hover:opacity-100 hover:text-rose-500 disabled:opacity-30"
                      title="删除这条消息"
                    >
                      <Trash2 className="w-3 h-3" />
                      <span>删除</span>
                    </button>
                  </div>
                )}
              </div>
            </div>
          )
        })}

        {/* 流式输出中的气泡 */}
        {isStreaming && (
          <div className="flex flex-col items-start">
            <div
              className="max-w-[94%] min-w-0 overflow-hidden rounded-2xl px-3.5 py-2.5 border"
              style={{
                backgroundColor: 'var(--bg-elevated)',
                borderColor: 'var(--border-subtle)'
              }}
            >
              {streamingThinking && (
                <div className="mb-1.5 pl-2.5 border-l-2 border-sky-400/40 text-xs opacity-65 whitespace-pre-wrap max-h-32 overflow-y-auto">
                  {streamingThinking}
                </div>
              )}
              {renderToolBadges(streamingTools)}
              {streamingText ? (
                <MarkdownMath content={streamingText} />
              ) : (
                <div className="flex items-center gap-2 opacity-65 py-0.5 text-sm">
                  <Loader2 className="w-4 h-4 animate-spin" />
                  <span>导师思考中...</span>
                </div>
              )}
            </div>
          </div>
        )}
        </div>
        <ChatJumpDots
          items={messages
            .filter((m) => m.role === 'user')
            .map((m) => ({
              id: m.id,
              preview: m.content.replace(/\s+/g, ' ').slice(0, 60)
            }))}
          scrollContainerRef={listRef}
        />
      </div>

      {/* 宽敞舒适的右下角输入区（顶部边线可上下拖动拉高） */}
      <div className="relative border-t px-3.5 pt-2.5 pb-3" style={{ borderColor: 'var(--border-subtle)' }}>
        <div
          onPointerDown={startInputResize}
          className="absolute top-0 left-0 right-0 h-1.5 -translate-y-1/2 cursor-row-resize touch-none hover:bg-sky-500/35 transition-colors"
          title="上下拖动调整输入框高度"
        />

        {pendingDraftImage && (
          <div
            className="mb-2 flex items-center gap-2 px-2.5 py-1.5 rounded-xl border text-xs"
            style={{ backgroundColor: 'var(--bg-elevated)', borderColor: 'var(--border-subtle)' }}
          >
            <img src={pendingDraftImage.dataUrl} alt="" className="w-10 h-8 object-cover rounded" />
            <span className="truncate flex-1 opacity-80">{pendingDraftImage.label}</span>
            <button
              type="button"
              onClick={() => void addCanvasImage(pendingDraftImage.dataUrl, pendingDraftImage.label)}
              className="flex items-center gap-1 px-2 py-0.5 rounded-lg bg-emerald-500/15 text-emerald-700 dark:text-emerald-300 hover:bg-emerald-500/25 font-medium shrink-0"
              title="将此图片放置到画布上当题目对照/圈画"
            >
              <ImagePlus className="w-3 h-3" />
              <span>放置</span>
            </button>
            <button onClick={() => setPendingDraftImage(null)} className="opacity-60 hover:opacity-100">
              <X className="w-3.5 h-3.5" />
            </button>
          </div>
        )}

        {pendingAttachments.length > 0 && (
          <div className="mb-2 flex items-center gap-2 overflow-x-auto pb-1">
            {pendingAttachments.map((att, idx) => (
              <div
                key={idx}
                className="relative shrink-0 rounded-xl border overflow-hidden group flex flex-col"
                style={{ borderColor: 'var(--border-subtle)', backgroundColor: 'var(--bg-elevated)' }}
                title={att.label}
              >
                <div className="relative">
                  <img src={att.dataUrl} alt={att.label} className="w-20 h-12 object-cover block" />
                  <button
                    type="button"
                    onClick={() => removePendingAttachment(idx)}
                    className="absolute top-0.5 right-0.5 p-0.5 rounded-full bg-black/65 text-white opacity-80 hover:opacity-100"
                    title="移除附件"
                  >
                    <X className="w-2.5 h-2.5" />
                  </button>
                </div>
                <button
                  type="button"
                  onClick={() => void addCanvasImage(att.dataUrl, att.label)}
                  className="w-full py-0.5 px-1.5 flex items-center justify-center gap-1 text-[10px] font-medium bg-emerald-500/12 text-emerald-700 dark:text-emerald-300 hover:bg-emerald-500/25 border-t transition"
                  style={{ borderColor: 'var(--border-subtle)' }}
                  title="把这张图片放大放置到画布上当题目"
                >
                  <ImagePlus className="w-2.5 h-2.5" />
                  <span>放置画布</span>
                </button>
              </div>
            ))}
          </div>
        )}

        <div
          className="flex flex-col rounded-2xl border overflow-hidden focus-within:border-sky-500/60 transition-colors"
          style={{
            backgroundColor: 'var(--bg-elevated)',
            borderColor: 'var(--border-subtle)'
          }}
        >
          <textarea
            ref={textareaRef}
            value={input}
            onChange={(e) => setInput(e.target.value)}
            onPaste={(e) => void handleTextareaPaste(e)}
            onKeyDown={(e) => {
              if (e.key === 'Enter' && !e.shiftKey) {
                e.preventDefault()
                if (!isStreaming) void handleSend()
              }
            }}
            style={{
              height: `${inputHeight}px`,
              fontSize: 'var(--ui-font-size, 14px)'
            }}
            placeholder="输入问题，或直接 Ctrl+V 粘贴截图提问…"
            className="w-full resize-none bg-transparent px-3.5 pt-3 pb-1.5 outline-none leading-relaxed"
          />

          <div className="flex items-center justify-between gap-2 px-3 py-2">
            <div className="flex items-center gap-2 min-w-0">
              <button
                type="button"
                onClick={() => setActiveModal('gallery')}
                className="flex items-center gap-1.5 px-2.5 py-1.5 rounded-xl border text-xs font-medium hover:bg-sky-500/10 hover:border-sky-500/40 transition shrink-0"
                style={{ borderColor: 'var(--border-subtle)' }}
                title="打开当前科目的全屏批注图库（按日期分类，不同科目独立隔离）"
              >
                <Images className="w-3.5 h-3.5 text-sky-500" />
                <span>图库</span>
                {galleryItems.length > 0 && (
                  <span className="px-1.5 py-0.2 rounded-full bg-sky-500/15 text-sky-600 dark:text-sky-300 text-[10px] font-semibold">
                    {galleryItems.length}
                  </span>
                )}
              </button>
              {pendingMode !== 'chat' && (
                <span className="inline-flex items-center gap-1 px-2 py-1 rounded-lg text-[11px] font-medium bg-sky-500/15 text-sky-600 dark:text-sky-300 shrink-0">
                  <span>
                    {pendingMode === 'explain'
                      ? '✨ 讲解'
                      : pendingMode === 'check_careless'
                        ? '🔍 查马虎'
                        : '💡 启发提示'}
                  </span>
                  <button
                    type="button"
                    onClick={() => setPendingMode('chat')}
                    className="opacity-60 hover:opacity-100"
                    title="切回普通对话模式"
                  >
                    <X className="w-3 h-3" />
                  </button>
                </span>
              )}
              <span className="text-[11px] opacity-40 select-none hidden sm:inline truncate">
                Enter 发送 · Ctrl+V 贴图
              </span>
            </div>
            {isStreaming ? (
              <button
                onClick={() => void stopMentor()}
                className="flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-rose-500/15 text-rose-600 dark:text-rose-300 hover:bg-rose-500/25 text-xs font-medium"
              >
                <Square className="w-3.5 h-3.5 fill-current" />
                <span>停止</span>
              </button>
            ) : (
              <button
                onClick={() => void handleSend()}
                disabled={!input.trim() && pendingAttachments.length === 0 && !pendingDraftImage}
                className="flex items-center gap-1.5 px-3.5 py-1.5 rounded-xl bg-slate-900 text-white dark:bg-slate-100 dark:text-slate-900 disabled:opacity-35 hover:opacity-90 text-xs font-medium transition"
              >
                <Send className="w-3.5 h-3.5" />
                <span>发送</span>
              </button>
            )}
          </div>
        </div>
      </div>
    </aside>
  )
})
