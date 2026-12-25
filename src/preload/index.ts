import { contextBridge, ipcRenderer, webUtils } from 'electron'
import type { CanvasStatePatch } from '../main/vault/vaultStore'
import type { StampGenMessage, StampGenResult } from '../main/ai/stampGenerator'
import type {
  ActivityCalendarMap,
  AcpConnectionStatus,
  AppSettings,
  CustomStampDef,
  GalleryItem,
  MarkdownFileData,
  MarkdownFolderData,
  MasteryLevel,
  MentorStreamEvent,
  ReaderAiAskPayload,
  ReaderAiStreamEvent,
  ReaderAnnotationsData,
  SendMentorPayload,
  StampCategory,
  StudyRecord,
  StudyRecordSummary,
  SubjectId,
  TestConnectionResult,
  VectorSearchHit
} from '../shared/types'

export interface CwkApiBridge {
  getSettings(): Promise<AppSettings>
  saveSettings(settings: AppSettings): Promise<AppSettings>
  setAlwaysOnTop(flag: boolean): Promise<boolean>
  getVaultPath(): Promise<string>
  openVaultFolder(): Promise<boolean>
  pickMarkdownFile(): Promise<MarkdownFileData | null>
  pickMarkdownFolder(): Promise<MarkdownFolderData | null>
  readMarkdownFile(filePath: string): Promise<MarkdownFileData | null>
  listMarkdownFolder(dirPath: string): Promise<MarkdownFolderData | null>
  showFileInFolder(filePath: string): Promise<boolean>
  getPathForFile(file: File): string
  loadReaderAnnotations(filePath: string): Promise<ReaderAnnotationsData | null>
  saveReaderAnnotations(data: ReaderAnnotationsData): Promise<boolean>
  captureWindowRect(rect: { x: number; y: number; width: number; height: number }): Promise<string | null>
  askReaderAi(payload: ReaderAiAskPayload): Promise<{ accepted: boolean }>
  stopReaderAi(requestId: string): Promise<boolean>
  onReaderAiStream(cb: (event: ReaderAiStreamEvent) => void): () => void
  toggleFloatBall(): Promise<boolean>
  setOverlaySubject(subjectId: SubjectId, subjectName: string): Promise<boolean>

  listGallery(subject: SubjectId): Promise<GalleryItem[]>
  addGallery(subject: SubjectId, dataUrl: string, caption?: string): Promise<GalleryItem>
  deleteGallery(id: string): Promise<boolean>
  onGalleryUpdated(cb: (item: GalleryItem) => void): () => void

  listCustomStamps(category?: StampCategory): Promise<CustomStampDef[]>
  saveCustomStamp(input: { id?: string; name: string; category: StampCategory; svg: string }): Promise<CustomStampDef>
  deleteCustomStamp(id: string): Promise<boolean>
  generateCustomStamp(
    category: StampCategory,
    history: StampGenMessage[],
    prompt: string
  ): Promise<StampGenResult>

  getActivityCalendar(): Promise<ActivityCalendarMap>

  triggerCapture(): Promise<string | null>
  copyImageDataUrl(dataUrl: string): Promise<boolean>
  readClipboardImage(): Promise<string | null>
  onCapturedImage(cb: (dataUrl: string) => void): () => void

  saveAsset(dataUrl: string, prefix?: string): Promise<string>
  readAsset(assetName: string): Promise<string | null>
  openImageViewer(payload: {
    title?: string
    images: Array<{ src: string; label?: string }>
  }): Promise<boolean>

