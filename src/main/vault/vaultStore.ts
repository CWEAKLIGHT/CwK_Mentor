import fs from 'fs'
import path from 'path'
import crypto from 'crypto'
import type {
  ActivityCalendarMap,
  AppSettings,
  CanvasImageItem,
  CanvasStamp,
  CustomStampDef,
  GalleryItem,
  MasteryLevel,
  PinnedCard,
  ProblemAttachment,
  ReviewSchedule,
  StampCategory,
  Stroke,
  StudyRecord,
  StudyRecordSummary,
  SubjectId,
  SubjectInfo,
  TestConnectionResult,
  VectorSearchHit
} from '../../shared/types'
import { DEFAULT_SUBJECTS } from '../../shared/types'
import { normalizeSubjectId } from '../../shared/draftIsolation'
import { sanitizeSvgMarkup } from '../../shared/svgSanitize'
import { createDefaultSettings, createEmptyRecord } from '../../shared/defaults'
import { cosineSimilarity, lexicalSimilarity } from '../../shared/mathTools'
import { requestJson } from '../ai/httpProxy'
import { logger } from '../logger'

interface VectorEntry {
  recordId: string
  model: string
  contentHash: string
  vector: number[]
  preview: string
  updatedAt: number
}

interface VectorIndexFile {
  version: 1
  entries: Record<string, VectorEntry>
}

export interface CanvasStatePatch {
  title?: string
  subject?: SubjectId
  problemText?: string
  problemImages?: ProblemAttachment[]
  strokes?: Stroke[]
  /** 仅增量追加的新笔迹（避免每次落笔通过 IPC 传输整份历史笔迹） */
  appendStrokes?: Stroke[]
  stamps?: CanvasStamp[]
  pinnedCards?: PinnedCard[]
  canvasImages?: CanvasImageItem[]
  activeDraftVersion?: number
  draftVersionCount?: number
  draftNames?: Record<number, string>
  tags?: string[]
  mastery?: MasteryLevel
  review?: ReviewSchedule
}

export interface SecretCodec {
  encrypt(plain: string): string
  decrypt(stored: string): { value: string; failed?: boolean }
}

const noopCodec: SecretCodec = {
  encrypt: (p) => p,
  decrypt: (s) => ({ value: s })
}

/**
 * 原子写入文件：先写同目录临时文件再 rename 替换，断电或异常不损坏原文件
 */
export function atomicWriteFileSync(filePath: string, content: string | Buffer): void {
  const dir = path.dirname(filePath)
  fs.mkdirSync(dir, { recursive: true })
  const tmpPath = path.join(
    dir,
    `.${path.basename(filePath)}.${process.pid}.${crypto.randomBytes(4).toString('hex')}.tmp`
  )
  try {
    fs.writeFileSync(tmpPath, content)
    fs.renameSync(tmpPath, filePath)
  } catch (err) {
    try {
      if (fs.existsSync(tmpPath)) fs.unlinkSync(tmpPath)
    } catch {
      // ignore cleanup error
    }
    throw err
  }
}

/**
 * 异步原子写入文件：避免大草稿高频保存阻塞 Electron 主进程事件循环
 */
export async function atomicWriteFileAsync(
  filePath: string,
  content: string | Buffer,
  shouldCommit?: () => boolean
): Promise<boolean> {
  const dir = path.dirname(filePath)
  await fs.promises.mkdir(dir, { recursive: true })
  const tmpPath = path.join(
    dir,
    `.${path.basename(filePath)}.${process.pid}.${crypto.randomBytes(4).toString('hex')}.tmp`
  )
  try {
    await fs.promises.writeFile(tmpPath, content)
    if (shouldCommit && !shouldCommit()) {
      try {
        await fs.promises.unlink(tmpPath)
      } catch {
        // ignore cleanup error
      }
      return false
    }
    await fs.promises.rename(tmpPath, filePath)
    return true
  } catch (err) {
    try {
      await fs.promises.unlink(tmpPath)
    } catch {
      // ignore cleanup error
    }
    throw err
  }
}

/**
 * 备份损坏的 JSON 文件，避免静默重置把原数据永久销毁
 */
function backupCorruptFile(filePath: string, scope: string, err: unknown): void {
  try {
    if (!fs.existsSync(filePath)) return
    const backupPath = `${filePath}.corrupt-${Date.now()}`
    fs.copyFileSync(filePath, backupPath)
    logger.error(scope, `JSON 解析失败，已备份原文件至 ${backupPath}`, err)
  } catch (backupErr) {
    logger.error(scope, `备份损坏文件失败: ${filePath}`, backupErr)
  }
}

/**
 * 本地自动化历史存储 + 向量记忆库 + 内存摘要缓存 + 原子写盘 + 资源垃圾回收
 */
export class VaultStore {
  readonly rootDir: string
  readonly recordsDir: string
  readonly notesDir: string
  readonly assetsDir: string
  readonly settingsPath: string
  readonly vectorsPath: string
  readonly galleryPath: string
  readonly customStampsPath: string
  readonly activityPath: string
  readonly indexMdPath: string

  private codec: SecretCodec
  private vectorIndex: VectorIndexFile = { version: 1, entries: {} }
  private galleryItems: GalleryItem[] = []
  private customStamps: CustomStampDef[] = []
  private activityMap: ActivityCalendarMap = {}
  private lastDraftActivityStamp = new Map<string, number>()
  private summaryCache = new Map<string, StudyRecordSummary>()
  private docTextCache = new Map<string, string>()
  private recordCache = new Map<string, StudyRecord>()
  private recordWriteSeq = new Map<string, number>()
  private lastFlushedSeq = new Map<string, number>()
  private pendingAsyncRecords = new Map<string, { record: StudyRecord; seq: number }>()
  private inflightAsyncRecords = new Map<string, { record: StudyRecord; seq: number }>()
  private writeChains = new Map<string, Promise<void>>()
  private subjectsCache: SubjectInfo[] = DEFAULT_SUBJECTS.map((s) => ({ ...s }))
  private rawEncryptedSecrets = { apiKey: '', embeddingApiKey: '' }
  private notesWatcher: fs.FSWatcher | null = null
  private selfWritingNotes = new Set<string>()
  private indexMdTimer: ReturnType<typeof setTimeout> | null = null
  private onExternalChange?: (recordId: string) => void

