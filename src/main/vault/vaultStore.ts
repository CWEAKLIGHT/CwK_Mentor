import fs from 'fs'
import path from 'path'
import crypto from 'crypto'
import type {
  AppSettings,
  GalleryItem,
  MasteryLevel,
  StudyRecord,
  StudyRecordSummary,
  SubjectId,
  TestConnectionResult,
  VectorSearchHit
} from '../../shared/types'
import { createDefaultSettings, createEmptyRecord } from '../../shared/defaults'
import { cosineSimilarity, lexicalSimilarity } from '../../shared/mathTools'
import { requestJson } from '../ai/httpProxy'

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

export interface SecretCodec {
  encrypt(plain: string): string
  decrypt(stored: string): string
}

const noopCodec: SecretCodec = {
  encrypt: (p) => p,
  decrypt: (s) => s
}

/**
 * 本地自动化历史存储 + 向量记忆库 + ACP Markdown 镜像同步引擎
 */
export class VaultStore {
  readonly rootDir: string
  readonly recordsDir: string
  readonly notesDir: string
  readonly assetsDir: string
  readonly settingsPath: string
  readonly vectorsPath: string
  readonly galleryPath: string
  readonly indexMdPath: string

  private codec: SecretCodec
  private vectorIndex: VectorIndexFile = { version: 1, entries: {} }
  private galleryItems: GalleryItem[] = []
  private notesWatcher: fs.FSWatcher | null = null
  private selfWritingNotes = new Set<string>()
  private onExternalChange?: (recordId: string) => void

