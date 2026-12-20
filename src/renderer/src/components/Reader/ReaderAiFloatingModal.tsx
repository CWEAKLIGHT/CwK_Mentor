import React, { useEffect, useMemo, useRef, useState } from 'react'
import {
  Sparkles,
  X,
  Send,
  Square,
  Trash2,
  Pin,
  Copy,
  Check,
  BookmarkPlus,
  GripHorizontal,
  ChevronDown,
  ChevronRight,
  Minimize2,
  SlidersHorizontal,
  Plus,
  Image as ImageIcon,
  MessageSquarePlus,
  History
} from 'lucide-react'
import { MarkdownMath } from '../Canvas/MarkdownMath'
import { ChatJumpDots } from '../Mentor/ChatJumpDots'

export interface ReaderAiImageAttachment {
  dataUrl: string
  label: string
}

export interface ReaderAiChatMessage {
  id: string
  role: 'user' | 'assistant'
  content: string
  thinking?: string
  quote?: string
  images?: ReaderAiImageAttachment[]
  error?: boolean
}

interface ReaderAiSession {
  id: string
  title: string
  docName: string
  updatedAt: number
  messages: ReaderAiChatMessage[]
}

export interface PendingReaderAsk {
  id: number
  selection?: string
  images?: ReaderAiImageAttachment[]
  prompt?: string
  /** true: 立即发送；false: 挂好引用/截图后停在输入框，方便用户输入自定义提示词再发 */
  autoSend?: boolean
}

interface ReaderAiFloatingModalProps {
  open: boolean
  docName: string
  docContent: string
  pendingAsk: PendingReaderAsk | null
  onClose: () => void
  onPinToCanvas: (title: string, markdown: string) => void
  onSaveAsNote?: (quote: string, noteText: string) => void
}

const CUSTOM_SYSTEM_PROMPT_KEY = 'cwk_reader_ai_custom_prompt_v1'
const QUICK_PROMPTS_KEY = 'cwk_reader_ai_quick_prompts_v1'
const SESSIONS_KEY = 'cwk_reader_ai_sessions_v1'

const DEFAULT_QUICK_PROMPTS = [
  '看看我图中手写推导对不对，错在哪一步？',
  '用最通俗的例子讲清楚这段重点和易错坑',
  '结合这段内容给我出 2 道期末真题风格自测题'
]

function loadCustomPrompt(): string {
  try {
    return localStorage.getItem(CUSTOM_SYSTEM_PROMPT_KEY) || ''
  } catch {
    return ''
  }
}

function loadQuickPrompts(): string[] {
  try {
    const raw = localStorage.getItem(QUICK_PROMPTS_KEY)
    if (!raw) return DEFAULT_QUICK_PROMPTS
    const parsed = JSON.parse(raw)
    if (Array.isArray(parsed) && parsed.length > 0) {
      return parsed.filter((x): x is string => typeof x === 'string' && x.trim().length > 0)
    }
  } catch {}
  return DEFAULT_QUICK_PROMPTS
}

function loadSavedSessions(): ReaderAiSession[] {
  try {
    const raw = localStorage.getItem(SESSIONS_KEY)
    if (!raw) return []
    const parsed = JSON.parse(raw)
    if (!Array.isArray(parsed)) return []
    return parsed.filter(
      (s): s is ReaderAiSession =>
        Boolean(s && typeof s.id === 'string' && Array.isArray(s.messages))
    )
  } catch {
    return []
  }
}

function persistSessions(sessions: ReaderAiSession[]): void {
  try {
    // 持久化时去掉过大的 base64 图片避免撑爆 localStorage 配额，文字完整保留
    const compact = sessions.slice(0, 24).map((s) => ({
      ...s,
      messages: s.messages.map((m) => ({
        ...m,
        images: undefined
      }))
    }))
    localStorage.setItem(SESSIONS_KEY, JSON.stringify(compact))
  } catch {}
}