  constructor(rootDir: string, codec?: SecretCodec) {
    this.rootDir = rootDir
    this.recordsDir = path.join(rootDir, 'records')
    this.notesDir = path.join(rootDir, 'notes')
    this.assetsDir = path.join(rootDir, 'assets')
    this.settingsPath = path.join(rootDir, 'settings.json')
    this.vectorsPath = path.join(rootDir, 'vectors.json')
    this.galleryPath = path.join(rootDir, 'gallery.json')
    this.customStampsPath = path.join(rootDir, 'custom_stamps.json')
    this.activityPath = path.join(rootDir, 'activity.json')
    this.indexMdPath = path.join(rootDir, 'INDEX.md')
    this.codec = codec || noopCodec

    fs.mkdirSync(this.recordsDir, { recursive: true })
    fs.mkdirSync(this.notesDir, { recursive: true })
    fs.mkdirSync(this.assetsDir, { recursive: true })

    this.loadSubjectsCacheQuietly()
    this.loadVectors()
    this.loadGallery()
    this.loadCustomStamps()
    this.loadActivity()
    this.warmRecordCaches()
  }

  private loadSubjectsCacheQuietly(): void {
    if (!fs.existsSync(this.settingsPath)) return
    try {
      const raw = JSON.parse(fs.readFileSync(this.settingsPath, 'utf8'))
      if (Array.isArray(raw?.subjects) && raw.subjects.length > 0) {
        this.subjectsCache = raw.subjects
      }
    } catch {
      // 损坏的 settings.json 交由 getSettings 统一备份处理
    }
  }

  private normalizeSubject(rawSubject: SubjectId | undefined): SubjectId {
    return normalizeSubjectId(rawSubject, this.subjectsCache)
  }

  // ==================== 内存缓存预热与单条增量维护 ====================

  private buildSummary(rec: StudyRecord): StudyRecordSummary {
    return {
      id: rec.id,
      title: rec.title,
      subject: this.normalizeSubject(rec.subject),
      tags: rec.tags || [],
      pitfalls: rec.pitfalls || [],
      summary: rec.summary || '',
      mastery: rec.mastery || 'unseen',
      dueAt: rec.review?.dueAt ?? rec.createdAt,
      updatedAt: rec.updatedAt,
      createdAt: rec.createdAt,
      messageCount: rec.messages?.length ?? 0,
      hasEmbedding: Boolean(this.vectorIndex.entries[rec.id])
    }
  }

  private updateCachesForRecord(rec: StudyRecord): void {
    this.summaryCache.set(rec.id, this.buildSummary(rec))
    this.docTextCache.set(rec.id, this.buildRecordDocumentText(rec))
  }

  private warmRecordCaches(): void {
    this.summaryCache.clear()
    this.docTextCache.clear()
    if (!fs.existsSync(this.recordsDir)) return
    const files = fs.readdirSync(this.recordsDir).filter((f) => f.endsWith('.json'))
    for (const file of files) {
      const full = path.join(this.recordsDir, file)
      try {
        const rec = JSON.parse(fs.readFileSync(full, 'utf8')) as StudyRecord
        if (rec && rec.id) {
          this.updateCachesForRecord(rec)
        }
      } catch (err) {
        backupCorruptFile(full, 'VaultStore.warmRecordCaches', err)
      }
    }
  }

  // ==================== 设置与加密存储 ====================

  getSettings(): AppSettings {
    const defaults = createDefaultSettings()
    if (!fs.existsSync(this.settingsPath)) {
      return defaults
    }
    try {
      const raw = JSON.parse(fs.readFileSync(this.settingsPath, 'utf8'))
      const merged: AppSettings = {
        ...defaults,
        ...raw,
        api: {
          ...defaults.api,
          ...(raw.api || {}),
          proxy: { ...defaults.api.proxy, ...(raw.api?.proxy || {}) }
        },
        acp: {
          ...defaults.acp,
          ...(raw.acp || {}),
          proxy: { ...defaults.acp.proxy, ...(raw.acp?.proxy || {}) },
          profiles:
            Array.isArray(raw.acp?.profiles) && raw.acp.profiles.length > 0
              ? raw.acp.profiles
              : defaults.acp.profiles
        },
        embedding: {
          ...defaults.embedding,
          ...(raw.embedding || {})
        },
        canvas: {
          ...defaults.canvas,
          ...(raw.canvas || {}),
          penButtons: {
            ...defaults.canvas.penButtons,
            ...(raw.canvas?.penButtons || {})
          }
        },
        subjects:
          Array.isArray(raw.subjects) && raw.subjects.length > 0
            ? raw.subjects
            : defaults.subjects
      }
      if (merged.api.apiKey) {
        const dec = this.codec.decrypt(merged.api.apiKey)
        if (dec.failed) {
          // 保留磁盘原密文，避免下次保存非密文设置时静默抹掉
          this.rawEncryptedSecrets.apiKey = merged.api.apiKey
          logger.warn('VaultStore', 'API Key 解密失败，已保留原密文防止静默覆盖')
        } else {
          this.rawEncryptedSecrets.apiKey = ''
        }
        merged.api.apiKey = dec.value
      }
      if (merged.embedding.apiKey) {
        const dec = this.codec.decrypt(merged.embedding.apiKey)
        if (dec.failed) {
          this.rawEncryptedSecrets.embeddingApiKey = merged.embedding.apiKey
          logger.warn('VaultStore', 'Embedding API Key 解密失败，已保留原密文防止静默覆盖')
        } else {
          this.rawEncryptedSecrets.embeddingApiKey = ''
        }
        merged.embedding.apiKey = dec.value
      }
      this.subjectsCache = merged.subjects
      return merged
    } catch (err) {
      backupCorruptFile(this.settingsPath, 'VaultStore.getSettings', err)
      return defaults
    }
  }