  listRecords(subject?: SubjectId): Promise<StudyRecordSummary[]>
  getRecord(id: string): Promise<StudyRecord | null>
  createRecord(subject?: SubjectId, title?: string): Promise<StudyRecord>
  saveRecord(record: StudyRecord): Promise<StudyRecord>
  saveCanvasState(
    id: string,
    patch: CanvasStatePatch,
    options?: { immediateFlush?: boolean }
  ): Promise<{ ok: boolean; updatedAt: number } | null>
  onFlushBeforeQuit(cb: () => void): () => void
  notifyFlushDone(): void
  onShortcutWarning(cb: (msg: string) => void): () => void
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
  ): Promise<StudyRecord | null>
  deleteRecord(id: string): Promise<boolean>
  onRecordExternalUpdated(cb: (recordId: string) => void): () => void

  semanticSearch(
    query: string,
    options?: { subject?: SubjectId; topK?: number; excludeRecordId?: string }
  ): Promise<VectorSearchHit[]>
  indexRecord(recordId: string, force?: boolean): Promise<boolean>
  reindexAll(): Promise<{ indexed: number; failed: number; errors: string[] }>
  testEmbedding(settings?: AppSettings): Promise<TestConnectionResult>

  testApi(settings?: AppSettings): Promise<TestConnectionResult>
  fetchModels(settings?: AppSettings, target?: 'api' | 'embedding'): Promise<string[]>
  getAcpStatus(): Promise<AcpConnectionStatus>
  connectAcp(profileId?: string): Promise<AcpConnectionStatus>
  disconnectAcp(): Promise<void>

  sendMentorMessage(payload: SendMentorPayload): Promise<{ accepted: boolean }>
  stopMentorMessage(requestId: string, recordId?: string): Promise<boolean>
  compactConversation(recordId: string): Promise<{ removedCount: number; usedAi: boolean; record: StudyRecord | null }>
  cleanupInvalidMessages(recordId: string): Promise<{ removedCount: number; record: StudyRecord | null }>
  deleteMentorMessages(recordId: string, messageIds: string[]): Promise<StudyRecord | null>
  clearMentorMessages(recordId: string): Promise<StudyRecord | null>
  regenerateMentorMessage(params: {
    requestId: string
    recordId: string
    targetMessageId: string
  }): Promise<{ accepted: boolean }>
  onMentorStream(cb: (event: MentorStreamEvent) => void): () => void
}

