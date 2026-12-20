import crypto from 'crypto'
import type {
  AcpConnectionStatus,
  AppSettings,
  ChatMessage,
  MentorStreamEvent,
  ReaderAiAskPayload,
  ReaderAiStreamEvent,
  SendMentorPayload,
  TestConnectionResult
} from '../../shared/types'
import type { VaultStore } from '../vault/vaultStore'
import { AcpClientManager } from './acpEngine'
import { compactRecordMessages, findInvalidMessageIds } from './conversationTools'
import {
  fetchAvailableModels,
  runDirectApiTurn,
  runQuickReaderAiStream,
  testDirectApiConnection
} from './directApiEngine'

export class MentorService {
  private vault: VaultStore
  readonly acp: AcpClientManager
  private activeControllers = new Map<string, AbortController>()

  constructor(vault: VaultStore) {
    this.vault = vault
    this.acp = new AcpClientManager(vault)
  }

  getAcpStatus(): AcpConnectionStatus {
    return this.acp.getStatus()
  }

  async connectAcp(profileId?: string): Promise<AcpConnectionStatus> {
    const settings = this.vault.getSettings()
    const targetId = profileId || settings.acp.activeProfileId
    const profile =
      settings.acp.profiles.find((p) => p.id === targetId) ||
      settings.acp.profiles[0]
    if (!profile) {
      return { connected: false, supportsImage: false, error: '未找到 ACP 配置' }
    }
    return this.acp.connect(profile, settings.acp.proxy)
  }

  async disconnectAcp(): Promise<void> {
    await this.acp.disconnect()
  }

  async testApi(settings?: AppSettings): Promise<TestConnectionResult> {
    return testDirectApiConnection(settings || this.vault.getSettings())
  }

  async fetchModels(settings?: AppSettings, target: 'api' | 'embedding' = 'api'): Promise<string[]> {
    return fetchAvailableModels(settings || this.vault.getSettings(), target)
  }

  async testEmbedding(settings?: AppSettings): Promise<TestConnectionResult> {
    return this.vault.testEmbeddingConnection(settings || this.vault.getSettings())
  }

  stopRequest(requestId: string, recordId?: string): void {
    const ctrl = this.activeControllers.get(requestId)
    if (ctrl) {
      ctrl.abort()
      this.activeControllers.delete(requestId)
    }
    if (recordId) {
      void this.acp.cancelRecordSession(recordId)
    }
  }

  /**
   * 文档阅读器独立悬浮窗 AI 问答（流式输出，不污染画布记录）
   */
  async askReaderAi(
    payload: ReaderAiAskPayload,
    emit: (event: ReaderAiStreamEvent) => void
  ): Promise<void> {
    const settings = this.vault.getSettings()
    const ctrl = new AbortController()
    this.activeControllers.set(payload.requestId, ctrl)
    try {
      await runQuickReaderAiStream(settings, payload, emit, ctrl.signal)
    } catch (err: any) {
      if (ctrl.signal.aborted) {
        emit({ requestId: payload.requestId, type: 'done' })
      } else {
        emit({
          requestId: payload.requestId,
          type: 'error',
          error: err?.message || String(err) || 'AI 请求失败'
        })
      }
    } finally {
      this.activeControllers.delete(payload.requestId)
    }
  }

  /**
   * 压缩指定记录的较早对话上下文，省 Token 并更新向量索引
   */
  async compactConversation(
    recordId: string
  ): Promise<{ removedCount: number; usedAi: boolean; record: ReturnType<VaultStore['getRecord']> }> {
    const settings = this.vault.getSettings()
    const rec = this.vault.getRecord(recordId)
    if (!rec) throw new Error('记录不存在')
    const { compactedMessages, summaryText, removedCount, usedAi } = await compactRecordMessages(
      settings,
      rec,
      2
    )
    const nextSummary = rec.summary.trim() ? rec.summary : summaryText
    const saved = this.vault.saveRecord({
      ...rec,
      summary: nextSummary,
      messages: compactedMessages
    })
    void this.vault.indexRecordEmbedding(recordId, true).catch(() => {})
    return { removedCount, usedAi, record: saved }
  }

  /**
   * 一键清理无效内容（空回复 / 报错中断 / 测试水句 / 重复孤立消息）
   */
  cleanupInvalidMessages(recordId: string): { removedCount: number; record: ReturnType<VaultStore['getRecord']> } {
    const rec = this.vault.getRecord(recordId)
    if (!rec) return { removedCount: 0, record: null }
    const badIds = findInvalidMessageIds(rec.messages)
    if (badIds.length === 0) return { removedCount: 0, record: rec }
    const saved = this.vault.deleteRecordMessages(recordId, badIds)
    void this.vault.indexRecordEmbedding(recordId, true).catch(() => {})
    return { removedCount: badIds.length, record: saved }
  }