  saveSettings(settings: AppSettings): AppSettings {
    const toWrite: AppSettings = structuredClone(settings)
    if (toWrite.api.apiKey) {
      toWrite.api.apiKey = this.codec.encrypt(toWrite.api.apiKey)
      this.rawEncryptedSecrets.apiKey = ''
    } else if (this.rawEncryptedSecrets.apiKey) {
      toWrite.api.apiKey = this.rawEncryptedSecrets.apiKey
    }

    if (toWrite.embedding.apiKey) {
      toWrite.embedding.apiKey = this.codec.encrypt(toWrite.embedding.apiKey)
      this.rawEncryptedSecrets.embeddingApiKey = ''
    } else if (this.rawEncryptedSecrets.embeddingApiKey) {
      toWrite.embedding.apiKey = this.rawEncryptedSecrets.embeddingApiKey
    }

    atomicWriteFileSync(this.settingsPath, JSON.stringify(toWrite, null, 2))
    if (Array.isArray(settings.subjects) && settings.subjects.length > 0) {
      this.subjectsCache = settings.subjects
    }
    return settings
  }

  // ==================== 图片资源存储与回收 ====================

  saveAssetDataUrl(dataUrl: string, prefix = 'img'): string {
    const match = dataUrl.match(/^data:(image\/[a-zA-Z0-9.+-]+);base64,(.+)$/)
    if (!match) {
      throw new Error('无效的图片 Base64 DataURL')
    }
    const mime = match[1]
    const ext = mime.includes('jpeg') || mime.includes('jpg') ? 'jpg' : mime.includes('webp') ? 'webp' : 'png'
    const buf = Buffer.from(match[2], 'base64')
    const hash = crypto.createHash('sha1').update(buf).digest('hex').slice(0, 12)
    const fileName = `${prefix}_${Date.now()}_${hash}.${ext}`
    atomicWriteFileSync(path.join(this.assetsDir, fileName), buf)
    return fileName
  }

  getAssetPath(assetName: string): string {
    const safe = path.basename(assetName)
    return path.join(this.assetsDir, safe)
  }

  readAssetAsDataUrl(assetName: string): string | null {
    const full = this.getAssetPath(assetName)
    if (!fs.existsSync(full)) return null
    try {
      const ext = path.extname(full).toLowerCase()
      const mime = ext === '.jpg' || ext === '.jpeg' ? 'image/jpeg' : ext === '.webp' ? 'image/webp' : 'image/png'
      const b64 = fs.readFileSync(full).toString('base64')
      return `data:${mime};base64,${b64}`
    } catch (err) {
      logger.warn('VaultStore', `读取图片资源失败: ${assetName}`, err)
      return null
    }
  }

  private collectRecordAssetNames(rec: StudyRecord): Set<string> {
    const set = new Set<string>()
    for (const p of rec.problemImages || []) if (p.assetName) set.add(path.basename(p.assetName))
    for (const ci of rec.canvasImages || []) if (ci.assetName) set.add(path.basename(ci.assetName))
    for (const msg of rec.messages || []) {
      for (const img of msg.images || []) {
        if (img && !img.startsWith('data:')) set.add(path.basename(img))
      }
    }
    return set
  }

  private garbageCollectAssets(candidates: Set<string>, excludeRecordId: string): void {
    if (candidates.size === 0) return
    const referenced = new Set<string>()
    for (const g of this.galleryItems) {
      referenced.add(path.basename(g.assetName))
    }
    for (const id of this.summaryCache.keys()) {
      if (id === excludeRecordId) continue
      const other = this.getRecord(id)
      if (!other) continue
      for (const name of this.collectRecordAssetNames(other)) {
        referenced.add(name)
      }
    }

    for (const assetName of candidates) {
      if (referenced.has(assetName)) continue
      try {
        const full = this.getAssetPath(assetName)
        if (fs.existsSync(full)) fs.unlinkSync(full)
      } catch (err) {
        logger.warn('VaultStore', `回收孤儿资源失败: ${assetName}`, err)
      }
    }
  }

  // ==================== 学习记录自动存储 ====================

  private recordPath(id: string): string {
    const safe = id.replace(/[^a-zA-Z0-9_-]/g, '')
    return path.join(this.recordsDir, `${safe}.json`)
  }

  private noteMdPath(id: string): string {
    const safe = id.replace(/[^a-zA-Z0-9_-]/g, '')
    return path.join(this.notesDir, `${safe}.md`)
  }

  createRecord(subject: SubjectId = 'circuits', title?: string): StudyRecord {
    const id = `rec_${Date.now().toString(36)}_${crypto.randomBytes(3).toString('hex')}`
    const rec = createEmptyRecord(id, this.normalizeSubject(subject), title)
    return this.saveRecord(rec)
  }

  private static readonly MAX_RECORD_CACHE = 8

  private putRecordCache(rec: StudyRecord): void {
    this.recordCache.delete(rec.id)
    this.recordCache.set(rec.id, rec)
    if (this.recordCache.size > VaultStore.MAX_RECORD_CACHE) {
      const oldestKey = this.recordCache.keys().next().value
      if (oldestKey) this.recordCache.delete(oldestKey)
    }
  }

  private nextWriteSeq(id: string): number {
    const seq = (this.recordWriteSeq.get(id) || 0) + 1
    this.recordWriteSeq.set(id, seq)
    return seq
  }

  private enqueueAsyncRecordWrite(record: StudyRecord, seq: number): void {
    const id = record.id
    this.pendingAsyncRecords.set(id, { record, seq })
    if (this.writeChains.has(id)) return

    const pump = (async () => {
      try {
        while (true) {
          const item = this.pendingAsyncRecords.get(id)
          if (!item) break
          this.pendingAsyncRecords.delete(id)
          // 若已有更新的同步/异步写盘抢先完成，直接跳过过期的快照
          if ((this.recordWriteSeq.get(id) || 0) !== item.seq) continue
          this.inflightAsyncRecords.set(id, item)
          try {
            const serialized = JSON.stringify(item.record)
            const committed = await atomicWriteFileAsync(
              this.recordPath(id),
              serialized,
              () => (this.recordWriteSeq.get(id) || 0) === item.seq
            )
            if (committed) {
              this.lastFlushedSeq.set(id, Math.max(this.lastFlushedSeq.get(id) || 0, item.seq))
            }
          } catch (err) {
            logger.error('VaultStore.asyncWrite', `异步保存记录失败: ${id}`, err)
          } finally {
            if (this.inflightAsyncRecords.get(id)?.seq === item.seq) {
              this.inflightAsyncRecords.delete(id)
            }
          }
        }
      } finally {
        this.writeChains.delete(id)
        if (this.pendingAsyncRecords.has(id)) {
          const next = this.pendingAsyncRecords.get(id)!
          this.enqueueAsyncRecordWrite(next.record, next.seq)
        }
      }
    })()

    this.writeChains.set(id, pump)
  }

