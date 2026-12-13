import React, { useEffect, useState } from 'react'
import {
  X,
  Cpu,
  Plug,
  Database,
  BookOpen,
  PenTool,
  FolderOpen,
  RefreshCw,
  CheckCircle2,
  AlertCircle,
  Plus,
  Trash2,
  Sun,
  Moon,
  ChevronDown,
  Search,
  Check
} from 'lucide-react'
import type {
  AppSettings,
  CursorPreset,
  PenSideButtonAction,
  SubjectInfo,
  TestConnectionResult
} from '../../../../shared/types'
import { useAppStore } from '../../store/useAppStore'

type SettingsSection = 'api' | 'acp' | 'embedding' | 'subjects' | 'appearance'

const SUBJECT_PALETTE = [
  '#d97706',
  '#2563eb',
  '#7c3aed',
  '#0f766e',
  '#dc2626',
  '#db2777',
  '#0284c7',
  '#4f46e5',
  '#16a34a'
]

export const SettingsModal: React.FC = () => {
  const activeModal = useAppStore((s) => s.activeModal)
  const settingsTab = useAppStore((s) => s.settingsTab)
  const setActiveModal = useAppStore((s) => s.setActiveModal)
  const settings = useAppStore((s) => s.settings)
  const acpStatus = useAppStore((s) => s.acpStatus)
  const updateSettings = useAppStore((s) => s.updateSettings)
  const connectAcp = useAppStore((s) => s.connectAcp)
  const disconnectAcp = useAppStore((s) => s.disconnectAcp)
  const showToast = useAppStore((s) => s.showToast)

  const [section, setSection] = useState<SettingsSection>('api')
  const [draft, setDraft] = useState<AppSettings>(settings)
  const [apiTest, setApiTest] = useState<TestConnectionResult | null>(null)
  const [embTest, setEmbTest] = useState<TestConnectionResult | null>(null)
  const [testing, setTesting] = useState(false)
  const [fetchingModels, setFetchingModels] = useState(false)
  const [fetchingEmbModels, setFetchingEmbModels] = useState(false)
  const [embModelList, setEmbModelList] = useState<string[]>([])
  const [reindexing, setReindexing] = useState(false)
  const [vaultPath, setVaultPath] = useState('')
  const [detectedPenSlot, setDetectedPenSlot] = useState<'rightButton' | 'eraserButton' | 'middleButton' | null>(null)
  const [detectedPenInfo, setDetectedPenInfo] = useState<string>('')

  useEffect(() => {
    if (activeModal === 'settings') {
      setSection(settingsTab)
      setDraft(structuredClone(settings))
      setApiTest(null)
      setEmbTest(null)
      void window.cwk.getVaultPath().then(setVaultPath)
    }
  }, [activeModal, settings, settingsTab])

  if (activeModal !== 'settings') return null

  const saveAll = async (silent = false) => {
    // 清理空名字科目，确保至少保留一个
    const cleanedSubjects = draft.subjects
      .map((s) => ({
        ...s,
        name: s.name.trim() || '未命名科目',
        short: s.short.trim() || (s.name.trim().slice(0, 2) || '科目')
      }))
    const nextDraft: AppSettings = {
      ...draft,
      subjects: cleanedSubjects.length > 0 ? cleanedSubjects : settings.subjects
    }
    setDraft(nextDraft)
    await updateSettings(nextDraft)
    if (!silent) showToast('设置已保存')
  }

  const handleTestApi = async () => {
    setTesting(true)
    setApiTest(null)
    try {
      const res = await window.cwk.testApi(draft)
      setApiTest(res)
      if (res.ok && res.models && res.models.length > 0) {
        setDraft((d) => ({
          ...d,
          api: { ...d.api, availableModels: res.models }
        }))
      }
    } finally {
      setTesting(false)
    }
  }

  const handleFetchApiModels = async () => {
    setFetchingModels(true)
    try {
      const models = await window.cwk.fetchModels(draft, 'api')
      setDraft((d) => ({ ...d, api: { ...d.api, availableModels: models } }))
      showToast(models.length > 0 ? `已拉取 ${models.length} 个可用模型` : '接口未返回模型列表，可直接手动输入')
    } catch (err) {
      showToast(`拉取模型失败：${err instanceof Error ? err.message : String(err)}`)
    } finally {
      setFetchingModels(false)
    }
  }

  const handleFetchEmbModels = async () => {
    setFetchingEmbModels(true)
    try {
      const models = await window.cwk.fetchModels(draft, 'embedding')
      setEmbModelList(models)
      showToast(models.length > 0 ? `已拉取 ${models.length} 个模型（向量模型已置顶）` : '接口未返回模型列表')
    } catch (err) {
      showToast(`拉取向量模型失败：${err instanceof Error ? err.message : String(err)}`)
    } finally {
      setFetchingEmbModels(false)
    }
  }

  const handleTestEmbedding = async () => {
    setTesting(true)
    setEmbTest(null)
    try {
      setEmbTest(await window.cwk.testEmbedding(draft))
    } finally {
      setTesting(false)
    }
  }

  const handleReindexAll = async () => {
    await saveAll(true)
    setReindexing(true)
    try {
      const res = await window.cwk.reindexAll()
      showToast(`向量重建完成：成功 ${res.indexed} 条${res.failed ? `，失败 ${res.failed} 条` : ''}`)
    } finally {
      setReindexing(false)
    }
  }

  // 实时预览字号/主题（取消或保存均可）
  const updateFontSize = (size: number) => {
    const clamped = Math.max(12, Math.min(20, size))
    setDraft((d) => ({ ...d, canvas: { ...d.canvas, fontSize: clamped } }))
    document.documentElement.style.setProperty('--ui-font-size', `${clamped}px`)
    document.documentElement.style.fontSize = `${Math.round(clamped * 1.07 + 1)}px`
  }

  const addSubject = () => {
    const idx = draft.subjects.length
    const next: SubjectInfo = {
      id: `subj_${Date.now().toString(36)}`,
      name: `新科目 ${idx + 1}`,
      short: `科目${idx + 1}`,
      color: SUBJECT_PALETTE[idx % SUBJECT_PALETTE.length],
      pitfallHints: '重点核查：推导符号、单位量纲与边界条件。'
    }
    setDraft((d) => ({ ...d, subjects: [...d.subjects, next] }))
  }

  const patchSubject = (id: string, patch: Partial<SubjectInfo>) => {
    setDraft((d) => ({
      ...d,
      subjects: d.subjects.map((s) => (s.id === id ? { ...s, ...patch } : s))
    }))
  }

  const removeSubject = (id: string) => {
    if (draft.subjects.length <= 1) {
      showToast('至少需要保留 1 个科目')
      return
    }
    setDraft((d) => ({ ...d, subjects: d.subjects.filter((s) => s.id !== id) }))
  }

  const activeProfile =
    draft.acp.profiles.find((p) => p.id === draft.acp.activeProfileId) || draft.acp.profiles[0]

  const patchProfile = (patch: Partial<typeof activeProfile>) => {
    setDraft((prev) => ({
      ...prev,
      acp: {
        ...prev.acp,
        profiles: prev.acp.profiles.map((p) => (p.id === activeProfile.id ? { ...p, ...patch } : p))
      }
    }))
  }

  const navItems: Array<{ id: SettingsSection; label: string; icon: React.ReactNode }> = [
    { id: 'api', label: 'API 与代理', icon: <Cpu className="w-4 h-4" /> },
    { id: 'acp', label: 'ACP 协议', icon: <Plug className="w-4 h-4" /> },
    { id: 'embedding', label: '向量记忆', icon: <Database className="w-4 h-4" /> },
    { id: 'subjects', label: '科目管理', icon: <BookOpen className="w-4 h-4" /> },
    { id: 'appearance', label: '界面与数位板', icon: <PenTool className="w-4 h-4" /> }
  ]

  const inputCls =
    'w-full px-3 py-2 rounded-xl border bg-transparent text-sm outline-none focus:border-sky-500 transition-colors'

  const handleClose = () => {
    // 若未保存退出，恢复原字号
    const orig = settings.canvas.fontSize || 14
    document.documentElement.style.setProperty('--ui-font-size', `${orig}px`)
    document.documentElement.style.fontSize = `${Math.round(orig * 1.07 + 1)}px`
    setActiveModal('none')
  }

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/30 backdrop-blur-[3px]"
      onClick={handleClose}
    >
      <div
        className="w-[840px] max-w-[94vw] h-[80vh] max-h-[700px] flex rounded-2xl border shadow-2xl overflow-hidden"
        style={{
          backgroundColor: 'var(--bg-elevated)',
          borderColor: 'var(--border-subtle)',
          color: 'var(--text-primary)'
        }}
        onClick={(e) => e.stopPropagation()}
      >
        {/* 左侧清爽目录栏 */}
        <nav
          className="w-48 shrink-0 border-r p-3 flex flex-col justify-between"
          style={{
            backgroundColor: 'var(--bg-panel)',
            borderColor: 'var(--border-subtle)'
          }}
        >
          <div>
            <div className="px-2.5 pt-1 pb-3 text-sm font-semibold tracking-tight opacity-85">
              设置
            </div>
            <div className="space-y-1">
              {navItems.map((item) => {
                const active = section === item.id
                return (
                  <button
                    key={item.id}
                    onClick={() => setSection(item.id)}
                    className={`w-full flex items-center gap-2.5 px-3 py-2 rounded-xl text-sm transition ${
                      active
                        ? 'bg-sky-500/14 text-sky-600 dark:text-sky-300 font-medium'
                        : 'opacity-70 hover:opacity-100 hover:bg-slate-500/8'
                    }`}
                  >
                    {item.icon}
                    <span>{item.label}</span>
                  </button>
                )
              })}
            </div>
          </div>

          {/* 底部极简当前引擎切换 */}
          <div className="pt-3 border-t space-y-1.5" style={{ borderColor: 'var(--border-subtle)' }}>
            <div className="px-2 text-[11px] opacity-55">当前对话引擎</div>
            <div className="grid grid-cols-2 gap-1 p-1 rounded-xl bg-slate-500/10 text-xs">
              <button
                onClick={() => setDraft((d) => ({ ...d, activeEngine: 'api' }))}
                className={`py-1.5 rounded-lg transition ${
                  draft.activeEngine === 'api'
                    ? 'bg-white dark:bg-slate-800 shadow-sm font-medium'
                    : 'opacity-65 hover:opacity-100'
                }`}
              >
                API
              </button>
              <button
                onClick={() => setDraft((d) => ({ ...d, activeEngine: 'acp' }))}
                className={`py-1.5 rounded-lg transition ${
                  draft.activeEngine === 'acp'
                    ? 'bg-white dark:bg-slate-800 shadow-sm font-medium'
                    : 'opacity-65 hover:opacity-100'
                }`}
              >
                ACP
              </button>
            </div>
          </div>
        </nav>

        {/* 右侧留白充裕的内容区 */}
        <div className="flex-1 flex flex-col min-w-0">
          <div
            className="flex items-center justify-between px-6 py-4 border-b shrink-0"
            style={{ borderColor: 'var(--border-subtle)' }}
          >
            <div>
              <h2 className="text-base font-semibold">
                {navItems.find((n) => n.id === section)?.label}
              </h2>
            </div>
            <button onClick={handleClose} className="p-1.5 rounded-lg hover:bg-slate-500/10 opacity-70 hover:opacity-100">
              <X className="w-4 h-4" />
            </button>
          </div>

          <div className="flex-1 overflow-y-auto px-6 py-5 space-y-6">
            {/* 1. Direct API 与本地代理 */}
            {section === 'api' && (
              <>
                <div className="space-y-4">
                  <div className="grid grid-cols-2 gap-4">
                    <label className="space-y-1.5">
                      <span className="text-xs font-medium opacity-70">接口地址 (Base URL)</span>
                      <input
                        value={draft.api.baseUrl}
                        onChange={(e) => setDraft((d) => ({ ...d, api: { ...d.api, baseUrl: e.target.value } }))}
                        placeholder="https://api.openai.com/v1"
                        className={inputCls}
                        style={{ borderColor: 'var(--border-subtle)' }}
                      />
                    </label>
                    <div className="space-y-1.5">
                      <span className="text-xs font-medium opacity-70">模型名称（可下拉选择或手填）</span>
                      <ModelPickerInput
                        value={draft.api.model}
                        models={draft.api.availableModels || []}
                        loading={fetchingModels}
                        placeholder="gpt-4o / gemini-2.5-pro"
                        onChange={(val) => setDraft((d) => ({ ...d, api: { ...d.api, model: val } }))}
                        onRefresh={() => void handleFetchApiModels()}
                      />
                    </div>
                  </div>

                  <label className="block space-y-1.5">
                    <span className="text-xs font-medium opacity-70">API Key（本地系统级加密保存）</span>
                    <input
                      type="password"
                      value={draft.api.apiKey}
                      onChange={(e) => setDraft((d) => ({ ...d, api: { ...d.api, apiKey: e.target.value } }))}
                      placeholder="sk-..."
                      className={inputCls}
                      style={{ borderColor: 'var(--border-subtle)' }}
                    />
                  </label>
                </div>

                {/* 本地代理开关 */}
                <div className="pt-4 border-t space-y-3" style={{ borderColor: 'var(--border-subtle)' }}>
                  <div className="flex items-center justify-between">
                    <div>
                      <div className="text-sm font-medium">本地代理</div>
                      <div className="text-xs opacity-60 mt-0.5">支持 HTTP / HTTPS / SOCKS5 本地代理端口</div>
                    </div>
                    <ToggleSwitch
                      checked={draft.api.proxy.enabled}
                      onChange={(v) =>
                        setDraft((d) => ({ ...d, api: { ...d.api, proxy: { ...d.api.proxy, enabled: v } } }))
                      }
                    />
                  </div>
                  {draft.api.proxy.enabled && (
                    <input
                      value={draft.api.proxy.url}
                      onChange={(e) =>
                        setDraft((d) => ({ ...d, api: { ...d.api, proxy: { ...d.api.proxy, url: e.target.value } } }))
                      }
                      placeholder="http://127.0.0.1:7897 或 socks5://127.0.0.1:7890"
                      className={`${inputCls} font-mono`}
                      style={{ borderColor: 'var(--border-subtle)' }}
                    />
                  )}
                </div>

                {/* AI 记忆读写权限 */}
                <div className="pt-4 border-t space-y-3.5" style={{ borderColor: 'var(--border-subtle)' }}>
                  <div className="flex items-center justify-between gap-4">
                    <div>
                      <div className="text-sm font-medium">最大输出 Token（maxTokens）</div>
                      <div className="text-xs opacity-60 mt-0.5">
                        推理模型（DeepSeek / Gemini 思考版等）建议 ≥ 16384，防止思考过程耗尽额度导致正文为空
                      </div>
                    </div>
                    <div className="flex items-center gap-1.5 shrink-0">
                      {[8192, 16384, 32768].map((preset) => (
                        <button
                          key={preset}
                          type="button"
                          onClick={() =>
                            setDraft((d) => ({ ...d, api: { ...d.api, maxTokens: preset } }))
                          }
                          className={`px-2 py-1 rounded-lg text-xs border transition ${
                            (draft.api.maxTokens || 16384) === preset
                              ? 'bg-sky-500/18 border-sky-500/50 text-sky-600 dark:text-sky-300 font-semibold'
                              : 'opacity-70 hover:opacity-100'
                          }`}
                          style={
                            (draft.api.maxTokens || 16384) !== preset
                              ? { borderColor: 'var(--border-subtle)' }
                              : undefined
                          }
                        >
                          {preset / 1024}K
                        </button>
                      ))}
                      <input
                        type="number"
                        min={1024}
                        max={65536}
                        step={1024}
                        value={draft.api.maxTokens || 16384}
                        onChange={(e) => {
                          const v = Math.max(1024, Math.min(65536, Number(e.target.value) || 16384))
                          setDraft((d) => ({ ...d, api: { ...d.api, maxTokens: v } }))
                        }}
                        className="w-20 px-2 py-1 rounded-lg border text-xs bg-transparent outline-none text-center"
                        style={{ borderColor: 'var(--border-subtle)' }}
                      />
                    </div>
                  </div>
                  <div className="flex items-center justify-between">
                    <div>
                      <div className="text-sm font-medium">允许 AI 查看、修改并保存历史记录</div>
                      <div className="text-xs opacity-60 mt-0.5">AI 可调用记忆工具检索旧题、更新笔记与易错点</div>
                    </div>
                    <ToggleSwitch
                      checked={draft.api.enableMemoryTools}
                      onChange={(v) => setDraft((d) => ({ ...d, api: { ...d.api, enableMemoryTools: v } }))}
                    />
                  </div>
                  <div className="flex items-center justify-between">
                    <div>
                      <div className="text-sm font-medium">提问时自动召回历史同类错题</div>
                      <div className="text-xs opacity-60 mt-0.5">结合向量记忆库提前提醒过往马虎点</div>
                    </div>
                    <ToggleSwitch
                      checked={draft.api.autoRagRecall}
                      onChange={(v) => setDraft((d) => ({ ...d, api: { ...d.api, autoRagRecall: v } }))}
                    />
                  </div>
                </div>

                <div className="pt-2 flex items-center gap-3 flex-wrap">
                  <button
                    onClick={() => void handleTestApi()}
                    disabled={testing}
                    className="px-4 py-2 rounded-xl border text-xs font-medium hover:bg-slate-500/10"
                    style={{ borderColor: 'var(--border-subtle)' }}
                  >
                    {testing ? '测试中…' : '测试 API 连通性'}
                  </button>
                  {apiTest && (
                    <span
                      className={`flex items-center gap-1.5 text-xs ${
                        apiTest.ok ? 'text-emerald-600 dark:text-emerald-400' : 'text-rose-500'
                      }`}
                    >
                      {apiTest.ok ? <CheckCircle2 className="w-4 h-4" /> : <AlertCircle className="w-4 h-4" />}
                      {apiTest.message} ({apiTest.latencyMs}ms)
                    </span>
                  )}
                </div>
              </>
            )}

            {/* 2. ACP 协议连接 */}
            {section === 'acp' && (
              <>
                <div
                  className="p-4 rounded-xl border flex items-center justify-between gap-4"
                  style={{ backgroundColor: 'var(--bg-canvas)', borderColor: 'var(--border-subtle)' }}
                >
                  <div>
                    <div className="text-sm font-medium flex items-center gap-2">
                      <span className={`w-2 h-2 rounded-full ${acpStatus.connected ? 'bg-emerald-500' : 'bg-slate-400'}`} />
                      <span>
                        {acpStatus.connected
                          ? `已连接：${acpStatus.agentName || acpStatus.profileName}`
                          : '尚未连接 ACP Agent'}
                      </span>
                    </div>
                    <div className="text-xs opacity-60 mt-1">
                      {acpStatus.connected
                        ? acpStatus.supportsImage
                          ? '支持原生 image 内容块传图'
                          : '未声明原生图像块（已自动切换本地路径传图）'
                        : acpStatus.error || '选择下方模板或填写自定义 ACP 启动命令后点击连接'}
                    </div>
                  </div>
                  {acpStatus.connected ? (
                    <button
                      onClick={() => void disconnectAcp()}
                      className="px-3.5 py-2 rounded-xl bg-rose-500/15 text-rose-600 dark:text-rose-300 text-xs font-medium shrink-0"
                    >
                      断开连接
                    </button>
                  ) : (
                    <button
                      onClick={async () => {
                        await saveAll(true)
                        await connectAcp(draft.acp.activeProfileId)
                      }}
                      className="px-3.5 py-2 rounded-xl bg-emerald-600 text-white text-xs font-medium hover:bg-emerald-500 shrink-0"
                    >
                      保存并连接
                    </button>
                  )}
                </div>

                <label className="block space-y-1.5">
                  <span className="text-xs font-medium opacity-70">预设 / 配置模板</span>
                  <select
                    value={activeProfile.id}
                    onChange={(e) => setDraft((d) => ({ ...d, acp: { ...d.acp, activeProfileId: e.target.value } }))}
                    className={inputCls}
                    style={{ borderColor: 'var(--border-subtle)' }}
                  >
                    {draft.acp.profiles.map((p) => (
                      <option key={p.id} value={p.id} className="text-slate-900">
                        {p.name}
                      </option>
                    ))}
                  </select>
                </label>

                <div className="grid grid-cols-2 gap-4">
                  <label className="space-y-1.5">
                    <span className="text-xs font-medium opacity-70">启动命令</span>
                    <input
                      value={activeProfile.command}
                      onChange={(e) => patchProfile({ command: e.target.value })}
                      placeholder="gemini / claude-code-acp / opencode"
                      className={`${inputCls} font-mono`}
                      style={{ borderColor: 'var(--border-subtle)' }}
                    />
                  </label>
                  <label className="space-y-1.5">
                    <span className="text-xs font-medium opacity-70">启动参数（空格分隔）</span>
                    <input
                      value={activeProfile.args.join(' ')}
                      onChange={(e) =>
                        patchProfile({
                          args: e.target.value
                            .split(/\s+/)
                            .map((s) => s.trim())
                            .filter(Boolean)
                        })
                      }
                      placeholder="--acp"
                      className={`${inputCls} font-mono`}
                      style={{ borderColor: 'var(--border-subtle)' }}
                    />
                  </label>
                </div>

                <label className="block space-y-1.5">
                  <span className="text-xs font-medium opacity-70">工作目录（留空则默认挂载本地记忆库，方便 ACP 读写笔记）</span>
                  <input
                    value={activeProfile.cwd}
                    onChange={(e) => patchProfile({ cwd: e.target.value })}
                    placeholder={vaultPath || '默认使用本地记忆库目录'}
                    className={`${inputCls} font-mono`}
                    style={{ borderColor: 'var(--border-subtle)' }}
                  />
                </label>

                <div className="pt-3 border-t space-y-3" style={{ borderColor: 'var(--border-subtle)' }}>
                  <div className="flex items-center justify-between">
                    <div>
                      <div className="text-sm font-medium">向 ACP 子进程注入本地代理</div>
                      <div className="text-xs opacity-60 mt-0.5">自动写入 HTTP_PROXY / HTTPS_PROXY 环境变量</div>
                    </div>
                    <ToggleSwitch
                      checked={draft.acp.proxy.enabled}
                      onChange={(v) =>
                        setDraft((d) => ({ ...d, acp: { ...d.acp, proxy: { ...d.acp.proxy, enabled: v } } }))
                      }
                    />
                  </div>
                  {draft.acp.proxy.enabled && (
                    <input
                      value={draft.acp.proxy.url}
                      onChange={(e) =>
                        setDraft((d) => ({ ...d, acp: { ...d.acp, proxy: { ...d.acp.proxy, url: e.target.value } } }))
                      }
                      placeholder="http://127.0.0.1:7897"
                      className={`${inputCls} font-mono`}
                      style={{ borderColor: 'var(--border-subtle)' }}
                    />
                  )}
                </div>
              </>
            )}

            {/* 3. 向量模型 API */}
            {section === 'embedding' && (
              <>
                <div className="flex items-center justify-between">
                  <div>
                    <div className="text-sm font-medium">启用向量模型 API (Embedding)</div>
                    <div className="text-xs opacity-60 mt-0.5">
                      自动将历史记录向量化存储；关闭时自动使用本地词法检索
                    </div>
                  </div>
                  <ToggleSwitch
                    checked={draft.embedding.enabled}
                    onChange={(v) => setDraft((d) => ({ ...d, embedding: { ...d.embedding, enabled: v } }))}
                  />
                </div>

                <div className="pt-4 border-t space-y-4" style={{ borderColor: 'var(--border-subtle)' }}>
                  <div className="flex items-center justify-between">
                    <span className="text-sm">复用 API 页的 Base URL 与 Key</span>
                    <ToggleSwitch
                      checked={draft.embedding.reuseApiAuth}
                      onChange={(v) => setDraft((d) => ({ ...d, embedding: { ...d.embedding, reuseApiAuth: v } }))}
                    />
                  </div>

                  {!draft.embedding.reuseApiAuth && (
                    <div className="grid grid-cols-2 gap-4">
                      <label className="space-y-1.5">
                        <span className="text-xs font-medium opacity-70">Embedding Base URL</span>
                        <input
                          value={draft.embedding.baseUrl}
                          onChange={(e) =>
                            setDraft((d) => ({ ...d, embedding: { ...d.embedding, baseUrl: e.target.value } }))
                          }
                          placeholder="https://api.siliconflow.cn/v1"
                          className={inputCls}
                          style={{ borderColor: 'var(--border-subtle)' }}
                        />
                      </label>
                      <label className="space-y-1.5">
                        <span className="text-xs font-medium opacity-70">Embedding API Key</span>
                        <input
                          type="password"
                          value={draft.embedding.apiKey}
                          onChange={(e) =>
                            setDraft((d) => ({ ...d, embedding: { ...d.embedding, apiKey: e.target.value } }))
                          }
                          placeholder="sk-..."
                          className={inputCls}
                          style={{ borderColor: 'var(--border-subtle)' }}
                        />
                      </label>
                    </div>
                  )}

                  <div className="grid grid-cols-3 gap-4">
                    <div className="col-span-2 space-y-1.5">
                      <span className="text-xs font-medium opacity-70">向量模型名称（可拉取选择或手填）</span>
                      <ModelPickerInput
                        value={draft.embedding.model}
                        models={embModelList.length > 0 ? embModelList : draft.api.availableModels || []}
                        loading={fetchingEmbModels}
                        placeholder="text-embedding-3-small / BAAI/bge-m3"
                        onChange={(val) =>
                          setDraft((d) => ({ ...d, embedding: { ...d.embedding, model: val } }))
                        }
                        onRefresh={() => void handleFetchEmbModels()}
                      />
                    </div>
                    <label className="space-y-1.5">
                      <span className="text-xs font-medium opacity-70">召回数量 Top-K</span>
                      <input
                        type="number"
                        min={1}
                        max={10}
                        value={draft.embedding.topK}
                        onChange={(e) =>
                          setDraft((d) => ({
                            ...d,
                            embedding: { ...d.embedding, topK: Number(e.target.value) || 4 }
                          }))
                        }
                        className={inputCls}
                        style={{ borderColor: 'var(--border-subtle)' }}
                      />
                    </label>
                  </div>

                  <div className="flex items-center justify-between">
                    <span className="text-sm">向量请求跟随 API 本地代理</span>
                    <ToggleSwitch
                      checked={draft.embedding.useProxy}
                      onChange={(v) => setDraft((d) => ({ ...d, embedding: { ...d.embedding, useProxy: v } }))}
                    />
                  </div>
                </div>

                <div className="pt-2 flex items-center gap-3 flex-wrap">
                  <button
                    onClick={() => void handleTestEmbedding()}
                    disabled={testing}
                    className="px-4 py-2 rounded-xl border text-xs font-medium hover:bg-slate-500/10"
                    style={{ borderColor: 'var(--border-subtle)' }}
                  >
                    测试向量接口
                  </button>
                  <button
                    onClick={() => void handleReindexAll()}
                    disabled={reindexing || !draft.embedding.enabled}
                    className="flex items-center gap-1.5 px-4 py-2 rounded-xl bg-violet-600 text-white text-xs font-medium hover:bg-violet-500 disabled:opacity-45"
                  >
                    <RefreshCw className={`w-3.5 h-3.5 ${reindexing ? 'animate-spin' : ''}`} />
                    {reindexing ? '全库重建中…' : '全库重建向量索引'}
                  </button>
                  {embTest && (
                    <span
                      className={`text-xs ${embTest.ok ? 'text-emerald-600 dark:text-emerald-400' : 'text-rose-500'}`}
                    >
                      {embTest.message} ({embTest.latencyMs}ms)
                    </span>
                  )}
                </div>
              </>
            )}

            {/* 4. 自定义科目管理 */}
            {section === 'subjects' && (
              <div className="space-y-4">
                <div className="flex items-center justify-between">
                  <p className="text-xs opacity-65">
                    自由修改科目名称、简称、颜色及 AI 查错防坑重点，也可随时新增任意课程。
                  </p>
                  <button
                    onClick={addSubject}
                    className="flex items-center gap-1.5 px-3.5 py-1.5 rounded-xl bg-sky-600 text-white text-xs font-medium hover:bg-sky-500 shrink-0"
                  >
                    <Plus className="w-3.5 h-3.5" /> 添加科目
                  </button>
                </div>

                <div className="space-y-3">
                  {draft.subjects.map((subj) => (
                    <div
                      key={subj.id}
                      className="p-3.5 rounded-xl border space-y-2.5"
                      style={{ backgroundColor: 'var(--bg-canvas)', borderColor: 'var(--border-subtle)' }}
                    >
                      <div className="flex items-center gap-2.5">
                        <input
                          type="color"
                          value={subj.color}
                          onChange={(e) => patchSubject(subj.id, { color: e.target.value })}
                          className="w-7 h-7 rounded-lg border-0 bg-transparent cursor-pointer shrink-0"
                          title="科目颜色"
                        />
                        <input
                          value={subj.name}
                          onChange={(e) => patchSubject(subj.id, { name: e.target.value })}
                          placeholder="科目全称（如：模拟电子技术）"
                          className="flex-1 px-2.5 py-1.5 rounded-lg border bg-transparent text-sm font-medium outline-none focus:border-sky-500"
                          style={{ borderColor: 'var(--border-subtle)' }}
                        />
                        <input
                          value={subj.short}
                          onChange={(e) => patchSubject(subj.id, { short: e.target.value })}
                          placeholder="简称（顶栏显示）"
                          className="w-24 px-2.5 py-1.5 rounded-lg border bg-transparent text-xs outline-none focus:border-sky-500"
                          style={{ borderColor: 'var(--border-subtle)' }}
                        />
                        <button
                          onClick={() => removeSubject(subj.id)}
                          className="p-1.5 rounded-lg hover:bg-rose-500/15 text-rose-500/75 hover:text-rose-500 shrink-0"
                          title="删除此科目"
                        >
                          <Trash2 className="w-4 h-4" />
                        </button>
                      </div>
                      <input
                        value={subj.pitfallHints}
                        onChange={(e) => patchSubject(subj.id, { pitfallHints: e.target.value })}
                        placeholder="AI 帮查马虎时重点核查的学科易错点…"
                        className="w-full px-2.5 py-1.5 rounded-lg border bg-transparent text-xs opacity-85 outline-none focus:border-sky-500"
                        style={{ borderColor: 'var(--border-subtle)' }}
                      />
                    </div>
                  ))}
                </div>
              </div>
            )}

            {/* 5. 界面字号、主题与数位板 */}
            {section === 'appearance' && (
              <>
                {/* 文字大小设置 */}
                <div className="space-y-3">
                  <div className="flex items-center justify-between">
                    <div>
                      <div className="text-sm font-medium">文字大小</div>
                      <div className="text-xs opacity-60 mt-0.5">实时调节对话正文、输入框及界面整体字号</div>
                    </div>
                    <span className="text-sm font-mono font-semibold text-sky-600 dark:text-sky-300">
                      {draft.canvas.fontSize} px
                    </span>
                  </div>

                  <div className="flex items-center gap-3">
                    <div className="flex gap-1.5">
                      {(
                        [
                          [13, '紧凑'],
                          [14, '标准'],
                          [16, '舒适'],
                          [18, '大字']
                        ] as const
                      ).map(([sz, label]) => (
                        <button
                          key={sz}
                          onClick={() => updateFontSize(sz)}
                          className={`px-3 py-1.5 rounded-xl border text-xs transition ${
                            draft.canvas.fontSize === sz
                              ? 'bg-sky-500/15 border-sky-500/40 text-sky-600 dark:text-sky-300 font-medium'
                              : 'hover:bg-slate-500/8'
                          }`}
                          style={draft.canvas.fontSize !== sz ? { borderColor: 'var(--border-subtle)' } : undefined}
                        >
                          {label}
                        </button>
                      ))}
                    </div>
                    <input
                      type="range"
                      min={12}
                      max={20}
                      step={1}
                      value={draft.canvas.fontSize}
                      onChange={(e) => updateFontSize(Number(e.target.value))}
                      className="flex-1 accent-sky-600"
                    />
                  </div>
                </div>

                {/* 护眼主题与底纹 */}
                <div className="pt-4 border-t grid grid-cols-2 gap-4" style={{ borderColor: 'var(--border-subtle)' }}>
                  <div className="space-y-1.5">
                    <span className="text-xs font-medium opacity-70">外观主题</span>
                    <div className="grid grid-cols-2 gap-2">
                      <button
                        onClick={() => setDraft((d) => ({ ...d, canvas: { ...d.canvas, theme: 'paper' } }))}
                        className={`flex items-center justify-center gap-1.5 py-2 rounded-xl border text-xs ${
                          draft.canvas.theme === 'paper'
                            ? 'bg-sky-500/15 border-sky-500/40 text-sky-600 font-medium'
                            : ''
                        }`}
                        style={draft.canvas.theme !== 'paper' ? { borderColor: 'var(--border-subtle)' } : undefined}
                      >
                        <Sun className="w-3.5 h-3.5" /> 温润纸白
                      </button>
                      <button
                        onClick={() => setDraft((d) => ({ ...d, canvas: { ...d.canvas, theme: 'ink' } }))}
                        className={`flex items-center justify-center gap-1.5 py-2 rounded-xl border text-xs ${
                          draft.canvas.theme === 'ink'
                            ? 'bg-sky-500/15 border-sky-500/40 text-sky-300 font-medium'
                            : ''
                        }`}
                        style={draft.canvas.theme !== 'ink' ? { borderColor: 'var(--border-subtle)' } : undefined}
                      >
                        <Moon className="w-3.5 h-3.5" /> 柔墨暗色
                      </button>
                    </div>
                  </div>

                  <label className="space-y-1.5">
                    <span className="text-xs font-medium opacity-70">画布底纹</span>
                    <select
                      value={draft.canvas.grid}
                      onChange={(e) =>
                        setDraft((d) => ({
                          ...d,
                          canvas: { ...d.canvas, grid: e.target.value as 'dot' | 'coord' | 'blank' }
                        }))
                      }
                      className={inputCls}
                      style={{ borderColor: 'var(--border-subtle)' }}
                    >
                      <option value="dot" className="text-slate-900">点阵纸</option>
                      <option value="coord" className="text-slate-900">坐标网格</option>
                      <option value="blank" className="text-slate-900">纯白无格</option>
                    </select>
                  </label>
                </div>

                {/* 悬板笔尖光标预设与大小（OneNote 风格） */}
                <div className="pt-4 border-t space-y-3" style={{ borderColor: 'var(--border-subtle)' }}>
                  <div className="flex items-center justify-between">
                    <div>
                      <div className="text-sm font-medium">悬板笔尖点样式（OneNote 风格）</div>
                      <div className="text-xs opacity-60 mt-0.5">进入绘画区自动隐藏系统鼠标，显示跟手笔尖点</div>
                    </div>
                    <span className="text-xs font-mono font-semibold text-sky-600 dark:text-sky-300">
                      {draft.canvas.cursorSize ?? 8} px
                    </span>
                  </div>

                  <div className="grid grid-cols-4 gap-2">
                    {(
                      [
                        ['dot', '实心墨点'],
                        ['ring', '空心圆环'],
                        ['crossdot', '精准准星'],
                        ['glow', '柔光高亮']
                      ] as Array<[CursorPreset, string]>
                    ).map(([preset, label]) => {
                      const active = (draft.canvas.cursorPreset || 'dot') === preset
                      const sz = Math.min(18, Math.max(6, draft.canvas.cursorSize ?? 8))
                      return (
                        <button
                          key={preset}
                          type="button"
                          onClick={() =>
                            setDraft((d) => ({ ...d, canvas: { ...d.canvas, cursorPreset: preset } }))
                          }
                          className={`flex flex-col items-center gap-2 py-2.5 px-2 rounded-xl border text-xs transition ${
                            active
                              ? 'bg-sky-500/15 border-sky-500/45 text-sky-600 dark:text-sky-300 font-medium'
                              : 'hover:bg-slate-500/8'
                          }`}
                          style={!active ? { borderColor: 'var(--border-subtle)' } : undefined}
                        >
                          <div className="h-6 flex items-center justify-center">
                            {preset === 'dot' && (
                              <span
                                className="rounded-full bg-current shadow-sm"
                                style={{ width: sz, height: sz }}
                              />
                            )}
                            {preset === 'ring' && (
                              <span
                                className="rounded-full border-2 border-current"
                                style={{ width: sz + 4, height: sz + 4 }}
                              />
                            )}
                            {preset === 'crossdot' && (
                              <span className="relative flex items-center justify-center" style={{ width: sz + 10, height: sz + 10 }}>
                                <span className="absolute w-full h-[1.5px] bg-current opacity-60" />
                                <span className="absolute h-full w-[1.5px] bg-current opacity-60" />
                                <span
                                  className="rounded-full bg-current relative"
                                  style={{ width: Math.max(4, Math.round(sz * 0.55)), height: Math.max(4, Math.round(sz * 0.55)) }}
                                />
                              </span>
                            )}
                            {preset === 'glow' && (
                              <span
                                className="rounded-full bg-sky-500"
                                style={{
                                  width: sz,
                                  height: sz,
                                  boxShadow: '0 0 0 4px rgba(14, 165, 233, 0.25)'
                                }}
                              />
                            )}
                          </div>
                          <span>{label}</span>
                        </button>
                      )
                    })}
                  </div>

                  <div className="flex items-center gap-3">
                    <span className="text-xs opacity-65 shrink-0">笔尖点大小</span>
                    <input
                      type="range"
                      min={4}
                      max={24}
                      step={1}
                      value={draft.canvas.cursorSize ?? 8}
                      onChange={(e) =>
                        setDraft((d) => ({
                          ...d,
                          canvas: { ...d.canvas, cursorSize: Number(e.target.value) }
                        }))
                      }
                      className="flex-1 accent-sky-600"
                    />
                  </div>
                </div>

                {/* 数位板三键独立映射 + 按键实测识别框 */}
                <div className="pt-4 border-t space-y-4" style={{ borderColor: 'var(--border-subtle)' }}>
                  <div className="space-y-2.5">
                    <div className="flex items-center justify-between gap-2">
                      <div>
                        <div className="text-sm font-medium">数位板笔侧键独立映射</div>
                        <div className="text-xs opacity-60 mt-0.5">
                          把笔上两个按键拆开绑定不同功能，避免两个键全是擦除
                        </div>
                      </div>
                      <div
                        onPointerDown={(e) => {
                          e.preventDefault()
                          const isEraser = e.pointerType === 'pen' && (e.button === 5 || (e.buttons & 32) !== 0)
                          const isRight = e.button === 2 || (e.pointerType === 'pen' && e.buttons === 2)
                          const isMiddle = e.button === 1
                          if (isEraser) {
                            setDetectedPenSlot('eraserButton')
                            setDetectedPenInfo('已识别：Windows Ink 橡皮键 (eraser / button=5)')
                          } else if (isRight) {
                            setDetectedPenSlot('rightButton')
                            setDetectedPenInfo('已识别：右键信号 (button=2)')
                          } else if (isMiddle) {
                            setDetectedPenSlot('middleButton')
                            setDetectedPenInfo('已识别：中键信号 (button=1)')
                          } else {
                            setDetectedPenSlot(null)
                            setDetectedPenInfo(`普通笔尖落笔 (button=${e.button}, buttons=${e.buttons})`)
                          }
                        }}
                        onContextMenu={(e) => e.preventDefault()}
                        className="px-3 py-2 rounded-xl border border-dashed text-[11px] cursor-crosshair select-none text-center hover:border-sky-500/60 transition"
                        style={{ borderColor: 'var(--border-subtle)', backgroundColor: 'var(--bg-canvas)' }}
                        title="拿数位板笔按住侧键轻点这里即可实时探测键码"
                      >
                        {detectedPenInfo || '拿笔按侧键点此框实测识别'}
                      </div>
                    </div>

                    <div className="grid grid-cols-3 gap-3">
                      {(
                        [
                          ['rightButton', '侧键 A（右键 button=2）'],
                          ['eraserButton', '侧键 B（Ink 橡皮键）'],
                          ['middleButton', '中键（button=1）']
                        ] as const
                      ).map(([slotKey, label]) => {
                        const pb = draft.canvas.penButtons || {
                          rightButton: draft.canvas.sideButtonAction || 'eraser',
                          eraserButton: 'pan',
                          middleButton: 'pan'
                        }
                        const highlighted = detectedPenSlot === slotKey
                        return (
                          <label key={slotKey} className="space-y-1.5">
                            <span
                              className={`text-xs font-medium ${highlighted ? 'text-sky-600 dark:text-sky-300' : 'opacity-70'}`}
                            >
                              {label}
                            </span>
                            <select
                              value={pb[slotKey]}
                              onChange={(e) => {
                                const val = e.target.value as PenSideButtonAction
                                setDraft((d) => ({
                                  ...d,
                                  canvas: {
                                    ...d.canvas,
                                    sideButtonAction: slotKey === 'rightButton' ? val : d.canvas.sideButtonAction,
                                    penButtons: { ...pb, [slotKey]: val }
                                  }
                                }))
                              }}
                              className={`${inputCls} ${highlighted ? 'ring-2 ring-sky-500/50 border-sky-500' : ''}`}
                              style={!highlighted ? { borderColor: 'var(--border-subtle)' } : undefined}
                            >
                              <option value="eraser" className="text-slate-900">整笔橡皮擦</option>
                              <option value="pan" className="text-slate-900">拖动画布平移</option>
                              <option value="region_select" className="text-slate-900">局部框选发 AI</option>
                              <option value="red_pen" className="text-slate-900">临时红笔批注</option>
                              <option value="undo" className="text-slate-900">撤销上一步</option>
                              <option value="none" className="text-slate-900">无动作</option>
                            </select>
                          </label>
                        )
                      })}
                    </div>
                  </div>

                  <div className="grid grid-cols-2 gap-3">
                    <label className="space-y-1.5">
                      <span className="text-xs font-medium opacity-70">区域截屏快捷键</span>
                      <input
                        value={draft.canvas.captureShortcut}
                        onChange={(e) =>
                          setDraft((d) => ({ ...d, canvas: { ...d.canvas, captureShortcut: e.target.value } }))
                        }
                        className={`${inputCls} font-mono`}
                        style={{ borderColor: 'var(--border-subtle)' }}
                      />
                    </label>
                    <label className="space-y-1.5">
                      <span className="text-xs font-medium opacity-70">悬浮球切换快捷键</span>
                      <input
                        value={draft.canvas.floatBallShortcut || 'Alt+M'}
                        onChange={(e) =>
                          setDraft((d) => ({ ...d, canvas: { ...d.canvas, floatBallShortcut: e.target.value } }))
                        }
                        placeholder="Alt+M"
                        className={`${inputCls} font-mono`}
                        style={{ borderColor: 'var(--border-subtle)' }}
                      />
                    </label>
                  </div>

                  <div className="grid grid-cols-2 gap-4">
                    <label className="space-y-1.5">
                      <span className="text-xs font-medium opacity-70">
                        压感灵敏度 ({draft.canvas.pressureSensitivity.toFixed(2)})
                      </span>
                      <input
                        type="range"
                        min={0.3}
                        max={1.5}
                        step={0.05}
                        value={draft.canvas.pressureSensitivity}
                        onChange={(e) =>
                          setDraft((d) => ({
                            ...d,
                            canvas: { ...d.canvas, pressureSensitivity: Number(e.target.value) }
                          }))
                        }
                        className="w-full accent-sky-600"
                      />
                    </label>
                    <label className="space-y-1.5">
                      <span className="text-xs font-medium opacity-70">
                        笔迹防抖 ({Math.round(draft.canvas.smoothing * 100)}%)
                      </span>
                      <input
                        type="range"
                        min={0}
                        max={0.85}
                        step={0.05}
                        value={draft.canvas.smoothing}
                        onChange={(e) =>
                          setDraft((d) => ({
                            ...d,
                            canvas: { ...d.canvas, smoothing: Number(e.target.value) }
                          }))
                        }
                        className="w-full accent-sky-600"
                      />
                    </label>
                  </div>

                  <label className="block space-y-1.5">
                    <span className="text-xs font-medium opacity-70">自定义 AI 导师额外指令（可选）</span>
                    <textarea
                      rows={2}
                      value={draft.customSystemPrompt}
                      onChange={(e) => setDraft((d) => ({ ...d, customSystemPrompt: e.target.value }))}
                      placeholder="例如：优先使用考研数一常用解题套路，回复尽量凝练…"
                      className={inputCls}
                      style={{ borderColor: 'var(--border-subtle)' }}
                    />
                  </label>

                  <div
                    className="p-3 rounded-xl border flex items-center justify-between gap-3"
                    style={{ backgroundColor: 'var(--bg-canvas)', borderColor: 'var(--border-subtle)' }}
                  >
                    <div className="min-w-0">
                      <div className="text-xs font-medium">本地数据与向量库目录</div>
                      <div className="text-[11px] opacity-60 truncate font-mono mt-0.5">{vaultPath}</div>
                    </div>
                    <button
                      onClick={() => void window.cwk.openVaultFolder()}
                      className="flex items-center gap-1.5 px-3 py-1.5 rounded-lg border text-xs hover:bg-slate-500/10 shrink-0"
                      style={{ borderColor: 'var(--border-subtle)' }}
                    >
                      <FolderOpen className="w-3.5 h-3.5" /> 打开
                    </button>
                  </div>
                </div>
              </>
            )}
          </div>

          <div
            className="px-6 py-3.5 border-t flex items-center justify-end gap-2.5 shrink-0"
            style={{ borderColor: 'var(--border-subtle)' }}
          >
            <button onClick={handleClose} className="px-4 py-2 rounded-xl text-xs hover:bg-slate-500/10">
              取消
            </button>
            <button
              onClick={async () => {
                await saveAll()
                setActiveModal('none')
              }}
              className="px-5 py-2 rounded-xl bg-slate-900 text-white dark:bg-slate-100 dark:text-slate-900 text-xs font-medium hover:opacity-90"
            >
              保存设置
            </button>
          </div>
        </div>
      </div>
    </div>
  )
}