const api: CwkApiBridge = {
  getSettings: () => ipcRenderer.invoke('cwk:get-settings'),
  saveSettings: (s) => ipcRenderer.invoke('cwk:save-settings', s),
  setAlwaysOnTop: (flag) => ipcRenderer.invoke('cwk:set-always-on-top', flag),
  getVaultPath: () => ipcRenderer.invoke('cwk:get-vault-path'),
  openVaultFolder: () => ipcRenderer.invoke('cwk:open-vault-folder'),
  pickMarkdownFile: () => ipcRenderer.invoke('cwk:pick-markdown-file'),
  pickMarkdownFolder: () => ipcRenderer.invoke('cwk:pick-markdown-folder'),
  readMarkdownFile: (filePath) => ipcRenderer.invoke('cwk:read-markdown-file', filePath),
  listMarkdownFolder: (dirPath) => ipcRenderer.invoke('cwk:list-markdown-folder', dirPath),
  showFileInFolder: (filePath) => ipcRenderer.invoke('cwk:show-file-in-folder', filePath),
  getPathForFile: (file) => {
    try {
      return webUtils.getPathForFile(file) || ''
    } catch {
      return ''
    }
  },
  loadReaderAnnotations: (filePath) => ipcRenderer.invoke('cwk:load-reader-annotations', filePath),
  saveReaderAnnotations: (data) => ipcRenderer.invoke('cwk:save-reader-annotations', data),
  captureWindowRect: (rect) => ipcRenderer.invoke('cwk:capture-window-rect', rect),
  askReaderAi: (payload) => ipcRenderer.invoke('cwk:reader-ai-ask', payload),
  stopReaderAi: (requestId) => ipcRenderer.invoke('cwk:reader-ai-stop', requestId),
  onReaderAiStream: (cb) => {
    const handler = (_e: Electron.IpcRendererEvent, ev: ReaderAiStreamEvent) => cb(ev)
    ipcRenderer.on('cwk:reader-ai-stream', handler)
    return () => ipcRenderer.removeListener('cwk:reader-ai-stream', handler)
  },
  toggleFloatBall: () => ipcRenderer.invoke('cwk:toggle-float-ball'),
  setOverlaySubject: (id, name) => ipcRenderer.invoke('cwk:set-overlay-subject', id, name),

  listGallery: (subject) => ipcRenderer.invoke('cwk:list-gallery', subject),
  addGallery: (subject, dataUrl, caption) => ipcRenderer.invoke('cwk:add-gallery', subject, dataUrl, caption),
  deleteGallery: (id) => ipcRenderer.invoke('cwk:delete-gallery', id),
  onGalleryUpdated: (cb) => {
    const handler = (_e: Electron.IpcRendererEvent, item: GalleryItem) => cb(item)
    ipcRenderer.on('cwk:gallery-updated', handler)
    return () => ipcRenderer.removeListener('cwk:gallery-updated', handler)
  },

  listCustomStamps: (cat) => ipcRenderer.invoke('cwk:list-custom-stamps', cat),
  saveCustomStamp: (input) => ipcRenderer.invoke('cwk:save-custom-stamp', input),
  deleteCustomStamp: (id) => ipcRenderer.invoke('cwk:delete-custom-stamp', id),
  generateCustomStamp: (cat, history, prompt) =>
    ipcRenderer.invoke('cwk:generate-custom-stamp', cat, history, prompt),

  getActivityCalendar: () => ipcRenderer.invoke('cwk:get-activity-calendar'),

  triggerCapture: () => ipcRenderer.invoke('cwk:trigger-capture'),
  copyImageDataUrl: (d) => ipcRenderer.invoke('cwk:copy-image-dataurl', d),
  readClipboardImage: () => ipcRenderer.invoke('cwk:read-clipboard-image'),
  onCapturedImage: (cb) => {
    const handler = (_e: Electron.IpcRendererEvent, dataUrl: string) => cb(dataUrl)
    ipcRenderer.on('cwk:captured-image', handler)
    return () => ipcRenderer.removeListener('cwk:captured-image', handler)
  },

  saveAsset: (d, prefix) => ipcRenderer.invoke('cwk:save-asset', d, prefix),
  readAsset: (name) => ipcRenderer.invoke('cwk:read-asset', name),
  openImageViewer: (payload) => ipcRenderer.invoke('cwk:open-image-viewer', payload),

  listRecords: (subj) => ipcRenderer.invoke('cwk:list-records', subj),
  getRecord: (id) => ipcRenderer.invoke('cwk:get-record', id),
  createRecord: (subj, title) => ipcRenderer.invoke('cwk:create-record', subj, title),
  saveRecord: (rec) => ipcRenderer.invoke('cwk:save-record', rec),
  saveCanvasState: (id, patch, options) => ipcRenderer.invoke('cwk:save-canvas-state', id, patch, options),
  onFlushBeforeQuit: (cb) => {
    const h = () => cb()
    ipcRenderer.on('cwk:flush-before-quit', h)
    return () => ipcRenderer.removeListener('cwk:flush-before-quit', h)
  },
  notifyFlushDone: () => ipcRenderer.send('cwk:flush-done'),
  onShortcutWarning: (cb) => {
    const h = (_e: Electron.IpcRendererEvent, msg: string) => cb(msg)
    ipcRenderer.on('cwk:shortcut-warning', h)
    return () => ipcRenderer.removeListener('cwk:shortcut-warning', h)
  },
  patchRecord: (id, patch) => ipcRenderer.invoke('cwk:patch-record', id, patch),
  deleteRecord: (id) => ipcRenderer.invoke('cwk:delete-record', id),
  onRecordExternalUpdated: (cb) => {
    const handler = (_e: Electron.IpcRendererEvent, recordId: string) => cb(recordId)
    ipcRenderer.on('cwk:record-external-updated', handler)
    return () => ipcRenderer.removeListener('cwk:record-external-updated', handler)
  },

  semanticSearch: (q, opts) => ipcRenderer.invoke('cwk:semantic-search', q, opts),
  indexRecord: (id, force) => ipcRenderer.invoke('cwk:index-record', id, force),
  reindexAll: () => ipcRenderer.invoke('cwk:reindex-all'),
  testEmbedding: (s) => ipcRenderer.invoke('cwk:test-embedding', s),

  testApi: (s) => ipcRenderer.invoke('cwk:test-api', s),
  fetchModels: (s, target) => ipcRenderer.invoke('cwk:fetch-models', s, target),
  getAcpStatus: () => ipcRenderer.invoke('cwk:acp-status'),
  connectAcp: (profileId) => ipcRenderer.invoke('cwk:acp-connect', profileId),
  disconnectAcp: () => ipcRenderer.invoke('cwk:acp-disconnect'),

  sendMentorMessage: (payload) => ipcRenderer.invoke('cwk:mentor-send', payload),
  stopMentorMessage: (reqId, recId) => ipcRenderer.invoke('cwk:mentor-stop', reqId, recId),
  compactConversation: (recId) => ipcRenderer.invoke('cwk:mentor-compact', recId),
  cleanupInvalidMessages: (recId) => ipcRenderer.invoke('cwk:mentor-cleanup-invalid', recId),
  deleteMentorMessages: (recId, ids) => ipcRenderer.invoke('cwk:mentor-delete-messages', recId, ids),
  clearMentorMessages: (recId) => ipcRenderer.invoke('cwk:mentor-clear-messages', recId),
  regenerateMentorMessage: (params) => ipcRenderer.invoke('cwk:mentor-regenerate', params),
  onMentorStream: (cb) => {
    const handler = (_e: Electron.IpcRendererEvent, ev: MentorStreamEvent) => cb(ev)
    ipcRenderer.on('cwk:mentor-stream', handler)
    return () => ipcRenderer.removeListener('cwk:mentor-stream', handler)
  }
}

contextBridge.exposeInMainWorld('cwk', api)