  /**
   * 退出或关闭前强制把所有排队中及写入途中（in-flight）的异步画布快照同步落盘，确保绝不丢笔迹
   */
  flushAllPendingWritesSync(): void {
    const dirtyIds = new Set<string>([
      ...this.pendingAsyncRecords.keys(),
      ...this.inflightAsyncRecords.keys()
    ])
    for (const id of dirtyIds) {
      const targetSeq = this.recordWriteSeq.get(id) || 0
      const flushedSeq = this.lastFlushedSeq.get(id) || 0
      const latestRecord =
        this.pendingAsyncRecords.get(id)?.record ||
        this.inflightAsyncRecords.get(id)?.record ||
        this.recordCache.get(id)
      this.pendingAsyncRecords.delete(id)
      if (!latestRecord || flushedSeq >= targetSeq) continue
      const seq = this.nextWriteSeq(id)
      try {
        atomicWriteFileSync(this.recordPath(id), JSON.stringify(latestRecord))
        this.lastFlushedSeq.set(id, seq)
      } catch (err) {
        logger.error('VaultStore.flushAllPendingWritesSync', `同步刷盘失败: ${id}`, err)
      }
    }
  }

  private mergeCanvasPatch(existing: StudyRecord, patch: CanvasStatePatch): { merged: StudyRecord; metaChanged: boolean } {
    const metaChanged =
      (patch.title !== undefined && patch.title !== existing.title) ||
      (patch.subject !== undefined && patch.subject !== existing.subject) ||
      (patch.mastery !== undefined && patch.mastery !== existing.mastery) ||
      patch.tags !== undefined

    let nextStrokes = existing.strokes
    if (patch.strokes !== undefined) {
      nextStrokes = patch.strokes
    } else if (patch.appendStrokes && patch.appendStrokes.length > 0) {
      const existingIds = new Set(existing.strokes.map((s) => s.id))
      const fresh = patch.appendStrokes.filter((s) => !existingIds.has(s.id))
      if (fresh.length > 0) {
        nextStrokes = [...existing.strokes, ...fresh]
      }
    }

    const merged: StudyRecord = {
      ...existing,
      ...(patch.title !== undefined ? { title: patch.title } : {}),
      ...(patch.subject !== undefined ? { subject: this.normalizeSubject(patch.subject) } : {}),
      ...(patch.problemText !== undefined ? { problemText: patch.problemText } : {}),
      ...(patch.problemImages !== undefined ? { problemImages: patch.problemImages } : {}),
      strokes: nextStrokes,
      ...(patch.stamps !== undefined ? { stamps: patch.stamps } : {}),
      ...(patch.pinnedCards !== undefined ? { pinnedCards: patch.pinnedCards } : {}),
      ...(patch.canvasImages !== undefined ? { canvasImages: patch.canvasImages } : {}),
      ...(patch.activeDraftVersion !== undefined ? { activeDraftVersion: patch.activeDraftVersion } : {}),
      ...(patch.draftVersionCount !== undefined ? { draftVersionCount: patch.draftVersionCount } : {}),
      ...(patch.draftNames !== undefined ? { draftNames: patch.draftNames } : {}),
      ...(patch.tags !== undefined ? { tags: patch.tags } : {}),
      ...(patch.mastery !== undefined ? { mastery: patch.mastery } : {}),
      ...(patch.review !== undefined ? { review: patch.review } : {})
    }
    return { merged, metaChanged }
  }

  getRecord(id: string): StudyRecord | null {
    const cached = this.recordCache.get(id)
    if (cached) {
      // 刷新 LRU 位置
      this.putRecordCache(cached)
      return cached
    }
    const p = this.recordPath(id)
    if (!fs.existsSync(p)) return null
    try {
      const rec = JSON.parse(fs.readFileSync(p, 'utf8')) as StudyRecord
      if (rec && rec.subject) {
        rec.subject = this.normalizeSubject(rec.subject)
      }
      if (rec && rec.id) {
        this.putRecordCache(rec)
      }
      return rec
    } catch (err) {
      backupCorruptFile(p, 'VaultStore.getRecord', err)
      return null
    }
  }

  saveRecord(record: StudyRecord, options?: { skipMirror?: boolean; skipIndexMd?: boolean }): StudyRecord {
    const next: StudyRecord = {
      ...record,
      updatedAt: Date.now()
    }
    const seq = this.nextWriteSeq(next.id)
    this.pendingAsyncRecords.delete(next.id)
    // 记录 JSON 使用紧凑序列化：相比缩进美化可减少 ~40% 体积并显著降低落盘耗时
    atomicWriteFileSync(this.recordPath(next.id), JSON.stringify(next))
    this.lastFlushedSeq.set(next.id, seq)
    this.putRecordCache(next)
    this.updateCachesForRecord(next)
    if (!options?.skipMirror) {
      this.writeNoteMirror(next)
      if (!options?.skipIndexMd) {
        this.scheduleVaultIndexMd()
      }
    }
    return next
  }

  /**
   * 渲染进程画布增量保存（同步版，供单元测试与同步调用方使用）
   */
  saveCanvasState(id: string, patch: CanvasStatePatch): StudyRecord | null {
    const existing = this.getRecord(id)
    if (!existing) return null
    const { merged, metaChanged } = this.mergeCanvasPatch(existing, patch)

    // 纯落笔动作跳过 mirror 和 INDEX.md 重写，消灭 O(n) I/O 卡顿
    const saved = this.saveRecord(merged, {
      skipMirror: !metaChanged && patch.problemText === undefined,
      skipIndexMd: !metaChanged
    })

    this.maybeRecordDraftActivity(saved)
    return saved
  }

