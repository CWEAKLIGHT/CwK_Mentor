import crypto from 'crypto'
import type {
  AppSettings,
  MentorStreamEvent,
  ReaderAiAskPayload,
  ReaderAiStreamEvent,
  SendMentorPayload,
  StudyRecord,
  TestConnectionResult,
  ToolEventBadge,
  VectorSearchHit
} from '../../shared/types'
import type { VaultStore } from '../vault/vaultStore'
import { requestJson, requestSseStream } from './httpProxy'
import { executeMemoryTool, MEMORY_OPENAI_TOOLS } from './memoryTools'
import { buildSystemPrompt } from './prompts'

interface OpenAiToolCallAcc {
  id: string
  name: string
  arguments: string
}

/**
 * 识别不支持 temperature 或要求 max_completion_tokens 的推理系列模型
 */
export function isReasoningModelName(model: string): boolean {
  const m = model.trim().toLowerCase()
  return (
    /^o[134]($|[-._])/.test(m) ||
    /^gpt-5($|[-._])/.test(m) ||
    m.includes('deepseek-reasoner') ||
    m.includes('deepseek-r1')
  )
}

export function buildChatRequestBody(params: {
  model: string
  messages: Array<Record<string, any>>
  temperature?: number
  maxTokens?: number
  stream: boolean
  tools?: readonly unknown[]
}): Record<string, any> {
  const model = params.model || 'gpt-4o'
  const reasoning = isReasoningModelName(model)
  const body: Record<string, any> = {
    model,
    messages: params.messages,
    stream: params.stream
  }
  if (reasoning) {
    if (params.maxTokens) body.max_completion_tokens = params.maxTokens
  } else {
    body.temperature = params.temperature ?? 0.3
    if (params.maxTokens) body.max_tokens = params.maxTokens
  }
  if (params.tools && params.tools.length > 0) {
    body.tools = params.tools
    body.tool_choice = 'auto'
  }
  return body
}

function resolveChatCompletionsUrl(baseUrl: string): string {
  const clean = baseUrl.trim().replace(/\/+$/, '')
  if (clean.endsWith('/chat/completions')) return clean
  return `${clean}/chat/completions`
}

function resolveModelsUrl(baseUrl: string): string {
  const clean = baseUrl.trim().replace(/\/+$/, '')
  if (clean.endsWith('/chat/completions')) {
    return clean.replace(/\/chat\/completions$/, '/models')
  }
  if (clean.endsWith('/embeddings')) {
    return clean.replace(/\/embeddings$/, '/models')
  }
  return `${clean}/models`
}

export async function fetchAvailableModels(
  settings: AppSettings,
  target: 'api' | 'embedding' = 'api'
): Promise<string[]> {
  const useEmbOwn = target === 'embedding' && !settings.embedding.reuseApiAuth
  const baseUrl = useEmbOwn ? settings.embedding.baseUrl : settings.api.baseUrl
  const apiKey = useEmbOwn ? settings.embedding.apiKey : settings.api.apiKey
  const proxy =
    target === 'embedding'
      ? settings.embedding.useProxy
        ? settings.api.proxy
        : undefined
      : settings.api.proxy

  if (!baseUrl.trim()) throw new Error('请先填写接口地址 (Base URL)')
  if (!apiKey.trim()) throw new Error('请先填写 API Key')

  const res = await requestJson<{ data?: Array<{ id?: string }> }>({
    url: resolveModelsUrl(baseUrl),
    method: 'GET',
    headers: {
      Authorization: `Bearer ${apiKey.trim()}`
    },
    proxy,
    timeoutMs: 18_000
  })

  const rawList = Array.isArray(res.data?.data) ? res.data.data : []
  const unique = Array.from(
    new Set(
      rawList
        .map((m) => (typeof m?.id === 'string' ? m.id.trim() : ''))
        .filter(Boolean)
    )
  ).sort((a, b) => a.localeCompare(b))

  if (target === 'embedding') {
    // 把 embedding 类模型优先排在前面，同时保留全部模型供自由选择
    return unique.sort((a, b) => {
      const ae = /embed|bge|m3e|e5|gte|rerank/i.test(a) ? 0 : 1
      const be = /embed|bge|m3e|e5|gte|rerank/i.test(b) ? 0 : 1
      if (ae !== be) return ae - be
      return a.localeCompare(b)
    })
  }
  return unique
}

