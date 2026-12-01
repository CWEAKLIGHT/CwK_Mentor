import crypto from 'crypto'
import type { AppSettings, ChatMessage, StudyRecord } from '../../shared/types'
import { buildChatRequestBody } from './directApiEngine'
import { requestJson } from './httpProxy'
import { logger } from '../logger'

const NOISE_EXACT_SET = new Set([
  '1',
  '11',
  '111',
  'test',
  'ping',
  'hi',
  'hello',
  'ok',
  '好的',
  '好',
  '嗯',
  '嗯嗯',
  '在吗',
  '测试',
  '收到',
  '谢谢',
  '谢了',
  '（未收到文本回复）'
])

/**
 * 识别当前对话中的无效内容（空消息、失败占位、极短无意义测试水句、报错残句）
 */
export function findInvalidMessageIds(messages: ChatMessage[]): string[] {
  const invalidIds = new Set<string>()

  for (let i = 0; i < messages.length; i++) {
    const m = messages[i]
    const text = (m.content || '').trim()
    const hasImages = Boolean(m.images && m.images.length > 0)
    const lower = text.toLowerCase()

    // 1. 空内容且无图片
    if (!text && !hasImages) {
      invalidIds.add(m.id)
      continue
    }

    // 2. 明确失败占位或中断残句
    if (
      text === '（未收到文本回复）' ||
      /^导师响应异常[:：]/.test(text) ||
      /^请求失败[:：]/.test(text) ||
      /^HTTP\s+[45]\d\d[:：]/.test(text)
    ) {
      invalidIds.add(m.id)
      continue
    }

    // 3. 无图片的极短水句/测试句
    if (!hasImages && NOISE_EXACT_SET.has(lower)) {
      invalidIds.add(m.id)
      // 如果紧跟其后是一条针对测试水句的极短回复，也可由用户批量删，这里仅清理明确水句本身
      continue
    }

    // 4. 连续重复的用户消息（且前一条紧接后面仍是 user，无 assistant 响应）
    if (
      m.role === 'user' &&
      !hasImages &&
      i + 1 < messages.length &&
      messages[i + 1].role === 'user' &&
      messages[i + 1].content.trim() === text
    ) {
      invalidIds.add(m.id)
    }
  }

  return Array.from(invalidIds)
}

/**
 * 压缩对话历史：将较早的对话提炼为一条高密度上下文摘要，保留最近 keepRecent 条原文
 */
export async function compactRecordMessages(
  settings: AppSettings,
  record: StudyRecord,
  keepRecent = 2
): Promise<{
  compactedMessages: ChatMessage[]
  summaryText: string
  removedCount: number
  usedAi: boolean
}> {
  const msgs = record.messages || []
  if (msgs.length <= keepRecent + 1) {
    throw new Error('当前对话条数较少，暂无需压缩')
  }

  const splitAt = Math.max(1, msgs.length - keepRecent)
  const toCompress = msgs.slice(0, splitAt)
  const tail = msgs.slice(splitAt)

  const transcript = toCompress
    .map((m) => {
      const role = m.role === 'user' ? '学生' : m.role === 'assistant' ? '导师' : '历史摘要'
      return `[${role}]: ${m.content.slice(0, 1200)}`
    })
    .join('\n\n')

  let summaryText = ''
  let usedAi = false

  // 若配置了 Direct API，调用模型进行高质量理工科公式/结论浓缩
  if (settings.api.baseUrl.trim() && settings.api.apiKey.trim()) {
    try {
      const cleanBase = settings.api.baseUrl.trim().replace(/\/+$/, '')
      const url = cleanBase.endsWith('/chat/completions') ? cleanBase : `${cleanBase}/chat/completions`
      const bodyObj = buildChatRequestBody({
        model: settings.api.model || 'gpt-4o',
        messages: [
          {
            role: 'system',
            content:
              '你是理工科学习对话压缩助手。请将以下学习对话高度浓缩为结构化上下文记忆（不超过 450 字），必须保留：1) 题目核心条件与已知量；2) 已推导出的关键公式（用规范 LaTeX）与中间结论；3) 已定位的学生马虎/易错点；4) 当前卡壳或待继续推进的位置。删除寒暄、重复试错与废话。'
          },
          { role: 'user', content: transcript }
        ],
        temperature: 0.2,
        maxTokens: 1024,
        stream: false
      })

      const res = await requestJson<{ choices?: Array<{ message?: { content?: string } }> }>({
        url,
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${settings.api.apiKey.trim()}`
        },
        body: JSON.stringify(bodyObj),
        proxy: settings.api.proxy,
        timeoutMs: 60_000
      })

      const aiOut = res.data?.choices?.[0]?.message?.content?.trim()
      if (aiOut) {
        summaryText = aiOut
        usedAi = true
      }
    } catch (err) {
      logger.warn('conversationTools', 'AI 压缩失败，降级使用本地结构化摘录压缩', err)
    }
  }

  // 未配 API 或网络不可用时，平滑降级为本地提炼摘要
  if (!summaryText) {
    const keyLines = toCompress
      .filter((m) => m.content.trim().length > 0)
      .map((m) => {
        const prefix = m.role === 'user' ? '问' : m.role === 'assistant' ? '答' : '摘'
        const compact = m.content.replace(/\s+/g, ' ').trim().slice(0, 140)
        return `- **${prefix}**：${compact}${m.content.length > 140 ? '…' : ''}`
      })
      .slice(-8)
    summaryText = `已本地压缩此前 ${toCompress.length} 条对话要点：\n${keyLines.join('\n')}`
  }

  const summaryMessage: ChatMessage = {
    id: `msg_cmp_${crypto.randomBytes(4).toString('hex')}`,
    role: 'system',
    content: `**【已压缩此前 ${toCompress.length} 条对话】**\n\n${summaryText}`,
    createdAt: Date.now()
  }

  return {
    compactedMessages: [summaryMessage, ...tail],
    summaryText,
    removedCount: toCompress.length,
    usedAi
  }
}