  /**
   * 单句话重新生成：定位指定 AI 回复（或用户提问），删掉目标 AI 回复并用该轮原提问+原附图重新生成
   */
  async regenerateMessage(
    params: { requestId: string; recordId: string; targetMessageId: string },
    emit: (event: MentorStreamEvent) => void
  ): Promise<void> {
    const rec = this.vault.getRecord(params.recordId)
    if (!rec) {
      emit({
        requestId: params.requestId,
        recordId: params.recordId,
        type: 'error',
        error: '当前记录不存在'
      })
      return
    }

    const idx = rec.messages.findIndex((m) => m.id === params.targetMessageId)
    if (idx < 0) {
      emit({
        requestId: params.requestId,
        recordId: params.recordId,
        type: 'error',
        error: '未找到要重新生成的消息'
      })
      return
    }

    const target = rec.messages[idx]
    let promptMsgIdx = idx
    if (target.role === 'assistant') {
      // 向上找触发这条 AI 回复的最近一条用户消息
      promptMsgIdx = -1
      for (let i = idx - 1; i >= 0; i--) {
        if (rec.messages[i].role === 'user') {
          promptMsgIdx = i
          break
        }
      }
      if (promptMsgIdx < 0) {
        emit({
          requestId: params.requestId,
          recordId: params.recordId,
          type: 'error',
          error: '该条回复前没有对应的用户提问，无法重新生成'
        })
        return
      }
    } else if (target.role !== 'user') {
      emit({
        requestId: params.requestId,
        recordId: params.recordId,
        type: 'error',
        error: '摘要消息不支持重新生成'
      })
      return
    }

    const promptMsg = rec.messages[promptMsgIdx]
    // 截断到该条用户消息之前（由 sendMessage 重新写入该提问并流式生成新回答）
    const priorMessages = rec.messages.slice(0, promptMsgIdx)
    const imagesBase64: Array<{ dataUrl: string; label: string }> = []
    for (const imgName of promptMsg.images || []) {
      const dataUrl = imgName.startsWith('data:')
        ? imgName
        : this.vault.readAssetAsDataUrl(imgName)
      if (dataUrl) imagesBase64.push({ dataUrl, label: '原提问附图' })
    }

    this.vault.saveRecord({
      ...rec,
      messages: priorMessages
    })

    await this.sendMessage(
      {
        requestId: params.requestId,
        recordId: params.recordId,
        mode: promptMsg.mode || 'chat',
        userText: promptMsg.content,
        imagesBase64: imagesBase64.length > 0 ? imagesBase64 : undefined
      },
      emit
    )
  }

  async sendMessage(
    payload: SendMentorPayload,
    emit: (event: MentorStreamEvent) => void
  ): Promise<void> {
    const settings = this.vault.getSettings()
    const record = this.vault.getRecord(payload.recordId)
    if (!record) {
      emit({
        requestId: payload.requestId,
        recordId: payload.recordId,
        type: 'error',
        error: '当前学习记录不存在'
      })
      return
    }

    const ctrl = new AbortController()
    this.activeControllers.set(payload.requestId, ctrl)

    // 先保存用户本轮消息到历史记录
    const savedImageNames: string[] = []
    for (const img of payload.imagesBase64 || []) {
      try {
        savedImageNames.push(this.vault.saveAssetDataUrl(img.dataUrl, 'turn'))
      } catch {
        // ignore invalid image
      }
    }

    const userMsg: ChatMessage = {
      id: `msg_${crypto.randomBytes(4).toString('hex')}`,
      role: 'user',
      content: payload.userText,
      images: savedImageNames.length ? savedImageNames : undefined,
      mode: payload.mode,
      createdAt: Date.now()
    }

    const withUser = this.vault.saveRecord({
      ...record,
      messages: [...record.messages, userMsg]
    })

    emit({
      requestId: payload.requestId,
      recordId: payload.recordId,
      type: 'start'
    })

    try {
      // 自动通过向量检索召回相关历史记录（RAG）
      const ragQuery = [record.title, record.problemText, payload.userText].filter(Boolean).join(' ').slice(0, 400)
      const ragHits =
        settings.api.autoRagRecall && ragQuery
          ? await this.vault.semanticSearch(ragQuery, {
              excludeRecordId: record.id,
              topK: settings.embedding.topK || 4
            })
          : []

      const turnResult =
        settings.activeEngine === 'acp'
          ? await this.acp.runPromptTurn({
              settings,
              record: withUser,
              payload,
              ragHits,
              signal: ctrl.signal,
              emit
            })
          : await runDirectApiTurn({
              settings,
              vault: this.vault,
              record: withUser,
              payload,
              ragHits,
              signal: ctrl.signal,
              emit
            })

      // 重新读取（AI 工具可能在执行期间修改了该记录！）再追加 AI 回复
      const latestRecord = this.vault.getRecord(payload.recordId) || withUser
      const assistantMsg: ChatMessage = {
        id: `msg_${crypto.randomBytes(4).toString('hex')}`,
        role: 'assistant',
        content: turnResult.content || '（未收到文本回复）',
        thinking: turnResult.thinking || undefined,
        toolEvents: turnResult.toolEvents.length ? turnResult.toolEvents : undefined,
        mode: payload.mode,
        createdAt: Date.now()
      }

      this.vault.saveRecord({
        ...latestRecord,
        messages: [...latestRecord.messages, assistantMsg]
      })

      // 自动记录 AI 辅导活跃度到热力图
      this.vault.recordActivity(latestRecord.subject, 'ai', latestRecord.title)

      // 自动异步更新当前记录的向量索引
      void this.vault.indexRecordEmbedding(payload.recordId).catch(() => {})

      emit({
        requestId: payload.requestId,
        recordId: payload.recordId,
        type: 'done'
      })
    } catch (err) {
      emit({
        requestId: payload.requestId,
        recordId: payload.recordId,
        type: 'error',
        error: err instanceof Error ? err.message : String(err)
      })
    } finally {
      this.activeControllers.delete(payload.requestId)
    }
  }
}
