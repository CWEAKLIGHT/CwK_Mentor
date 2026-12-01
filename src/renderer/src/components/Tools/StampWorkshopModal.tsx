import React, { useEffect, useRef, useState } from 'react'
import { X, Sparkles, Send, Loader2, Check, Sun, Moon } from 'lucide-react'
import type { StampCategory } from '../../../../shared/types'
import { useAppStore } from '../../store/useAppStore'

interface ChatItem {
  role: 'user' | 'assistant'
  content: string
}

const EXAMPLE_PROMPTS: Record<StampCategory, string[]> = {
  circuits: [
    '画一个 NPN 三极管符号，标出 B、C、E 引脚',
    '画一个理想耦合变压器，两侧带同名端圆点',
    '画一个惠斯通电桥菱形框架',
    '画一个带阳极/阴极标注的二极管'
  ],
  math: [
    '画一个光滑斜面与滑块，标出倾角 θ',
    '画一个标准正态分布钟形曲线与对称轴 μ',
    '画一个带内切圆的正三角形示意图',
    '画一个椭圆并标出左右焦点 F1、F2'
  ]
}

export const StampWorkshopModal: React.FC = () => {
  const activeModal = useAppStore((s) => s.activeModal)
  const setActiveModal = useAppStore((s) => s.setActiveModal)
  const stampRibbonMode = useAppStore((s) => s.stampRibbonMode)
  const saveCustomStamp = useAppStore((s) => s.saveCustomStamp)
  const startCustomStampPlacement = useAppStore((s) => s.startCustomStampPlacement)
  const showToast = useAppStore((s) => s.showToast)

  const [category, setCategory] = useState<StampCategory>(
    stampRibbonMode === 'math' ? 'math' : 'circuits'
  )
  const [name, setName] = useState('')
  const [svg, setSvg] = useState('')
  const [darkPreview, setDarkPreview] = useState(false)
  const [messages, setMessages] = useState<ChatItem[]>([])
  const [input, setInput] = useState('')
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const listRef = useRef<HTMLDivElement>(null)

  useEffect(() => {
    if (activeModal === 'stamp_workshop') {
      setCategory(stampRibbonMode === 'math' ? 'math' : 'circuits')
      setName('')
      setSvg('')
      setMessages([])
      setInput('')
      setError(null)
    }
  }, [activeModal, stampRibbonMode])

  useEffect(() => {
    if (listRef.current) listRef.current.scrollTop = listRef.current.scrollHeight
  }, [messages.length, loading])

  if (activeModal !== 'stamp_workshop') return null

  const sendPrompt = async (customText?: string) => {
    const prompt = (customText ?? input).trim()
    if (!prompt || loading) return
    if (!customText) setInput('')
    setError(null)
    const nextHistory: ChatItem[] = [...messages, { role: 'user', content: prompt }]
    setMessages(nextHistory)
    setLoading(true)

    try {
      // 把最近生成的 SVG 一并传在对话历史里，方便 AI 多轮微调
      const apiHistory = messages.map((m) => ({ role: m.role, content: m.content }))
      const promptWithPrev = svg
        ? `${prompt}\n\n（请在以下当前 SVG 基础上微调：\n${svg}\n）`
        : prompt
      const res = await window.cwk.generateCustomStamp(category, apiHistory, promptWithPrev)
      setSvg(res.svg)
      if (!name.trim()) setName(res.suggestedName)
      setMessages([...nextHistory, { role: 'assistant', content: res.replyText }])
    } catch (err) {
      const msg = err instanceof Error ? err.message : '生成失败'
      setError(msg)
      setMessages([...nextHistory, { role: 'assistant', content: `生成失败：${msg}` }])
    } finally {
      setLoading(false)
    }
  }

  const handleSave = async (useNow: boolean) => {
    if (!svg) return
    const saved = await saveCustomStamp({
      name: name.trim() || '自定义图元',
      category,
      svg
    })
    if (saved) {
      if (useNow) {
        startCustomStampPlacement(saved)
      } else {
        showToast(`已将「${saved.name}」保存到图元快捷栏`)
        setActiveModal('none')
      }
    }
  }

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/30 backdrop-blur-[3px]"
      onClick={() => setActiveModal('none')}
    >
      <div
        className="w-[820px] max-w-[95vw] h-[78vh] max-h-[660px] flex flex-col rounded-2xl border shadow-2xl overflow-hidden"
        style={{
          backgroundColor: 'var(--bg-elevated)',
          borderColor: 'var(--border-subtle)',
          color: 'var(--text-primary)'
        }}
        onClick={(e) => e.stopPropagation()}
      >
        <div
          className="px-5 py-3.5 border-b flex items-center justify-between shrink-0"
          style={{ borderColor: 'var(--border-subtle)' }}
        >
          <div className="flex items-center gap-2 text-sm font-semibold">
            <Sparkles className="w-4 h-4 text-sky-500" />
            <span>AI 图元工坊 · 对话定制专属矢量图元</span>
          </div>
          <button
            onClick={() => setActiveModal('none')}
            className="p-1.5 rounded-lg hover:bg-slate-500/10 opacity-70 hover:opacity-100"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="flex-1 flex min-h-0">
          {/* 左侧：实时矢量预览 & 名称分类 */}
          <div
            className="w-[310px] shrink-0 border-r p-4 flex flex-col gap-3.5"
            style={{ backgroundColor: 'var(--bg-panel)', borderColor: 'var(--border-subtle)' }}
          >
            <div className="flex items-center justify-between text-xs">
              <span className="font-medium opacity-70">实时矢量预览</span>
              <button
                onClick={() => setDarkPreview((v) => !v)}
                className="flex items-center gap-1 px-2 py-1 rounded-lg hover:bg-slate-500/10 opacity-75"
                title="切换明暗底色预览自适应效果"
              >
                {darkPreview ? <Sun className="w-3.5 h-3.5 text-amber-400" /> : <Moon className="w-3.5 h-3.5" />}
                <span>{darkPreview ? '暗底' : '纸白'}</span>
              </button>
            </div>

            <div
              className={`aspect-square w-full rounded-2xl border flex items-center justify-center p-6 transition ${
                darkPreview ? 'bg-[#14171c] text-slate-100' : 'bg-[#f8f6f1] text-slate-900'
              }`}
              style={{ borderColor: 'var(--border-subtle)' }}
            >
              {svg ? (
                <div
                  className="w-full h-full flex items-center justify-center [&>svg]:w-full [&>svg]:h-full"
                  dangerouslySetInnerHTML={{ __html: svg }}
                />
              ) : (
                <div className="text-center text-xs opacity-45 space-y-1.5">
                  <Sparkles className="w-6 h-6 mx-auto opacity-60" />
                  <div>在右侧告诉 AI 你想要什么图元</div>
                  <div>例如：三极管、电桥、斜面受力</div>
                </div>
              )}
            </div>

            <label className="space-y-1 text-xs">
              <span className="opacity-70">图元名称</span>
              <input
                value={name}
                onChange={(e) => setName(e.target.value)}
                placeholder="例如：NPN 三极管"
                className="w-full px-3 py-1.5 rounded-xl border bg-transparent outline-none focus:border-sky-500"
                style={{ borderColor: 'var(--border-subtle)' }}
              />
            </label>

            <div className="space-y-1 text-xs">
              <span className="opacity-70">保存到分类</span>
              <div className="grid grid-cols-2 gap-1.5">
                {(
                  [
                    ['circuits', '电路预设栏'],
                    ['math', '数学预设栏']
                  ] as const
                ).map(([k, label]) => (
                  <button
                    key={k}
                    onClick={() => setCategory(k)}
                    className={`py-1.5 rounded-xl border transition ${
                      category === k
                        ? 'bg-sky-500/15 border-sky-500/45 text-sky-600 dark:text-sky-300 font-medium'
                        : 'hover:bg-slate-500/8'
                    }`}
                    style={category !== k ? { borderColor: 'var(--border-subtle)' } : undefined}
                  >
                    {label}
                  </button>
                ))}
              </div>
            </div>
          </div>

          {/* 右侧：AI 对话搓图区 */}
          <div className="flex-1 flex flex-col min-w-0">
            <div ref={listRef} className="flex-1 overflow-y-auto p-4 space-y-3 text-xs">
              {messages.length === 0 ? (
                <div className="space-y-3">
                  <div className="opacity-70 leading-relaxed">
                    直接描述你想要的电路元件、几何图形或物理模型，AI 会为你实时生成可缩放、可旋转、自动适配明暗主题的纯矢量图元。不满意可以继续对话微调！
                  </div>
                  <div className="space-y-1.5">
                    <div className="text-[11px] opacity-55">点选快捷示例试试：</div>
                    <div className="flex flex-wrap gap-1.5">
                      {EXAMPLE_PROMPTS[category].map((ex) => (
                        <button
                          key={ex}
                          onClick={() => void sendPrompt(ex)}
                          className="px-2.5 py-1.5 rounded-xl border text-left hover:border-sky-500/45 hover:bg-sky-500/8 transition"
                          style={{ borderColor: 'var(--border-subtle)' }}
                        >
                          {ex}
                        </button>
                      ))}
                    </div>
                  </div>
                </div>
              ) : (
                messages.map((m, i) => (
                  <div
                    key={i}
                    className={`flex ${m.role === 'user' ? 'justify-end' : 'justify-start'}`}
                  >
                    <div
                      className={`max-w-[88%] px-3 py-2 rounded-2xl border leading-relaxed whitespace-pre-wrap ${
                        m.role === 'user' ? 'bg-sky-500/12 border-sky-500/25' : ''
                      }`}
                      style={
                        m.role === 'assistant'
                          ? { backgroundColor: 'var(--bg-canvas)', borderColor: 'var(--border-subtle)' }
                          : undefined
                      }
                    >
                      {m.content}
                    </div>
                  </div>
                ))
              )}

              {loading && (
                <div className="flex items-center gap-2 opacity-65">
                  <Loader2 className="w-4 h-4 animate-spin text-sky-500" />
                  <span>AI 正在绘制矢量路径…</span>
                </div>
              )}
              {error && <div className="text-rose-500">{error}</div>}
            </div>

            <div className="p-3 border-t space-y-2.5" style={{ borderColor: 'var(--border-subtle)' }}>
              <div
                className="flex items-end gap-2 rounded-xl border px-3 py-2"
                style={{ backgroundColor: 'var(--bg-canvas)', borderColor: 'var(--border-subtle)' }}
              >
                <textarea
                  rows={2}
                  value={input}
                  onChange={(e) => setInput(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter' && !e.shiftKey) {
                      e.preventDefault()
                      void sendPrompt()
                    }
                  }}
                  placeholder={svg ? '继续微调，如：把箭头改大一点，加个圆圈…' : '描述你想要的图元，按 Enter 生成…'}
                  className="flex-1 bg-transparent text-xs outline-none resize-none"
                />
                <button
                  disabled={loading || !input.trim()}
                  onClick={() => void sendPrompt()}
                  className="p-2 rounded-xl bg-sky-600 text-white hover:bg-sky-500 disabled:opacity-40 shrink-0"
                  title="发送给 AI 生成"
                >
                  <Send className="w-3.5 h-3.5" />
                </button>
              </div>

              <div className="flex items-center justify-end gap-2 text-xs">
                <button
                  disabled={!svg}
                  onClick={() => void handleSave(false)}
                  className="px-3.5 py-1.5 rounded-xl border hover:bg-slate-500/10 disabled:opacity-40"
                  style={{ borderColor: 'var(--border-subtle)' }}
                >
                  仅保存进快捷栏
                </button>
                <button
                  disabled={!svg}
                  onClick={() => void handleSave(true)}
                  className="flex items-center gap-1.5 px-4 py-1.5 rounded-xl bg-slate-900 text-white dark:bg-slate-100 dark:text-slate-900 font-medium hover:opacity-90 disabled:opacity-40"
                >
                  <Check className="w-3.5 h-3.5" />
                  <span>保存并立即放入草稿</span>
                </button>
              </div>
            </div>
          </div>
        </div>
      </div>
    </div>
  )
}