export async function testDirectApiConnection(settings: AppSettings): Promise<TestConnectionResult> {
  const { api } = settings
  if (!api.baseUrl.trim()) {
    return { ok: false, latencyMs: 0, message: '请先填写 API Base URL' }
  }
  if (!api.apiKey.trim()) {
    return { ok: false, latencyMs: 0, message: '请先填写 API Key' }
  }
  const t0 = Date.now()
  const headers: Record<string, string> = {
    Authorization: `Bearer ${api.apiKey.trim()}`
  }

  try {
    const models = await fetchAvailableModels(settings, 'api')
    return {
      ok: true,
      latencyMs: Date.now() - t0,
      message: `API 连通成功${api.proxy.enabled ? `（已走代理 ${api.proxy.url}）` : '（直连）'}${models.length ? `，可用模型 ${models.length} 个` : ''}`,
      models
    }
  } catch (err) {
    // 某些中转站不开放 /models，回退做一个极小 token 的 /chat/completions 探测
    try {
      const probeBody = buildChatRequestBody({
        model: api.model || 'gpt-4o-mini',
        messages: [{ role: 'user', content: 'ping' }],
        maxTokens: 16,
        stream: false
      })
      await requestJson({
        url: resolveChatCompletionsUrl(api.baseUrl),
        method: 'POST',
        headers: {
          ...headers,
          'Content-Type': 'application/json'
        },
        body: JSON.stringify(probeBody),
        proxy: api.proxy,
        timeoutMs: 15_000
      })
      return {
        ok: true,
        latencyMs: Date.now() - t0,
        message: `Chat 接口连通成功${api.proxy.enabled ? `（已走代理 ${api.proxy.url}）` : '（直连）'}`
      }
    } catch (err2) {
      return {
        ok: false,
        latencyMs: Date.now() - t0,
        message: err2 instanceof Error ? err2.message : err instanceof Error ? err.message : '连接失败'
      }
    }
  }
}

