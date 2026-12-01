import crypto from 'crypto'
import type {
  AcpConnectionStatus,
  AppSettings,
  ChatMessage,
  MentorStreamEvent,
  SendMentorPayload,
  TestConnectionResult
} from '../../shared/types'
import type { VaultStore } from '../vault/vaultStore'
import { AcpClientManager } from './acpEngine'
import { runDirectApiTurn, testDirectApiConnection } from './directApiEngine'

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