const ModelPickerInput: React.FC<{
  value: string
  models: string[]
  loading: boolean
  placeholder: string
  onChange: (val: string) => void
  onRefresh: () => void
}> = ({ value, models, loading, placeholder, onChange, onRefresh }) => {
  const [open, setOpen] = useState(false)
  const [filter, setFilter] = useState('')

  const filtered = filter.trim()
    ? models.filter((m) => m.toLowerCase().includes(filter.trim().toLowerCase()))
    : models

  return (
    <div className="relative">
      <div className="flex items-center gap-1.5">
        <div
          className="flex-1 flex items-center rounded-xl border px-2.5 focus-within:border-sky-500 transition-colors"
          style={{ borderColor: 'var(--border-subtle)' }}
        >
          <input
            value={value}
            onChange={(e) => onChange(e.target.value)}
            onFocus={() => models.length > 0 && setOpen(true)}
            placeholder={placeholder}
            className="flex-1 py-2 bg-transparent text-sm font-mono outline-none min-w-0"
          />
          <button
            type="button"
            onClick={() => {
              if (models.length === 0 && !loading) {
                onRefresh()
                setOpen(true)
              } else {
                setOpen((o) => !o)
              }
            }}
            className="p-1 rounded-lg hover:bg-slate-500/12 opacity-65 hover:opacity-100 shrink-0"
            title={models.length > 0 ? `展开模型列表 (${models.length})` : '点击拉取可用模型'}
          >
            <ChevronDown className={`w-4 h-4 transition-transform ${open ? 'rotate-180' : ''}`} />
          </button>
        </div>

        <button
          type="button"
          disabled={loading}
          onClick={() => {
            onRefresh()
            setOpen(true)
          }}
          className="px-2.5 py-2 rounded-xl border hover:bg-slate-500/10 text-xs flex items-center gap-1 shrink-0 disabled:opacity-45"
          style={{ borderColor: 'var(--border-subtle)' }}
          title="从接口拉取最新可用模型列表"
        >
          <RefreshCw className={`w-3.5 h-3.5 ${loading ? 'animate-spin text-sky-500' : ''}`} />
          <span>拉取</span>
        </button>
      </div>

      {open && (
        <>
          <div className="fixed inset-0 z-20" onClick={() => setOpen(false)} />
          <div
            className="absolute left-0 right-0 top-full mt-1.5 z-30 rounded-xl border shadow-xl overflow-hidden"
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
                value={filter}
                onChange={(e) => setFilter(e.target.value)}
                placeholder={`搜索模型（共 ${models.length} 个）…`}
                className="flex-1 bg-transparent text-xs outline-none"
                autoFocus
              />
            </div>

            <div className="max-h-56 overflow-y-auto p-1">
              {loading ? (
                <div className="py-5 text-center text-xs opacity-60">正在拉取可用模型列表…</div>
              ) : filtered.length === 0 ? (
                <div className="py-5 text-center text-xs opacity-55">
                  {models.length === 0 ? '暂无已拉取模型，请先点右侧「拉取」或测试连通性' : '没有匹配的模型'}
                </div>
              ) : (
                filtered.map((m) => {
                  const active = m === value
                  return (
                    <button
                      key={m}
                      type="button"
                      onClick={() => {
                        onChange(m)
                        setOpen(false)
                        setFilter('')
                      }}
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
      )}
    </div>
  )
}

const ToggleSwitch: React.FC<{ checked: boolean; onChange: (val: boolean) => void }> = ({
  checked,
  onChange
}) => (
  <button
    type="button"
    role="switch"
    aria-checked={checked}
    onClick={() => onChange(!checked)}
    className={`relative inline-flex h-6 w-11 shrink-0 items-center rounded-full transition-colors ${
      checked ? 'bg-sky-600' : 'bg-slate-400/40'
    }`}
  >
    <span
      className={`inline-block h-4 w-4 transform rounded-full bg-white shadow transition-transform ${
        checked ? 'translate-x-6' : 'translate-x-1'
      }`}
    />
  </button>
)