export async function runDirectApiTurn(params: {
  settings: AppSettings
  vault: VaultStore
  record: StudyRecord
  payload: SendMentorPayload
  ragHits: VectorSearchHit[]
  signal: AbortSignal
  emit: (event: MentorStreamEvent) => void
}): Promise<{ content: string; thinking: string; toolEvents: ToolEventBadge[] }> {
  const { settings, vault, record, payload, ragHits, signal, emit } = params
  const { api } = settings
  if (!api.baseUrl.trim() || !api.apiKey.trim()) {
    throw new Error('请先在设置中配置 Direct API 的 Base URL 和 API Key')
  }

  const url = resolveChatCompletionsUrl(api.baseUrl)
  const systemPrompt = buildSystemPrompt(record, payload.mode, settings.customSystemPrompt, ragHits, {
    memoryToolsEnabled: api.enableMemoryTools,
    subjects: settings.subjects
  })

  // 组装上下文历史（保留压缩摘要 system 消息与最近 12 条对话）
  const historyMsgs: Array<Record<string, any>> = record.messages
    .slice(-14)
    .filter((m) => m.role === 'user' || m.role === 'assistant' || m.role === 'system')
    .map((m) => ({
      role: m.role === 'system' ? 'assistant' : m.role,
      content: m.content
    }))

  // 组装本轮用户消息（文本 + 多图）
  const images = payload.imagesBase64 || []
  let currentUserContent: any = payload.userText
  if (images.length > 0) {
    currentUserContent = [
      { type: 'text', text: payload.userText },
      ...images.map((img) => ({
        type: 'image_url',
        image_url: { url: img.dataUrl }
      }))
    ]
  }

  const messages: Array<Record<string, any>> = [
    { role: 'system', content: systemPrompt },
    ...historyMsgs,
    { role: 'user', content: currentUserContent }
  ]

  let fullContent = ''
  let fullThinking = ''
  const toolEvents: ToolEventBadge[] = []

  // 最多允许 5 轮 Tool Calling（AI 查历史 -> 读档案 -> 改保存内容 -> 输出回答）
  const effectiveMaxTokens = Math.max(512, api.maxTokens ?? 16384)
  let hitLengthLimit = false

  for (let round = 0; round < 5; round++) {
    const bodyObj = buildChatRequestBody({
      model: api.model || 'gpt-4o',
      messages,
      temperature: api.temperature ?? 0.3,
      maxTokens: effectiveMaxTokens,
      stream: true,
      tools: api.enableMemoryTools ? MEMORY_OPENAI_TOOLS : undefined
    })

    let roundText = ''
    let roundThinking = ''
    let roundFinishReason = ''
    const toolCallsByIndex = new Map<number, OpenAiToolCallAcc>()

    await requestSseStream(
      {
        url,
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${api.apiKey.trim()}`
        },
        body: JSON.stringify(bodyObj),
        proxy: api.proxy,
        signal,
        timeoutMs: 240_000
      },
      (rawData) => {
        if (rawData === '[DONE]') return
        let chunk: any
        try {
          chunk = JSON.parse(rawData)
        } catch {
          return
        }
        const choice = chunk?.choices?.[0]
        if (typeof choice?.finish_reason === 'string' && choice.finish_reason) {
          roundFinishReason = choice.finish_reason
        }
        const delta = choice?.delta
        if (!delta) return

        // 兼容 DeepSeek / OpenAI reasoning_content
        const reasoning = delta.reasoning_content || delta.thinking
        if (typeof reasoning === 'string' && reasoning) {
          roundThinking += reasoning
          fullThinking += reasoning
          emit({
            requestId: payload.requestId,
            recordId: payload.recordId,
            type: 'thinking',
            text: reasoning
          })
        }

        if (typeof delta.content === 'string' && delta.content) {
          roundText += delta.content
          fullContent += delta.content
          emit({
            requestId: payload.requestId,
            recordId: payload.recordId,
            type: 'delta',
            text: delta.content
          })
        }

        if (Array.isArray(delta.tool_calls)) {
          for (const tc of delta.tool_calls) {
            const idx = typeof tc.index === 'number' ? tc.index : 0
            const prev = toolCallsByIndex.get(idx) || {
              id: tc.id || `call_${crypto.randomBytes(4).toString('hex')}`,
              name: '',
              arguments: ''
            }
            if (tc.id) prev.id = tc.id
            if (tc.function?.name) prev.name += tc.function.name
            if (tc.function?.arguments) prev.arguments += tc.function.arguments
            toolCallsByIndex.set(idx, prev)
          }
        }
      }
    )

    if (roundFinishReason === 'length') {
      hitLengthLimit = true
    }

    const toolCalls = Array.from(toolCallsByIndex.entries())
      .sort((a, b) => a[0] - b[0])
      .map(([, v]) => v)
      .filter((tc) => tc.name)

    if (toolCalls.length === 0) {
      break
    }

    // 将 assistant 的 tool_calls 压入消息栈（兼容 DeepSeek 推理模型需回传 reasoning_content）
    const assistantMsg: Record<string, any> = {
      role: 'assistant',
      content: roundText || null,
      tool_calls: toolCalls.map((tc) => ({
        id: tc.id,
        type: 'function',
        function: { name: tc.name, arguments: tc.arguments }
      }))
    }
    if (roundThinking) {
      assistantMsg.reasoning_content = roundThinking
    }
    messages.push(assistantMsg)

    // 逐个执行记忆读写工具
    for (const tc of toolCalls) {
      const badge: ToolEventBadge = {
        id: tc.id,
        toolName: tc.name,
        summary: `执行 ${tc.name}...`,
        status: 'running'
      }
      toolEvents.push(badge)
      emit({
        requestId: payload.requestId,
        recordId: payload.recordId,
        type: 'tool_start',
        toolEvent: { ...badge }
      })

      try {
        const execRes = await executeMemoryTool(vault, payload.recordId, tc.name, tc.arguments)
        badge.summary = execRes.summary
        badge.status = 'done'
        badge.recordId = execRes.mutatedRecordId
        emit({
          requestId: payload.requestId,
          recordId: payload.recordId,
          type: 'tool_end',
          toolEvent: { ...badge }
        })
        if (execRes.mutatedRecordId) {
          emit({
            requestId: payload.requestId,
            recordId: payload.recordId,
            type: 'record_mutated',
            mutatedRecordId: execRes.mutatedRecordId
          })
        }
        messages.push({
          role: 'tool',
          tool_call_id: tc.id,
          content: execRes.outputJson
        })
      } catch (err) {
        badge.summary = `${tc.name} 失败: ${err instanceof Error ? err.message : String(err)}`
        badge.status = 'error'
        emit({
          requestId: payload.requestId,
          recordId: payload.recordId,
          type: 'tool_end',
          toolEvent: { ...badge }
        })
        messages.push({
          role: 'tool',
          tool_call_id: tc.id,
          content: JSON.stringify({ error: badge.summary })
        })
      }
    }
  }

  if (hitLengthLimit) {
    if (!fullContent.trim()) {
      const warnText = `> ⚠️ 模型在「思考过程」中已耗尽当前最大输出上限（\`maxTokens = ${effectiveMaxTokens}\`），导致正文未及输出。请在「设置 → 直连 API」将最大输出 Token 调大（深度推理模型建议 16384 或 32768），然后点下方「重新生成」。`
      fullContent = warnText
      emit({
        requestId: payload.requestId,
        recordId: payload.recordId,
        type: 'delta',
        text: warnText
      })
    } else {
      const tailNote = `\n\n> ⚠️ 回复已达当前 \`maxTokens = ${effectiveMaxTokens}\` 上限被截断，可在「设置 → 直连 API」调大最大输出 Token。`
      fullContent += tailNote
      emit({
        requestId: payload.requestId,
        recordId: payload.recordId,
        type: 'delta',
        text: tailNote
      })
    }
  }

  return { content: fullContent, thinking: fullThinking, toolEvents }
}

/**
 * 阅读器悬浮窗独立答疑流：不读写学习记录，不污染右侧画布对话历史
 */
export async function runQuickReaderAiStream(
  settings: AppSettings,
  payload: ReaderAiAskPayload,
  emit: (event: ReaderAiStreamEvent) => void,
  signal?: AbortSignal
): Promise<void> {
  const { api } = settings
  if (!api.baseUrl.trim() || !api.apiKey.trim()) {
    throw new Error('请先在设置中心配置 Direct API 地址与 API Key，即可在阅读器悬浮窗直接问导师')
  }

  const url = resolveChatCompletionsUrl(api.baseUrl)
  const systemLines = [
    '你是 CwK_Mentor 内置的理工科复习伴学导师。学生正在阅读一份 Markdown 复习文档，通过悬浮问答窗向你实时提问。',
    '要求：回答简洁直击重点、通俗易懂，善用分点、小表格、代码示例或 $LaTeX$ 公式；如果学生划选了文档片段，请围绕该片段给出直观解释、易错提醒和简短示例。',
    `当前文档：《${payload.docName || '未命名文档'}》`
  ]
  if (payload.selection?.trim()) {
    systemLines.push(`\n【学生划选的重点片段】\n${payload.selection.slice(0, 2000)}`)
  }
  if (payload.docContext?.trim()) {
    systemLines.push(`\n【文档上下文节选（供参考）】\n${payload.docContext.slice(0, 3500)}`)
  }
  if (payload.customPrompt?.trim()) {
    systemLines.push(`\n【本次提问额外要求（用户自定义提示词）】\n${payload.customPrompt.trim().slice(0, 1200)}`)
  }
  if (settings.customSystemPrompt?.trim()) {
    systemLines.push(`\n【用户附加偏好】\n${settings.customSystemPrompt.trim().slice(0, 600)}`)
  }

  const messages: Array<Record<string, any>> = [
    { role: 'system', content: systemLines.join('\n') },
    ...payload.messages.slice(-12).map((m) => {
      if (m.role === 'user' && Array.isArray(m.images) && m.images.length > 0) {
        const parts: Array<Record<string, any>> = []
        if (m.content.trim()) {
          parts.push({ type: 'text', text: m.content })
        }
        for (const img of m.images.slice(0, 4)) {
          if (img?.dataUrl) {
            parts.push({
              type: 'image_url',
              image_url: { url: img.dataUrl }
            })
          }
        }
        return { role: 'user', content: parts }
      }
      return {
        role: m.role,
        content: m.content
      }
    })
  ]

  const bodyObj = buildChatRequestBody({
    model: api.model || 'gpt-4o',
    messages,
    temperature: api.temperature ?? 0.3,
    maxTokens: Math.min(api.maxTokens || 2048, 4096),
    stream: true
  })

  emit({ requestId: payload.requestId, type: 'start' })

  await requestSseStream(
    {
      url,
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${api.apiKey.trim()}`
      },
      body: JSON.stringify(bodyObj),
      proxy: api.proxy,
      signal,
      timeoutMs: 180_000
    },
    (rawData) => {
      if (rawData === '[DONE]') return
      let chunk: any
      try {
        chunk = JSON.parse(rawData)
      } catch {
        return
      }
      const delta = chunk?.choices?.[0]?.delta
      if (!delta) return

      const reasoning = delta.reasoning_content || delta.thinking
      if (typeof reasoning === 'string' && reasoning) {
        emit({ requestId: payload.requestId, type: 'thinking', text: reasoning })
      }
      if (typeof delta.content === 'string' && delta.content) {
        emit({ requestId: payload.requestId, type: 'delta', text: delta.content })
      }
    }
  )

  emit({ requestId: payload.requestId, type: 'done' })
}