  /**
   * 渲染进程画布增量保存（异步非阻塞版，供 Electron IPC 高频调用）：
   * - 命中内存 LRU 缓存，避免每次保存重读数 MB 磁盘 JSON
   * - 异步串行原子写盘，不阻塞主进程事件循环
   * - 返回轻量确认，避免把数 MB 笔迹通过 IPC 回传渲染进程
   */
  async saveCanvasStateAsync(
    id: string,
    patch: CanvasStatePatch,
    options?: { immediateFlush?: boolean }
  ): Promise<{ ok: boolean; updatedAt: number } | null> {
    const existing = this.getRecord(id)
    if (!existing) return null
    const { merged, metaChanged } = this.mergeCanvasPatch(existing, patch)
    const next: StudyRecord = {
      ...merged,
      updatedAt: Date.now()
    }

    const seq = this.nextWriteSeq(next.id)
    this.putRecordCache(next)
    this.updateCachesForRecord(next)

    const skipMirror = !metaChanged && patch.problemText === undefined
    const skipIndexMd = !metaChanged

    if (options?.immediateFlush) {
      this.pendingAsyncRecords.delete(next.id)
      const committed = await atomicWriteFileAsync(
        this.recordPath(next.id),
        JSON.stringify(next),
        () => (this.recordWriteSeq.get(next.id) || 0) === seq
      )
      if (committed) {
        this.lastFlushedSeq.set(next.id, Math.max(this.lastFlushedSeq.get(next.id) || 0, seq))
      }
    } else {
      this.enqueueAsyncRecordWrite(next, seq)
    }

    if (!skipMirror) {
      this.writeNoteMirror(next)
      if (!skipIndexMd) {
        this.scheduleVaultIndexMd()
      }
    }

    this.maybeRecordDraftActivity(next)
    return { ok: true, updatedAt: next.updatedAt }
  }

  private maybeRecordDraftActivity(saved: StudyRecord): void {
    // 若本次有实际笔迹或图元变化，按 5 分钟节流记录一次当日演草活跃度
    const hasDrawing = (saved.strokes?.length || 0) > 0 || (saved.stamps?.length || 0) > 0
    if (hasDrawing) {
      const now = Date.now()
      const last = this.lastDraftActivityStamp.get(saved.id) || 0
      if (now - last > 5 * 60 * 1000) {
        this.lastDraftActivityStamp.set(saved.id, now)
        this.recordActivity(saved.subject, 'draft', saved.title)
      }
    }
  }

  patchRecord(
    id: string,
    patch: Partial<{
      title: string
      subject: SubjectId
      tags: string[]
      pitfalls: string[]
      summary: string
      problemText: string
      mastery: MasteryLevel
    }>
  ): StudyRecord | null {
    const existing = this.getRecord(id)
    if (!existing) return null
    const merged: StudyRecord = {
      ...existing,
      ...(patch.title !== undefined ? { title: patch.title.trim() || existing.title } : {}),
      ...(patch.subject !== undefined ? { subject: this.normalizeSubject(patch.subject) } : {}),
      ...(patch.tags !== undefined ? { tags: Array.from(new Set(patch.tags.map((t) => t.trim()).filter(Boolean))) } : {}),
      ...(patch.pitfalls !== undefined
        ? { pitfalls: Array.from(new Set(patch.pitfalls.map((t) => t.trim()).filter(Boolean))) }
        : {}),
      ...(patch.summary !== undefined ? { summary: patch.summary } : {}),
      ...(patch.problemText !== undefined ? { problemText: patch.problemText } : {}),
      ...(patch.mastery !== undefined ? { mastery: patch.mastery } : {})
    }
    return this.saveRecord(merged)
  }

  deleteRecord(id: string): boolean {
    const p = this.recordPath(id)
    if (!fs.existsSync(p)) return false
    const existing = this.getRecord(id)
    const assetsToMaybeDelete = existing ? this.collectRecordAssetNames(existing) : new Set<string>()

    fs.unlinkSync(p)
    const md = this.noteMdPath(id)
    if (fs.existsSync(md)) fs.unlinkSync(md)
    delete this.vectorIndex.entries[id]
    const delSeq = this.nextWriteSeq(id)
    this.lastFlushedSeq.set(id, delSeq)
    this.pendingAsyncRecords.delete(id)
    this.inflightAsyncRecords.delete(id)
    this.recordCache.delete(id)
    this.summaryCache.delete(id)
    this.docTextCache.delete(id)
    this.persistVectors()
    this.scheduleVaultIndexMd()
    this.garbageCollectAssets(assetsToMaybeDelete, id)
    return true
  }

  /**
   * 删除单条/多条对话消息，同时自动回收被删消息独占的临时附图
   */
  deleteRecordMessages(recordId: string, messageIds: string[]): StudyRecord | null {
    const existing = this.getRecord(recordId)
    if (!existing) return null
    const idSet = new Set(messageIds)
    const removedAssets = new Set<string>()
    const kept = existing.messages.filter((m) => {
      if (idSet.has(m.id)) {
        for (const img of m.images || []) {
          if (img && !img.startsWith('data:')) removedAssets.add(path.basename(img))
        }
        return false
      }
      return true
    })
    const saved = this.saveRecord({ ...existing, messages: kept })
    // 剔除当前记录仍引用的资源后再 GC
    const stillUsed = this.collectRecordAssetNames(saved)
    for (const u of stillUsed) removedAssets.delete(u)
    this.garbageCollectAssets(removedAssets, '')
    return saved
  }

  clearRecordMessages(recordId: string): StudyRecord | null {
    const existing = this.getRecord(recordId)
    if (!existing) return null
    return this.deleteRecordMessages(
      recordId,
      existing.messages.map((m) => m.id)
    )
  }

  listRecords(subject?: SubjectId): StudyRecordSummary[] {
    const targetSubj = subject ? this.normalizeSubject(subject) : undefined
    const list: StudyRecordSummary[] = []
    for (const item of this.summaryCache.values()) {
      const normalizedItemSubj = this.normalizeSubject(item.subject)
      if (targetSubj && normalizedItemSubj !== targetSubj) continue
      list.push({
        ...item,
        subject: normalizedItemSubj,
        hasEmbedding: Boolean(this.vectorIndex.entries[item.id])
      })
    }
    return list.sort((a, b) => b.updatedAt - a.updatedAt)
  }

  // ==================== ACP 可读/可编辑 Markdown 镜像同步 ====================