  constructor(rootDir: string, codec?: SecretCodec) {
    this.rootDir = rootDir
    this.recordsDir = path.join(rootDir, 'records')
    this.notesDir = path.join(rootDir, 'notes')
    this.assetsDir = path.join(rootDir, 'assets')
    this.settingsPath = path.join(rootDir, 'settings.json')
    this.vectorsPath = path.join(rootDir, 'vectors.json')
    this.galleryPath = path.join(rootDir, 'gallery.json')
    this.indexMdPath = path.join(rootDir, 'INDEX.md')
    this.codec = codec || noopCodec

    fs.mkdirSync(this.recordsDir, { recursive: true })
    fs.mkdirSync(this.notesDir, { recursive: true })
    fs.mkdirSync(this.assetsDir, { recursive: true })

    this.loadVectors()
    this.loadGallery()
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
          profiles: Array.isArray(raw.acp?.profiles) && raw.acp.profiles.length > 0
            ? raw.acp.profiles
            : defaults.acp.profiles
        },
        embedding: {
          ...defaults.embedding,
          ...(raw.embedding || {})
        },
        canvas: {
          ...defaults.canvas,
          ...(raw.canvas || {})
        },
        subjects:
          Array.isArray(raw.subjects) && raw.subjects.length > 0
            ? raw.subjects
            : defaults.subjects
      }
      if (merged.api.apiKey) merged.api.apiKey = this.codec.decrypt(merged.api.apiKey)
      if (merged.embedding.apiKey) merged.embedding.apiKey = this.codec.decrypt(merged.embedding.apiKey)
      return merged
    } catch {
      return defaults
    }
  }

  saveSettings(settings: AppSettings): AppSettings {
    const toWrite: AppSettings = structuredClone(settings)
    if (toWrite.api.apiKey) {
      toWrite.api.apiKey = this.codec.encrypt(toWrite.api.apiKey)
    }
    if (toWrite.embedding.apiKey) {
      toWrite.embedding.apiKey = this.codec.encrypt(toWrite.embedding.apiKey)
    }
    fs.writeFileSync(this.settingsPath, JSON.stringify(toWrite, null, 2), 'utf8')
    return settings
  }

  // ==================== 图片资源存储 ====================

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
    fs.writeFileSync(path.join(this.assetsDir, fileName), buf)
    return fileName
  }

  getAssetPath(assetName: string): string {
    const safe = path.basename(assetName)
    return path.join(this.assetsDir, safe)
  }

  readAssetAsDataUrl(assetName: string): string | null {
    const full = this.getAssetPath(assetName)
    if (!fs.existsSync(full)) return null
    const ext = path.extname(full).toLowerCase()
    const mime = ext === '.jpg' || ext === '.jpeg' ? 'image/jpeg' : ext === '.webp' ? 'image/webp' : 'image/png'
    const b64 = fs.readFileSync(full).toString('base64')
    return `data:${mime};base64,${b64}`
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
    const rec = createEmptyRecord(id, subject, title)
    return this.saveRecord(rec)
  }

  getRecord(id: string): StudyRecord | null {
    const p = this.recordPath(id)
    if (!fs.existsSync(p)) return null
    try {
      return JSON.parse(fs.readFileSync(p, 'utf8')) as StudyRecord
    } catch {
      return null
    }
  }

  saveRecord(record: StudyRecord, options?: { skipMirror?: boolean }): StudyRecord {
    const next: StudyRecord = {
      ...record,
      updatedAt: Date.now()
    }
    fs.writeFileSync(this.recordPath(next.id), JSON.stringify(next, null, 2), 'utf8')
    if (!options?.skipMirror) {
      this.writeNoteMirror(next)
      this.writeVaultIndexMd()
    }
    return next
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
      ...(patch.subject !== undefined ? { subject: patch.subject } : {}),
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
    fs.unlinkSync(p)
    const md = this.noteMdPath(id)
    if (fs.existsSync(md)) fs.unlinkSync(md)
    delete this.vectorIndex.entries[id]
    this.persistVectors()
    this.writeVaultIndexMd()
    return true
  }

  listRecords(subject?: SubjectId): StudyRecordSummary[] {
    if (!fs.existsSync(this.recordsDir)) return []
    const files = fs.readdirSync(this.recordsDir).filter((f) => f.endsWith('.json'))
    const list: StudyRecordSummary[] = []
    for (const file of files) {
      try {
        const rec = JSON.parse(fs.readFileSync(path.join(this.recordsDir, file), 'utf8')) as StudyRecord
        if (subject && rec.subject !== subject) continue
        list.push({
          id: rec.id,
          title: rec.title,
          subject: rec.subject,
          tags: rec.tags || [],
          pitfalls: rec.pitfalls || [],
          summary: rec.summary || '',
          mastery: rec.mastery || 'unseen',
          dueAt: rec.review?.dueAt ?? rec.createdAt,
          updatedAt: rec.updatedAt,
          createdAt: rec.createdAt,
          messageCount: rec.messages?.length ?? 0,
          hasEmbedding: Boolean(this.vectorIndex.entries[rec.id])
        })
      } catch {
        // skip corrupted record
      }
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
    fs.writeFileSync(mdPath, lines.join('\n'), 'utf8')
    setTimeout(() => this.selfWritingNotes.delete(rec.id), 400)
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
    fs.writeFileSync(this.indexMdPath, lines.join('\n'), 'utf8')
  }

  /**
   * 监听 notes/*.md，当 ACP Agent 直接编辑笔记文件时自动回写 StudyRecord JSON
   */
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
    } catch {
      // fs.watch 在部分虚拟文件系统不可用时静默降级
    }
  }

  stopWatcher(): void {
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
    this.writeVaultIndexMd()
    this.onExternalChange?.(updated.id)
    return true
  }

  // ==================== 向量模型 API 与本地余弦检索 ====================

  private loadVectors(): void {
    if (!fs.existsSync(this.vectorsPath)) return
    try {
      const parsed = JSON.parse(fs.readFileSync(this.vectorsPath, 'utf8')) as VectorIndexFile
      if (parsed && parsed.entries) {
        this.vectorIndex = parsed
      }
    } catch {
      this.vectorIndex = { version: 1, entries: {} }
    }
  }

  private persistVectors(): void {
    fs.writeFileSync(this.vectorsPath, JSON.stringify(this.vectorIndex), 'utf8')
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
    // 更新记录上的 embedding 时间戳（不触发冗余 mirror 重写）
    rec.embeddingUpdatedAt = Date.now()
    fs.writeFileSync(this.recordPath(rec.id), JSON.stringify(rec, null, 2), 'utf8')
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
      } catch {
        queryVector = null
      }
    }

    const hits: VectorSearchHit[] = []
    for (const sum of allSummaries) {
      const rec = this.getRecord(sum.id)
      if (!rec) continue
      const docText = this.buildRecordDocumentText(rec)
      const lexScore = lexicalSimilarity(q, docText)
      const vecEntry = this.vectorIndex.entries[rec.id]

      let score = lexScore
      let method: 'vector' | 'hybrid_lexical' = 'hybrid_lexical'

      if (queryVector && vecEntry && vecEntry.vector.length === queryVector.length) {
        const cos = Math.max(0, cosineSimilarity(queryVector, vecEntry.vector))
        score = Number((0.78 * cos + 0.22 * lexScore).toFixed(4))
        method = 'vector'
      }

      if (score > 0.05) {
        hits.push({
          recordId: rec.id,
          title: rec.title,
          subject: rec.subject,
          score,
          method,
          snippet: (rec.summary || rec.problemText || rec.pitfalls.join('；') || rec.title).slice(0, 220),
          pitfalls: rec.pitfalls,
          tags: rec.tags,
          updatedAt: rec.updatedAt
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
    } catch {
      this.galleryItems = []
    }
  }

  private persistGallery(): void {
    fs.writeFileSync(this.galleryPath, JSON.stringify(this.galleryItems, null, 2), 'utf8')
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
    } catch {
      // ignore
    }
    return true
  }
}