function createEmptySession(docName: string): ReaderAiSession {
  return {
    id: `rsess_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
    title: '新对话',
    docName,
    updatedAt: Date.now(),
    messages: []
  }
}

export const ReaderAiFloatingModal: React.FC<ReaderAiFloatingModalProps> = ({
  open,
  docName,
  docContent,
  pendingAsk,
  onClose,
  onPinToCanvas,
  onSaveAsNote
}) => {
  const [sessions, setSessions] = useState<ReaderAiSession[]>(() => {
    const saved = loadSavedSessions()
    return saved.length > 0 ? saved : [createEmptySession(docName)]
  })
  const [activeSessionId, setActiveSessionId] = useState<string>(() => {
    const saved = loadSavedSessions()
    return saved[0]?.id || ''
  })
  const [historyOpen, setHistoryOpen] = useState(false)

  // 确保 activeSessionId 始终指向有效会话
  const activeSession = useMemo(() => {
    return sessions.find((s) => s.id === activeSessionId) || sessions[0]
  }, [sessions, activeSessionId])

  const messages = activeSession?.messages || []

  const [input, setInput] = useState('')
  const [activeSelection, setActiveSelection] = useState<string>('')
  const [pendingImages, setPendingImages] = useState<ReaderAiImageAttachment[]>([])
  const [customSystemPrompt, setCustomSystemPrompt] = useState<string>(loadCustomPrompt)
  const [quickPrompts, setQuickPrompts] = useState<string[]>(loadQuickPrompts)
  const [promptPanelOpen, setPromptPanelOpen] = useState(false)
  const [newQuickPrompt, setNewQuickPrompt] = useState('')

  const [streamingReqId, setStreamingReqId] = useState<string | null>(null)
  const [streamText, setStreamText] = useState('')
  const [streamThinking, setStreamThinking] = useState('')
  const [copiedId, setCopiedId] = useState<string | null>(null)
  const [collapsed, setCollapsed] = useState(false)
  const [showThinkingIds, setShowThinkingIds] = useState<Record<string, boolean>>({})

  // 可拖拽位置 + 可调大小
  const [pos, setPos] = useState<{ x: number; y: number }>(() => ({
    x: Math.max(24, window.innerWidth - 520),
    y: 72
  }))
  const [size, setSize] = useState<{ w: number; h: number }>({ w: 492, h: 565 })

  const activeReqRef = useRef<string | null>(null)
  const activeReqSessionIdRef = useRef<string>('')
  const streamTextRef = useRef('')
  const streamThinkingRef = useRef('')
  const lastAskNonceRef = useRef<number>(0)
  const listRef = useRef<HTMLDivElement | null>(null)
  const inputRef = useRef<HTMLTextAreaElement | null>(null)
  const activeSessionRef = useRef<ReaderAiSession | undefined>(activeSession)
  activeSessionRef.current = activeSession

  useEffect(() => {
    if (activeSession && activeSession.id !== activeSessionId) {
      setActiveSessionId(activeSession.id)
    }
  }, [activeSession, activeSessionId])

  // 持久化会话、自定义提示词与快捷提问词
  useEffect(() => {
    const nonEmpty = sessions.filter((s) => s.messages.length > 0)
    persistSessions(nonEmpty)
  }, [sessions])

  useEffect(() => {
    try {
      localStorage.setItem(CUSTOM_SYSTEM_PROMPT_KEY, customSystemPrompt)
    } catch {}
  }, [customSystemPrompt])

  useEffect(() => {
    try {
      localStorage.setItem(QUICK_PROMPTS_KEY, JSON.stringify(quickPrompts))
    } catch {}
  }, [quickPrompts])

  const appendMessageToSession = (sessionId: string, msg: ReaderAiChatMessage) => {
    setSessions((prev) =>
      prev.map((s) => {
        if (s.id !== sessionId) return s
        const nextMsgs = [...s.messages, msg]
        const firstUser = nextMsgs.find((m) => m.role === 'user')
        const autoTitle =
          s.title === '新对话' && firstUser
            ? firstUser.content.replace(/\s+/g, ' ').slice(0, 22)
            : s.title
        return {
          ...s,
          title: autoTitle || '新对话',
          docName: docName || s.docName,
          updatedAt: Date.now(),
          messages: nextMsgs
        }
      })
    )
  }

  // 订阅独立悬浮问答流事件
  useEffect(() => {
    const off = window.cwk.onReaderAiStream((ev) => {
      if (!activeReqRef.current || ev.requestId !== activeReqRef.current) return
      const targetSessId = activeReqSessionIdRef.current

      if (ev.type === 'start') {
        streamTextRef.current = ''
        streamThinkingRef.current = ''
        setStreamText('')
        setStreamThinking('')
      } else if (ev.type === 'thinking' && ev.text) {
        streamThinkingRef.current += ev.text
        setStreamThinking(streamThinkingRef.current)
      } else if (ev.type === 'delta' && ev.text) {
        streamTextRef.current += ev.text
        setStreamText(streamTextRef.current)
      } else if (ev.type === 'done') {
        const finalContent = streamTextRef.current.trim()
        const finalThinking = streamThinkingRef.current.trim()
        if (finalContent && targetSessId) {
          appendMessageToSession(targetSessId, {
            id: `ai_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
            role: 'assistant',
            content: finalContent,
            thinking: finalThinking || undefined
          })
        }
        activeReqRef.current = null
        activeReqSessionIdRef.current = ''
        setStreamingReqId(null)
        setStreamText('')
        setStreamThinking('')
      } else if (ev.type === 'error') {
        if (targetSessId) {
          appendMessageToSession(targetSessId, {
            id: `err_${Date.now()}`,
            role: 'assistant',
            content: `⚠️ ${ev.error || 'AI 导师请求失败，请检查设置中的 API 配置'}`,
            error: true
          })
        }
        activeReqRef.current = null
        activeReqSessionIdRef.current = ''
        setStreamingReqId(null)
        setStreamText('')
        setStreamThinking('')
      }
    })
    return off
  }, [])

  // 自动滚动到底部
  useEffect(() => {
    const el = listRef.current
    if (!el) return
    el.scrollTop = el.scrollHeight
  }, [messages.length, streamText, streamThinking, activeSessionId])

  const handleStop = () => {
    if (activeReqRef.current) {
      void window.cwk.stopReaderAi(activeReqRef.current)
    }
  }

  const startNewSession = () => {
    handleStop()
    const fresh = createEmptySession(docName)
    setSessions((prev) => [fresh, ...prev.filter((s) => s.messages.length > 0)].slice(0, 24))
    setActiveSessionId(fresh.id)
    setActiveSelection('')
    setPendingImages([])
    setInput('')
    setHistoryOpen(false)
    setCollapsed(false)
    setTimeout(() => inputRef.current?.focus(), 40)
  }

  const sendQuestion = async (
    userPrompt: string,
    overrides?: { selection?: string; images?: ReaderAiImageAttachment[] }
  ) => {
    const trimmed = userPrompt.trim()
    const imgs = overrides?.images !== undefined ? overrides.images : pendingImages
    if (!trimmed && imgs.length === 0) return

    if (activeReqRef.current) {
      await window.cwk.stopReaderAi(activeReqRef.current)
      activeReqRef.current = null
    }

    let curSess = activeSessionRef.current
    if (!curSess) {
      curSess = createEmptySession(docName)
      setSessions([curSess])
      setActiveSessionId(curSess.id)
    }

    const sel = overrides?.selection !== undefined ? overrides.selection : activeSelection
    const actualPrompt = trimmed || '请结合这张截图（包含原文与我的手写内容）帮我检查并讲解。'
    const userMsg: ReaderAiChatMessage = {
      id: `u_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
      role: 'user',
      content: actualPrompt,
      quote: sel || undefined,
      images: imgs.length > 0 ? imgs : undefined
    }

    const historyForApi = [...curSess.messages.filter((m) => !m.error), userMsg].map((m) => ({
      role: m.role,
      content: m.quote ? `【引用片段】\n${m.quote}\n\n${m.content}` : m.content,
      images: m.images
    }))

    appendMessageToSession(curSess.id, userMsg)
    setInput('')
    setPendingImages([])
    setHistoryOpen(false)
    setCollapsed(false)

    const reqId = `reader_ai_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`
    activeReqRef.current = reqId
    activeReqSessionIdRef.current = curSess.id
    streamTextRef.current = ''
    streamThinkingRef.current = ''
    setStreamingReqId(reqId)
    setStreamText('')
    setStreamThinking('')

    await window.cwk.askReaderAi({
      requestId: reqId,
      docName,
      docContext: docContent.slice(0, 3500),
      selection: sel || undefined,
      customPrompt: customSystemPrompt.trim() || undefined,
      messages: historyForApi
    })
  }

  // 响应外部「划选文字 / 框选手写截图 -> 问导师」
  useEffect(() => {
    if (!open || !pendingAsk || pendingAsk.id === lastAskNonceRef.current) return
    lastAskNonceRef.current = pendingAsk.id
    setCollapsed(false)
    setHistoryOpen(false)

    if (pendingAsk.selection !== undefined) {
      setActiveSelection(pendingAsk.selection)
    }
    if (pendingAsk.images && pendingAsk.images.length > 0) {
      setPendingImages(pendingAsk.images)
    }

    if (pendingAsk.autoSend && pendingAsk.prompt) {
      void sendQuestion(pendingAsk.prompt, {
        selection: pendingAsk.selection,
        images: pendingAsk.images || []
      })
    } else {
      if (pendingAsk.prompt) {
        setInput(pendingAsk.prompt)
      }
      setTimeout(() => inputRef.current?.focus(), 60)
    }
  }, [open, pendingAsk])

  const jumpItems = useMemo(
    () =>
      messages
        .filter((m) => m.role === 'user')
        .map((m) => ({
          id: m.id,
          preview: m.content.replace(/\s+/g, ' ').slice(0, 60)
        })),
    [messages]
  )

  if (!open) return null

  const handlePasteInInput = async (e: React.ClipboardEvent<HTMLTextAreaElement>) => {
    const dataUrl = await window.cwk.readClipboardImage()
    if (dataUrl) {
      e.preventDefault()
      setPendingImages((prev) => [...prev.slice(-3), { dataUrl, label: '粘贴截图' }])
    }
  }

  const startDrag = (e: React.PointerEvent<HTMLDivElement>) => {
    if (e.button !== 0) return
    const target = e.target as HTMLElement
    if (target.closest('button')) return
    e.preventDefault()
    const sx = e.clientX
    const sy = e.clientY
    const ox = pos.x
    const oy = pos.y
    const onMove = (ev: PointerEvent) => {
      const nx = Math.max(8, Math.min(window.innerWidth - 180, ox + (ev.clientX - sx)))
      const ny = Math.max(40, Math.min(window.innerHeight - 60, oy + (ev.clientY - sy)))
      setPos({ x: nx, y: ny })
    }
    const onUp = () => {
      window.removeEventListener('pointermove', onMove)
      window.removeEventListener('pointerup', onUp)
    }
    window.addEventListener('pointermove', onMove)
    window.addEventListener('pointerup', onUp)
  }

  const startResize = (e: React.PointerEvent<HTMLDivElement>) => {
    if (e.button !== 0) return
    e.preventDefault()
    e.stopPropagation()
    const sx = e.clientX
    const sy = e.clientY
    const ow = size.w
    const oh = size.h
    const onMove = (ev: PointerEvent) => {
      setSize({
        w: Math.max(360, Math.min(window.innerWidth - pos.x - 12, ow + (ev.clientX - sx))),
        h: Math.max(300, Math.min(window.innerHeight - pos.y - 12, oh + (ev.clientY - sy)))
      })
    }
    const onUp = () => {
      window.removeEventListener('pointermove', onMove)
      window.removeEventListener('pointerup', onUp)
    }
    window.addEventListener('pointermove', onMove)
    window.addEventListener('pointerup', onUp)
  }

  const handleCopy = (id: string, content: string) => {
    void navigator.clipboard?.writeText(content).then(() => {
      setCopiedId(id)
      setTimeout(() => setCopiedId(null), 1500)
    })
  }

  const addQuickPromptItem = () => {
    const text = newQuickPrompt.trim()
    if (!text) return
    if (!quickPrompts.includes(text)) {
      setQuickPrompts((prev) => [text, ...prev].slice(0, 10))
    }
    setNewQuickPrompt('')
  }

  const savedHistoryCount = sessions.filter((s) => s.messages.length > 0).length

  return (
    <div
      className="fixed z-[65] flex flex-col rounded-2xl border shadow-2xl backdrop-blur-xl overflow-hidden"
      style={{
        left: `${pos.x}px`,
        top: `${pos.y}px`,
        width: collapsed ? '300px' : `${size.w}px`,
        height: collapsed ? '42px' : `${size.h}px`,
        backgroundColor: 'var(--bg-elevated)',
        borderColor: 'var(--border-subtle)',
        color: 'var(--text-primary)'
      }}
    >
      {/* 可拖拽悬浮窗顶栏：新对话 / 历史会话 / 自定义提示词 / 折叠 / 关闭 */}
      <div
        onPointerDown={startDrag}
        className="h-[42px] px-3 border-b flex items-center justify-between gap-1.5 shrink-0 cursor-move select-none"
        style={{
          borderColor: 'var(--border-subtle)',
          backgroundColor: 'var(--bg-surface)'
        }}
      >
        <div className="flex items-center gap-1.5 min-w-0">
          <GripHorizontal className="w-3.5 h-3.5 opacity-45 shrink-0" />
          <Sparkles className="w-3.5 h-3.5 text-sky-500 shrink-0" />
          <span className="text-xs font-semibold truncate">导师浮窗答疑</span>
          {streamingReqId && (
            <span className="px-1.5 py-0.5 rounded-full text-[10px] bg-sky-500/15 text-sky-500 animate-pulse shrink-0">
              思考中…
            </span>
          )}
        </div>

        <div className="flex items-center gap-0.5 shrink-0">
          {!collapsed && (
            <>
              <button
                type="button"
                onClick={startNewSession}
                className="inline-flex items-center gap-1 px-1.5 py-1 rounded-lg text-[11px] bg-sky-500/12 text-sky-600 dark:text-sky-300 hover:bg-sky-500/22 font-medium transition"
                title="开启新对话（当前对话自动保留在历史会话中）"
              >
                <MessageSquarePlus className="w-3 h-3" />
                <span>新对话</span>
              </button>

              {savedHistoryCount > 0 && (
                <button
                  type="button"
                  onClick={() => {
                    setHistoryOpen((v) => !v)
                    setPromptPanelOpen(false)
                  }}
                  className={`inline-flex items-center gap-0.5 px-1.5 py-1 rounded-lg text-[11px] transition ${
                    historyOpen
                      ? 'bg-amber-500/15 text-amber-600 dark:text-amber-300 font-medium'
                      : 'hover:bg-slate-500/12 opacity-70 hover:opacity-100'
                  }`}
                  title="查看和切换过往浮窗对话"
                >
                  <History className="w-3 h-3" />
                  <span className="text-[10px] font-mono">{savedHistoryCount}</span>
                </button>
              )}

              <button
                type="button"
                onClick={() => {
                  setPromptPanelOpen((v) => !v)
                  setHistoryOpen(false)
                }}
                className={`inline-flex items-center gap-1 px-1.5 py-1 rounded-lg text-[11px] transition ${
                  promptPanelOpen || customSystemPrompt.trim()
                    ? 'bg-violet-500/15 text-violet-600 dark:text-violet-300 font-medium'
                    : 'hover:bg-slate-500/12 opacity-70 hover:opacity-100'
                }`}
                title="配置悬浮问导师的自定义系统提示词与快捷提问模板"
              >
                <SlidersHorizontal className="w-3 h-3" />
                <span>提示词</span>
              </button>
            </>
          )}

          <button
            type="button"
            onClick={() => setCollapsed((v) => !v)}
            className="p-1 rounded-lg hover:bg-slate-500/12 opacity-65 hover:opacity-100"
            title={collapsed ? '展开答疑浮窗' : '折叠成标题条'}
          >
            <Minimize2 className="w-3.5 h-3.5" />
          </button>
          <button
            type="button"
            onClick={() => {
              handleStop()
              onClose()
            }}
            className="p-1 rounded-lg hover:bg-rose-500/15 hover:text-rose-500 opacity-65 hover:opacity-100"
            title="关闭浮窗"
          >
            <X className="w-3.5 h-3.5" />
          </button>
        </div>
      </div>

      {!collapsed && (
        <>
          {/* 历史会话切换抽屉 */}
          {historyOpen && (
            <div
              className="p-2.5 border-b max-h-52 overflow-y-auto space-y-1 text-xs shrink-0"
              style={{
                borderColor: 'var(--border-subtle)',
                backgroundColor: 'var(--bg-canvas)'
              }}
            >
              <div className="flex items-center justify-between px-1 pb-1 text-[11px] opacity-65">
                <span>过往浮窗会话（点击即可切回继续追问）</span>
                <button
                  type="button"
                  onClick={startNewSession}
                  className="text-sky-500 hover:underline font-medium"
                >
                  + 开新对话
                </button>
              </div>
              {sessions
                .filter((s) => s.messages.length > 0 || s.id === activeSession?.id)
                .map((sess) => {
                  const isCur = sess.id === activeSession?.id
                  const qCount = sess.messages.filter((m) => m.role === 'user').length
                  return (
                    <div
                      key={sess.id}
                      onClick={() => {
                        handleStop()
                        setActiveSessionId(sess.id)
                        setHistoryOpen(false)
                      }}
                      className={`group flex items-center justify-between gap-2 px-2.5 py-1.5 rounded-xl cursor-pointer transition ${
                        isCur
                          ? 'bg-sky-500/15 text-sky-600 dark:text-sky-300 font-medium'
                          : 'hover:bg-slate-500/10 opacity-80 hover:opacity-100'
                      }`}
                    >
                      <div className="min-w-0 flex-1">
                        <div className="truncate text-[11px]">{sess.title}</div>
                        <div className="text-[10px] opacity-55 truncate">
                          {sess.docName} · {qCount} 轮提问
                        </div>
                      </div>
                      <button
                        type="button"
                        onClick={(e) => {
                          e.stopPropagation()
                          setSessions((prev) => {
                            const kept = prev.filter((x) => x.id !== sess.id)
                            if (kept.length === 0) {
                              const fresh = createEmptySession(docName)
                              setActiveSessionId(fresh.id)
                              return [fresh]
                            }
                            if (sess.id === activeSession?.id) {
                              setActiveSessionId(kept[0].id)
                            }
                            return kept
                          })
                        }}
                        className="p-1 rounded hover:bg-rose-500/15 hover:text-rose-500 opacity-0 group-hover:opacity-100 transition"
                        title="删除此会话"
                      >
                        <Trash2 className="w-3 h-3" />
                      </button>
                    </div>
                  )
                })}
            </div>
          )}

          {/* 自定义提示词 & 快捷提问词配置抽屉 */}
          {promptPanelOpen && (
            <div
              className="p-3 border-b space-y-2.5 text-xs shrink-0"
              style={{
                borderColor: 'var(--border-subtle)',
                backgroundColor: 'var(--bg-canvas)'
              }}
            >
              <div>
                <div className="flex items-center justify-between mb-1">
                  <span className="font-medium text-[11px] opacity-85">
                    自定义系统提示词（每次浮窗提问自动附加）
                  </span>
                  {customSystemPrompt.trim() && (
                    <button
                      type="button"
                      onClick={() => setCustomSystemPrompt('')}
                      className="text-[10px] text-rose-500 hover:underline"
                    >
                      清空
                    </button>
                  )}
                </div>
                <textarea
                  rows={2}
                  value={customSystemPrompt}
                  onChange={(e) => setCustomSystemPrompt(e.target.value)}
                  placeholder="例如：请优先指出我手写推导中的错误步骤，再用通俗大白话讲透原理，最后附 1 个简短反例…"
                  className="w-full rounded-xl border px-2.5 py-1.5 text-[11px] bg-transparent outline-none focus:border-violet-500/60 resize-none"
                  style={{ borderColor: 'var(--border-subtle)' }}
                />
              </div>

              <div>
                <div className="text-[11px] font-medium opacity-85 mb-1">快捷提问词模板（点击可直接填入）</div>
                <div className="flex gap-1.5 mb-1.5">
                  <input
                    value={newQuickPrompt}
                    onChange={(e) => setNewQuickPrompt(e.target.value)}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter') {
                        e.preventDefault()
                        addQuickPromptItem()
                      }
                    }}
                    placeholder="添加常用提问词，回车保存…"
                    className="flex-1 rounded-lg border px-2 py-1 text-[11px] bg-transparent outline-none focus:border-sky-500/60"
                    style={{ borderColor: 'var(--border-subtle)' }}
                  />
                  <button
                    type="button"
                    onClick={addQuickPromptItem}
                    className="px-2 py-1 rounded-lg bg-sky-500/15 text-sky-600 dark:text-sky-300 hover:bg-sky-500/25 inline-flex items-center gap-0.5 text-[11px]"
                  >
                    <Plus className="w-3 h-3" />
                    <span>添加</span>
                  </button>
                </div>
                <div className="flex flex-wrap gap-1 max-h-20 overflow-y-auto">
                  {quickPrompts.map((qp) => (
                    <span
                      key={qp}
                      className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full border text-[10px] bg-slate-500/8"
                      style={{ borderColor: 'var(--border-subtle)' }}
                    >
                      <button
                        type="button"
                        onClick={() => {
                          setInput(qp)
                          setPromptPanelOpen(false)
                          setTimeout(() => inputRef.current?.focus(), 30)
                        }}
                        className="hover:text-sky-500 truncate max-w-[200px]"
                        title="点击填入输入框"
                      >
                        {qp}
                      </button>
                      <button
                        type="button"
                        onClick={() => setQuickPrompts((prev) => prev.filter((x) => x !== qp))}
                        className="opacity-50 hover:opacity-100 hover:text-rose-500"
                        title="删除模板"
                      >
                        <X className="w-2.5 h-2.5" />
                      </button>
                    </span>
                  ))}
                </div>
              </div>
            </div>
          )}

          {/* 当前引用片段提示条 */}
          {activeSelection && (
            <div
              className="px-3 py-1.5 border-b text-[11px] flex items-center justify-between gap-2 shrink-0"
              style={{
                borderColor: 'var(--border-subtle)',
                backgroundColor: 'rgba(14, 165, 233, 0.08)'
              }}
            >
              <span className="truncate opacity-85" title={activeSelection}>
                📌 已关联选段：{activeSelection.replace(/\s+/g, ' ').slice(0, 70)}
              </span>
              <button
                type="button"
                onClick={() => setActiveSelection('')}
                className="p-0.5 rounded hover:bg-slate-500/15 opacity-65 hover:opacity-100 shrink-0"
                title="清除关联选段"
              >
                <X className="w-3 h-3" />
              </button>
            </div>
          )}

          {/* 对话消息列表 + 右侧极简圆点快捷导航轨道 */}
          <div className="flex-1 min-h-0 relative flex">
            <div
              ref={listRef}
              className={`flex-1 overflow-y-auto p-3 ${jumpItems.length >= 2 ? 'pr-7' : ''} space-y-3 text-xs`}
            >
              {messages.length === 0 && !streamingReqId ? (
                <div className="h-full flex flex-col items-center justify-center text-center opacity-70 px-4 gap-2">
                  <Sparkles className="w-6 h-6 text-sky-500/75" />
                  <div className="font-medium">划选文字或框选手写推导，随时浮窗问导师</div>
                  <div className="text-[11px] leading-relaxed opacity-80">
                    支持多轮追问与<strong>一键开新对话</strong>；多条提问时右侧会出现极简圆点，点一下秒回旧提问。
                  </div>
                  <div className="flex flex-wrap justify-center gap-1.5 mt-2">
                    {quickPrompts.slice(0, 4).map((q) => (
                      <button
                        key={q}
                        type="button"
                        onClick={() => void sendQuestion(q)}
                        className="px-2.5 py-1 rounded-full border text-[11px] hover:bg-sky-500/12 hover:border-sky-500/40 transition"
                        style={{ borderColor: 'var(--border-subtle)' }}
                      >
                        {q}
                      </button>
                    ))}
                  </div>
                </div>
              ) : (
                <>
                  {messages.map((msg) => (
                    <div
                      key={msg.id}
                      data-chat-jump-id={msg.role === 'user' ? msg.id : undefined}
                      className={
                        msg.role === 'user'
                          ? 'ml-8 rounded-2xl rounded-tr-sm px-3 py-2 bg-sky-500/15 border border-sky-500/25 transition-shadow'
                          : 'rounded-2xl rounded-tl-sm px-3 py-2.5 border'
                      }
                      style={
                        msg.role === 'assistant'
                          ? {
                              backgroundColor: 'var(--bg-canvas)',
                              borderColor: 'var(--border-subtle)'
                            }
                          : undefined
                      }
                    >
                      {msg.quote && (
                        <div className="mb-1.5 pl-2 border-l-2 border-sky-400/70 text-[11px] opacity-75 line-clamp-2">
                          {msg.quote}
                        </div>
                      )}

                      {msg.images && msg.images.length > 0 && (
                        <div className="mb-2 flex flex-wrap gap-1.5">
                          {msg.images.map((im, idx) => (
                            <button
                              key={idx}
                              type="button"
                              onClick={() =>
                                void window.cwk.openImageViewer({
                                  title: im.label || '阅读器手写截图',
                                  images: [{ src: im.dataUrl, label: im.label }]
                                })
                              }
                              className="rounded-lg overflow-hidden border border-sky-500/30 hover:opacity-90 transition"
                              title="点击放大查看这张截图"
                            >
                              <img
                                src={im.dataUrl}
                                alt={im.label}
                                className="max-h-28 max-w-[220px] object-contain bg-black/20"
                              />
                            </button>
                          ))}
                        </div>
                      )}

                      {msg.thinking && (
                        <button
                          type="button"
                          onClick={() =>
                            setShowThinkingIds((prev) => ({ ...prev, [msg.id]: !prev[msg.id] }))
                          }
                          className="mb-1.5 inline-flex items-center gap-1 text-[10px] opacity-60 hover:opacity-100"
                        >
                          {showThinkingIds[msg.id] ? (
                            <ChevronDown className="w-3 h-3" />
                          ) : (
                            <ChevronRight className="w-3 h-3" />
                          )}
                          <span>思考过程</span>
                        </button>
                      )}
                      {msg.thinking && showThinkingIds[msg.id] && (
                        <div className="mb-2 p-2 rounded-lg bg-slate-500/10 text-[11px] opacity-75 whitespace-pre-wrap">
                          {msg.thinking}
                        </div>
                      )}

                      {msg.role === 'assistant' ? (
                        <>
                          <MarkdownMath content={msg.content} className="select-text text-[13px]" />
                          {!msg.error && (
                            <div
                              className="mt-2 pt-1.5 border-t flex items-center gap-1.5 opacity-75"
                              style={{ borderColor: 'var(--border-subtle)' }}
                            >
                              <button
                                type="button"
                                onClick={() => handleCopy(msg.id, msg.content)}
                                className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded hover:bg-slate-500/15 text-[10px]"
                              >
                                {copiedId === msg.id ? (
                                  <Check className="w-3 h-3 text-emerald-500" />
                                ) : (
                                  <Copy className="w-3 h-3" />
                                )}
                                <span>{copiedId === msg.id ? '已复制' : '复制'}</span>
                              </button>
                              <button
                                type="button"
                                onClick={() =>
                                  onPinToCanvas(
                                    `${docName.replace(/\.[^.]+$/, '')} · 导师解答`,
                                    msg.content
                                  )
                                }
                                className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded hover:bg-emerald-500/15 text-emerald-600 dark:text-emerald-400 text-[10px]"
                                title="把这段解答钉到画布上随时对照"
                              >
                                <Pin className="w-3 h-3" />
                                <span>钉到画布</span>
                              </button>
                              {onSaveAsNote && activeSelection && (
                                <button
                                  type="button"
                                  onClick={() => onSaveAsNote(activeSelection, msg.content)}
                                  className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded hover:bg-amber-500/15 text-amber-600 dark:text-amber-400 text-[10px]"
                                  title="将这条 AI 解释保存为选中文字的文档批注"
                                >
                                  <BookmarkPlus className="w-3 h-3" />
                                  <span>存为批注</span>
                                </button>
                              )}
                            </div>
                          )}
                        </>
                      ) : (
                        <div className="whitespace-pre-wrap leading-relaxed">{msg.content}</div>
                      )}
                    </div>
                  ))}

                  {streamingReqId && (
                    <div
                      className="rounded-2xl rounded-tl-sm px-3 py-2.5 border"
                      style={{
                        backgroundColor: 'var(--bg-canvas)',
                        borderColor: 'var(--border-subtle)'
                      }}
                    >
                      {streamThinking && (
                        <div className="mb-2 p-2 rounded-lg bg-slate-500/10 text-[11px] opacity-70 whitespace-pre-wrap max-h-24 overflow-y-auto">
                          {streamThinking}
                        </div>
                      )}
                      {streamText ? (
                        <MarkdownMath content={streamText} className="select-text text-[13px]" />
                      ) : (
                        <div className="text-[11px] opacity-60 animate-pulse">导师正在看图/组织解答…</div>
                      )}
                    </div>
                  )}
                </>
              )}
            </div>

            {/* 右侧极简圆点快捷导航（一键跳转旧提问） */}
            <ChatJumpDots items={jumpItems} scrollContainerRef={listRef} />
          </div>

          {/* 底部待发截图缩略图预览 + 输入区 */}
          <div
            className="p-2.5 border-t space-y-2 shrink-0"
            style={{
              borderColor: 'var(--border-subtle)',
              backgroundColor: 'var(--bg-surface)'
            }}
          >
            {pendingImages.length > 0 && (
              <div className="flex items-center gap-2 overflow-x-auto pb-0.5">
                {pendingImages.map((im, idx) => (
                  <div
                    key={idx}
                    className="relative group shrink-0 rounded-lg border overflow-hidden"
                    style={{ borderColor: 'var(--border-subtle)' }}
                  >
                    <img
                      src={im.dataUrl}
                      alt={im.label}
                      onClick={() =>
                        void window.cwk.openImageViewer({
                          title: im.label,
                          images: [{ src: im.dataUrl, label: im.label }]
                        })
                      }
                      className="h-14 max-w-[120px] object-contain bg-black/20 cursor-zoom-in"
                    />
                    <button
                      type="button"
                      onClick={() => setPendingImages((prev) => prev.filter((_, i) => i !== idx))}
                      className="absolute top-0.5 right-0.5 p-0.5 rounded-full bg-black/65 text-white hover:bg-rose-500 transition"
                      title="移除此截图"
                    >
                      <X className="w-2.5 h-2.5" />
                    </button>
                  </div>
                ))}
                <span className="text-[10px] opacity-60 inline-flex items-center gap-1 shrink-0">
                  <ImageIcon className="w-3 h-3" />
                  已附带手写/原文截图
                </span>
              </div>
            )}

            <div className="flex items-end gap-1.5">
              <textarea
                ref={inputRef}
                rows={2}
                value={input}
                onChange={(e) => setInput(e.target.value)}
                onPaste={handlePasteInInput}
                onKeyDown={(e) => {
                  if (e.key === 'Enter' && !e.shiftKey) {
                    e.preventDefault()
                    void sendQuestion(input)
                  }
                }}
                placeholder="输入自定义提问词（Enter 发送，Shift+Enter 换行，支持 Ctrl+V 贴图）…"
                className="flex-1 resize-none rounded-xl border px-2.5 py-1.5 text-xs bg-transparent outline-none focus:border-sky-500/60"
                style={{ borderColor: 'var(--border-subtle)' }}
              />
              {streamingReqId ? (
                <button
                  type="button"
                  onClick={handleStop}
                  className="h-9 px-3 rounded-xl bg-rose-500/15 text-rose-500 hover:bg-rose-500/25 flex items-center gap-1 text-xs font-medium shrink-0"
                >
                  <Square className="w-3.5 h-3.5 fill-current" />
                  <span>停止</span>
                </button>
              ) : (
                <button
                  type="button"
                  disabled={!input.trim() && pendingImages.length === 0}
                  onClick={() => void sendQuestion(input)}
                  className="h-9 px-3 rounded-xl bg-sky-500 text-white hover:bg-sky-600 disabled:opacity-40 flex items-center gap-1 text-xs font-medium shrink-0 transition"
                >
                  <Send className="w-3.5 h-3.5" />
                  <span>发送</span>
                </button>
              )}
            </div>
          </div>

          {/* 右下角拖拽缩放手柄 */}
          <div
            onPointerDown={startResize}
            className="absolute right-0 bottom-0 w-3.5 h-3.5 cursor-nwse-resize opacity-40 hover:opacity-90"
            title="拖拽调整浮窗大小"
            style={{
              background:
                'linear-gradient(135deg, transparent 50%, currentColor 50%, transparent 65%, currentColor 65%)'
            }}
          />
        </>
      )}
    </div>
  )
}