  private writeNoteMirror(rec: StudyRecord): void {
    const mdPath = this.noteMdPath(rec.id)
    const lines = [
      '---',
      `id: ${rec.id}`,
      `title: ${rec.title.replace(/\r?\n/g, ' ')}`,
      `subject: ${rec.subject}`,
      `mastery: ${rec.mastery}`,
      `tags: [${rec.tags.join(', ')}]`,
      `pitfalls: [${rec.pitfalls.join(' | ')}]`,
      `updatedAt: ${new Date(rec.updatedAt).toISOString()}`,
      '---',
      '',
      '## 题干描述',
      rec.problemText || '（暂无文字题干，附带截图数：' + rec.problemImages.length + '）',
      '',
      '## 精炼笔记与解析',
      rec.summary || '（尚未整理）',
      '',
      '## 最近对话摘录',
      ...(rec.messages.slice(-6).map((m) => `- **${m.role === 'user' ? '学生' : '导师'}**: ${m.content.slice(0, 320).replace(/\r?\n/g, ' ')}`))
    ]
    this.selfWritingNotes.add(rec.id)
    atomicWriteFileSync(mdPath, lines.join('\n'))
    setTimeout(() => this.selfWritingNotes.delete(rec.id), 400)
  }

  private scheduleVaultIndexMd(): void {
    if (this.indexMdTimer) clearTimeout(this.indexMdTimer)
    this.indexMdTimer = setTimeout(() => {
      this.indexMdTimer = null
      this.writeVaultIndexMd()
    }, 300)
  }

  private writeVaultIndexMd(): void {
    const all = this.listRecords()
    const lines = [
      '# CwK_Mentor 学习记忆库索引',
      '',
      '你可以直接读取或修改 `notes/<recordId>.md` 中的 frontmatter（title / subject / mastery / tags / pitfalls）及「## 精炼笔记与解析」正文，软件会自动同步回数据库并更新向量索引。',
      '',
      '| ID | 学科 | 标题 | 掌握度 | 标签 | 高频马虎点 |',
      '| :--- | :--- | :--- | :--- | :--- | :--- |',
      ...all.slice(0, 120).map(
        (r) =>
          `| \`${r.id}\` | ${r.subject} | ${r.title.replace(/\|/g, '/')} | ${r.mastery} | ${r.tags.join(', ')} | ${r.pitfalls.join('；')} |`
      )
    ]
    atomicWriteFileSync(this.indexMdPath, lines.join('\n'))
  }

  startNoteMirrorWatcher(onExternalChange: (recordId: string) => void): void {
    this.onExternalChange = onExternalChange
    if (this.notesWatcher) return
    try {
      this.notesWatcher = fs.watch(this.notesDir, (_event, filename) => {
        if (!filename || !filename.endsWith('.md')) return
        const id = filename.slice(0, -3)
        if (this.selfWritingNotes.has(id)) return
        setTimeout(() => this.syncFromMirrorFile(id), 180)
      })
    } catch (err) {
      logger.warn('VaultStore', 'fs.watch 不可用，降级为按需同步', err)
    }
  }

  stopWatcher(): void {
    if (this.indexMdTimer) {
      clearTimeout(this.indexMdTimer)
      this.indexMdTimer = null
      this.writeVaultIndexMd()
    }
    this.notesWatcher?.close()
    this.notesWatcher = null
  }

  syncFromMirrorFile(id: string): boolean {
    const mdPath = this.noteMdPath(id)
    if (!fs.existsSync(mdPath)) return false
    const existing = this.getRecord(id)
    if (!existing) return false

    const raw = fs.readFileSync(mdPath, 'utf8')
    const fmMatch = raw.match(/^---\r?\n([\s\S]*?)\r?\n---/)
    const patch: Partial<StudyRecord> = {}

    if (fmMatch) {
      const fm = fmMatch[1]
      const titleM = fm.match(/^title:\s*(.+)$/m)
      if (titleM) patch.title = titleM[1].trim()
      const subjM = fm.match(/^subject:\s*([^\r\n]+)$/m)
      if (subjM && subjM[1].trim()) patch.subject = subjM[1].trim() as SubjectId
      const masteryM = fm.match(/^mastery:\s*(unseen|hard|careless|good|mastered)$/m)
      if (masteryM) patch.mastery = masteryM[1] as MasteryLevel
      const tagsM = fm.match(/^tags:\s*\[(.*)\]$/m)
      if (tagsM) {
        patch.tags = tagsM[1]
          .split(',')
          .map((s) => s.trim())
          .filter(Boolean)
      }
      const pitM = fm.match(/^pitfalls:\s*\[(.*)\]$/m)
      if (pitM) {
        patch.pitfalls = pitM[1]
          .split('|')
          .map((s) => s.trim())
          .filter(Boolean)
      }
    }

    const summaryMatch = raw.match(/## 精炼笔记与解析\r?\n([\s\S]*?)(?:\r?\n## 最近对话摘录|$)/)
    if (summaryMatch) {
      const body = summaryMatch[1].trim()
      if (body && body !== '（尚未整理）') {
        patch.summary = body
      }
    }

    const updated = this.saveRecord({ ...existing, ...patch }, { skipMirror: true })
    this.scheduleVaultIndexMd()
    this.onExternalChange?.(updated.id)
    return true
  }

  // ==================== 向量模型 API 与本地余弦检索（内存零磁盘读） ====================

  private loadVectors(): void {
    if (!fs.existsSync(this.vectorsPath)) return
    try {
      const parsed = JSON.parse(fs.readFileSync(this.vectorsPath, 'utf8')) as VectorIndexFile
      if (parsed && parsed.entries) {
        this.vectorIndex = parsed
      }
    } catch (err) {
      backupCorruptFile(this.vectorsPath, 'VaultStore.loadVectors', err)
      this.vectorIndex = { version: 1, entries: {} }
    }
  }

  private persistVectors(): void {
    atomicWriteFileSync(this.vectorsPath, JSON.stringify(this.vectorIndex))
  }

  buildRecordDocumentText(rec: StudyRecord): string {
    const recentChat = rec.messages
      .slice(-8)
      .map((m) => `${m.role === 'user' ? '问' : '答'}: ${m.content.slice(0, 400)}`)
      .join('\n')
    return [
      `标题: ${rec.title}`,
      `学科: ${rec.subject}`,
      rec.tags.length ? `标签: ${rec.tags.join(', ')}` : '',
      rec.pitfalls.length ? `易错与马虎点: ${rec.pitfalls.join('；')}` : '',
      rec.problemText ? `题干: ${rec.problemText}` : '',
      rec.summary ? `笔记总结: ${rec.summary}` : '',
      recentChat ? `对话记录:\n${recentChat}` : ''
    ]
      .filter(Boolean)
      .join('\n')
      .slice(0, 6000)
  }

  private resolveEmbeddingEndpoint(settings: AppSettings) {
    const emb = settings.embedding
    const baseUrl = (emb.reuseApiAuth ? settings.api.baseUrl : emb.baseUrl).replace(/\/+$/, '')
    const apiKey = emb.reuseApiAuth ? settings.api.apiKey : emb.apiKey
    const proxy = emb.useProxy ? settings.api.proxy : undefined
    return {
      url: baseUrl.endsWith('/embeddings') ? baseUrl : `${baseUrl}/embeddings`,
      apiKey,
      model: emb.model.trim() || 'text-embedding-3-small',
      proxy
    }
  }

  async fetchEmbeddingVector(text: string, settings?: AppSettings): Promise<{ vector: number[]; model: string }> {
    const cfg = settings || this.getSettings()
    const ep = this.resolveEmbeddingEndpoint(cfg)
    if (!ep.url || !ep.apiKey) {
      throw new Error('未配置向量模型 API 地址或 Key')
    }
    const headers: Record<string, string> = {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${ep.apiKey}`
    }
    const res = await requestJson<{ data: Array<{ embedding: number[] }> }>({
      url: ep.url,
      method: 'POST',
      headers,
      body: JSON.stringify({
        model: ep.model,
        input: text.slice(0, 6000)
      }),
      proxy: ep.proxy,
      timeoutMs: 30_000
    })
    const vec = res.data?.data?.[0]?.embedding
    if (!Array.isArray(vec) || vec.length === 0) {
      throw new Error('向量接口返回格式异常（缺少 data[0].embedding）')
    }
    return { vector: vec, model: ep.model }
  }

  async testEmbeddingConnection(settings: AppSettings): Promise<TestConnectionResult> {
    const t0 = Date.now()
    try {
      const { vector, model } = await this.fetchEmbeddingVector('CwK_Mentor 向量连通性测试', settings)
      return {
        ok: true,
        latencyMs: Date.now() - t0,
        message: `向量接口连通成功（模型 ${model}，维度 ${vector.length}）`
      }
    } catch (err) {
      return {
        ok: false,
        latencyMs: Date.now() - t0,
        message: err instanceof Error ? err.message : '向量接口连接失败'
      }
    }
  }

  async indexRecordEmbedding(recordId: string, force = false): Promise<boolean> {
    const settings = this.getSettings()
    if (!settings.embedding.enabled) return false
    const rec = this.getRecord(recordId)
    if (!rec) return false

    const doc = this.buildRecordDocumentText(rec)
    if (doc.trim().length < 6) return false
    const contentHash = crypto.createHash('sha1').update(doc).digest('hex')
    const existing = this.vectorIndex.entries[recordId]
    const targetModel = settings.embedding.model.trim() || 'text-embedding-3-small'

    if (!force && existing && existing.contentHash === contentHash && existing.model === targetModel) {
      return true
    }

    const { vector, model } = await this.fetchEmbeddingVector(doc, settings)
    this.vectorIndex.entries[recordId] = {
      recordId,
      model,
      contentHash,
      vector,
      preview: (rec.summary || rec.problemText || rec.title).slice(0, 180),
      updatedAt: Date.now()
    }
    this.persistVectors()
    const nextRec: StudyRecord = { ...rec, embeddingUpdatedAt: Date.now() }
    const embSeq = this.nextWriteSeq(nextRec.id)
    this.pendingAsyncRecords.delete(nextRec.id)
    atomicWriteFileSync(this.recordPath(nextRec.id), JSON.stringify(nextRec))
    this.lastFlushedSeq.set(nextRec.id, embSeq)
    this.putRecordCache(nextRec)
    this.updateCachesForRecord(nextRec)
    return true
  }

  async reindexAllEmbeddings(): Promise<{ indexed: number; failed: number; errors: string[] }> {
    const all = this.listRecords()
    let indexed = 0
    let failed = 0
    const errors: string[] = []
    for (const item of all) {
      try {
        const ok = await this.indexRecordEmbedding(item.id, true)
        if (ok) indexed++
      } catch (err) {
        failed++
        errors.push(`${item.title}: ${err instanceof Error ? err.message : String(err)}`)
      }
    }
    return { indexed, failed, errors }
  }

  async semanticSearch(
    query: string,
    options?: { subject?: SubjectId; topK?: number; excludeRecordId?: string }
  ): Promise<VectorSearchHit[]> {
    const q = query.trim()
    if (!q) return []
    const settings = this.getSettings()
    const topK = options?.topK ?? settings.embedding.topK ?? 4
    const allSummaries = this.listRecords(options?.subject).filter((r) => r.id !== options?.excludeRecordId)
    if (allSummaries.length === 0) return []

    let queryVector: number[] | null = null
    if (settings.embedding.enabled) {
      try {
        const res = await this.fetchEmbeddingVector(q, settings)
        queryVector = res.vector
      } catch (err) {
        logger.warn('VaultStore', '查询向量化失败，降级为词法检索', err)
        queryVector = null
      }
    }

    const hits: VectorSearchHit[] = []
    for (const sum of allSummaries) {
      // 直接从内存 docTextCache 读取，避免 O(n) 次同步磁盘 I/O
      const docText = this.docTextCache.get(sum.id) || `${sum.title}\n${sum.summary}\n${sum.pitfalls.join(' ')}`
      const lexScore = lexicalSimilarity(q, docText)
      const vecEntry = this.vectorIndex.entries[sum.id]

      let score = lexScore
      let method: 'vector' | 'hybrid_lexical' = 'hybrid_lexical'

      if (queryVector && vecEntry && vecEntry.vector.length === queryVector.length) {
        const cos = Math.max(0, cosineSimilarity(queryVector, vecEntry.vector))
        score = Number((0.78 * cos + 0.22 * lexScore).toFixed(4))
        method = 'vector'
      }

      if (score > 0.05) {
        hits.push({
          recordId: sum.id,
          title: sum.title,
          subject: sum.subject,
          score,
          method,
          snippet: (vecEntry?.preview || sum.summary || sum.pitfalls.join('；') || sum.title).slice(0, 220),
          pitfalls: sum.pitfalls,
          tags: sum.tags,
          updatedAt: sum.updatedAt
        })
      }
    }

    return hits.sort((a, b) => b.score - a.score).slice(0, topK)
  }

  // ==================== 按科目隔离的日期图库存储 ====================

  private loadGallery(): void {
    if (!fs.existsSync(this.galleryPath)) {
      this.galleryItems = []
      return
    }
    try {
      const parsed = JSON.parse(fs.readFileSync(this.galleryPath, 'utf8'))
      this.galleryItems = Array.isArray(parsed) ? parsed : []
    } catch (err) {
      backupCorruptFile(this.galleryPath, 'VaultStore.loadGallery', err)
      this.galleryItems = []
    }
  }

  private persistGallery(): void {
    atomicWriteFileSync(this.galleryPath, JSON.stringify(this.galleryItems, null, 2))
  }

  listGallery(subject: SubjectId): GalleryItem[] {
    return this.galleryItems
      .filter((item) => item.subject === subject)
      .sort((a, b) => b.createdAt - a.createdAt)
  }

  addGalleryItem(subject: SubjectId, dataUrl: string, caption?: string): GalleryItem {
    const assetName = this.saveAssetDataUrl(dataUrl, 'gal')
    const now = Date.now()
    const d = new Date(now)
    const dateKey = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`
    const timeStr = `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}:${String(d.getSeconds()).padStart(2, '0')}`
    const item: GalleryItem = {
      id: `gal_${now.toString(36)}_${crypto.randomBytes(3).toString('hex')}`,
      subject,
      dateKey,
      assetName,
      caption: caption || `屏幕批注 ${timeStr}`,
      createdAt: now
    }
    this.galleryItems.unshift(item)
    this.persistGallery()
    this.recordActivity(subject, 'overlay', item.caption)
    return item
  }

  deleteGalleryItem(id: string): boolean {
    const idx = this.galleryItems.findIndex((i) => i.id === id)
    if (idx < 0) return false
    const [removed] = this.galleryItems.splice(idx, 1)
    this.persistGallery()
    try {
      const p = this.getAssetPath(removed.assetName)
      if (fs.existsSync(p)) fs.unlinkSync(p)
    } catch (err) {
      logger.warn('VaultStore', `删除图库文件失败: ${removed.assetName}`, err)
    }
    return true
  }

  // ==================== AI 生成自定义矢量图元库 ====================

  private loadCustomStamps(): void {
    if (!fs.existsSync(this.customStampsPath)) {
      this.customStamps = []
      return
    }
    try {
      const parsed = JSON.parse(fs.readFileSync(this.customStampsPath, 'utf8'))
      this.customStamps = Array.isArray(parsed) ? parsed : []
    } catch (err) {
      backupCorruptFile(this.customStampsPath, 'VaultStore.loadCustomStamps', err)
      this.customStamps = []
    }
  }

  private persistCustomStamps(): void {
    atomicWriteFileSync(this.customStampsPath, JSON.stringify(this.customStamps, null, 2))
  }

  listCustomStamps(category?: StampCategory): CustomStampDef[] {
    return this.customStamps
      .filter((s) => !category || s.category === category)
      .sort((a, b) => b.createdAt - a.createdAt)
  }

  saveCustomStamp(input: {
    id?: string
    name: string
    category: StampCategory
    svg: string
    defaultWidth?: number
    defaultHeight?: number
  }): CustomStampDef {
    const cleanSvg = sanitizeSvgMarkup(input.svg)
    const now = Date.now()
    const existingIdx = input.id ? this.customStamps.findIndex((s) => s.id === input.id) : -1
    const item: CustomStampDef = {
      id: existingIdx >= 0 ? this.customStamps[existingIdx].id : `cst_${now.toString(36)}_${crypto.randomBytes(2).toString('hex')}`,
      name: input.name.trim() || '自定义图元',
      category: input.category,
      svg: cleanSvg,
      defaultWidth: input.defaultWidth ?? 110,
      defaultHeight: input.defaultHeight ?? 110,
      createdAt: existingIdx >= 0 ? this.customStamps[existingIdx].createdAt : now
    }
    if (existingIdx >= 0) this.customStamps[existingIdx] = item
    else this.customStamps.unshift(item)
    this.persistCustomStamps()
    return item
  }

  deleteCustomStamp(id: string): boolean {
    const idx = this.customStamps.findIndex((s) => s.id === id)
    if (idx < 0) return false
    this.customStamps.splice(idx, 1)
    this.persistCustomStamps()
    return true
  }

  // ==================== 独立每日学习热力图统计 (activity.json) ====================

  private loadActivity(): void {
    if (!fs.existsSync(this.activityPath)) {
      this.activityMap = {}
      return
    }
    try {
      const parsed = JSON.parse(fs.readFileSync(this.activityPath, 'utf8'))
      this.activityMap = parsed && typeof parsed === 'object' ? parsed : {}
    } catch (err) {
      backupCorruptFile(this.activityPath, 'VaultStore.loadActivity', err)
      this.activityMap = {}
    }
  }

  private persistActivity(): void {
    atomicWriteFileSync(this.activityPath, JSON.stringify(this.activityMap, null, 2))
  }

  static todayDateKey(now = Date.now()): string {
    const d = new Date(now)
    return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`
  }

  recordActivity(
    subject: SubjectId,
    kind: 'draft' | 'ai' | 'overlay',
    title?: string,
    dateKey = VaultStore.todayDateKey()
  ): void {
    if (!this.activityMap[dateKey]) {
      this.activityMap[dateKey] = {}
    }
    const day = this.activityMap[dateKey]
    if (!day[subject]) {
      day[subject] = { draftEdits: 0, aiTurns: 0, overlaySaves: 0, total: 0, titles: [] }
    }
    const entry = day[subject]
    if (kind === 'draft') entry.draftEdits += 1
    else if (kind === 'ai') entry.aiTurns += 1
    else if (kind === 'overlay') entry.overlaySaves += 1
    entry.total = entry.draftEdits + entry.aiTurns + entry.overlaySaves

    const cleanTitle = (title || '').trim()
    if (cleanTitle && !entry.titles.includes(cleanTitle)) {
      entry.titles = [cleanTitle, ...entry.titles].slice(0, 8)
    }
    this.persistActivity()
  }

  getActivityCalendar(): ActivityCalendarMap {
    return this.activityMap
  }
}
