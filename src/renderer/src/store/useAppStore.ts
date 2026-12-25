import { create } from 'zustand'
import {
  DEFAULT_SUBJECTS,
  type AcpConnectionStatus,
  type ActivityCalendarMap,
  type AppSettings,
  type BuiltinStampKind,
  type CanvasImageItem,
  type CanvasLayer,
  type CanvasStamp,
  type CustomStampDef,
  type GalleryItem,
  type MarkdownFileData,
  type MarkdownFolderData,
  type MasteryLevel,
  type MentorActionMode,
  type MentorStreamEvent,
  type PinnedCard,
  type StampCategory,
  type StampKind,
  type Stroke,
  type StudyRecord,
  type StudyRecordSummary,
  type SubjectId,
  type ToolEventBadge
} from '../../../shared/types'
import { createDefaultSettings } from '../../../shared/defaults'
import {
  ensureRecordInSubjectTabs,
  isItemInDraftVersion,
  moveRecordInSubjectTabs,
  pickSubjectTargetRecordId,
  reconcileSubjectTabs,
  removeDraftVersionFromRecord,
  removeRecordFromSubjectTabs,
  resolveSubjectId,
  type SubjectTabsState
} from '../../../shared/draftIsolation'

export type ActiveModal =
  | 'none'
  | 'command'
  | 'circuits'
  | 'matrix'
  | 'calculus'
  | 'history'
  | 'gallery'
  | 'stamp_workshop'
  | 'settings'
export type SettingsTab = 'api' | 'acp' | 'embedding' | 'subjects' | 'appearance'
export type CanvasTool = 'pen' | 'red_pen' | 'eraser' | 'region_select' | 'pan' | 'stamp'
export type StampRibbonMode = 'blank' | 'circuits' | 'math'

export interface PendingStampState {
  kind: StampKind
  label: string
  rotation: number
  scale: number
  customStampId?: string
  customSvg?: string
}

interface AppState {
  ready: boolean
  settings: AppSettings
  records: StudyRecordSummary[]
  activeSubjectId: SubjectId
  openTabsBySubject: Record<SubjectId, string[]>
  lastActiveBySubject: Record<SubjectId, string>
  openRecordIds: string[]
  activeRecord: StudyRecord | null
  galleryItems: GalleryItem[]
  customStamps: CustomStampDef[]
  activityCalendar: ActivityCalendarMap
  assetCache: Record<string, string>
  acpStatus: AcpConnectionStatus

  // 极简界面状态
  mentorOpen: boolean
  alwaysOnTop: boolean
  activeModal: ActiveModal
  settingsTab: SettingsTab
  stampRibbonMode: StampRibbonMode
  heatmapOpen: boolean
  toast: string | null

  // Obsidian 风格 Markdown 文档阅读器状态
  docReaderOpen: boolean
  docReaderExpanded: boolean
  docReaderMinimized: boolean
  docReaderWidth: number
  boldBeigeHighlight: boolean
  docReaderFile: MarkdownFileData | null
  docReaderFolder: MarkdownFolderData | null
  docReaderRecent: Array<{ path: string; name: string; dir: string; openedAt: number }>

  // 画板交互状态
  tool: CanvasTool
  penColor: string
  penWidth: number
  activeLayer: CanvasLayer
  showAnnotations: boolean
  pendingStamp: PendingStampState | null
  undoStack: Array<{
    strokes: Stroke[]
    stamps: CanvasStamp[]
    canvasImages: CanvasImageItem[]
    pinnedCards: PinnedCard[]
  }>
  redoStack: Array<{
    strokes: Stroke[]
    stamps: CanvasStamp[]
    canvasImages: CanvasImageItem[]
    pinnedCards: PinnedCard[]
  }>

  // 流式 AI 导师状态
  streamingRequestId: string | null
  streamingText: string
  streamingThinking: string
  streamingTools: ToolEventBadge[]
  pendingDraftImage: { dataUrl: string; label: string } | null
  pendingAttachments: Array<{ dataUrl: string; label: string }>
  composerDraft: { text: string; mode: MentorActionMode; nonce: number } | null

  // 画布截图导出回调（由 InkCanvas 注册）
  captureCanvasSnapshot: ((region?: { x: number; y: number; w: number; h: number }) => Promise<string | null>) | null

  // Actions
  init(): Promise<void>
  showToast(msg: string): void
  setMentorOpen(open: boolean): void
  toggleAlwaysOnTop(): Promise<void>
  setDocReaderOpen(open: boolean): void
  setDocReaderExpanded(expanded: boolean): void
  setDocReaderMinimized(minimized: boolean): void
  setDocReaderWidth(width: number): void
  setBoldBeigeHighlight(enabled: boolean): void
  openMarkdownFileDialog(): Promise<void>
  openMarkdownFolderDialog(): Promise<void>
  openMarkdownByPath(filePath: string): Promise<void>
  openDroppedMarkdownFile(file: File): Promise<void>
  refreshCurrentMarkdownFile(): Promise<void>
  removeRecentMarkdown(filePath: string): void
  setActiveModal(modal: ActiveModal, settingsTab?: SettingsTab): void
  setStampRibbonMode(mode: StampRibbonMode): void
  setHeatmapOpen(open: boolean): void
  refreshActivityCalendar(): Promise<void>
  refreshCustomStamps(): Promise<void>
  saveCustomStamp(input: { name: string; category: StampCategory; svg: string }): Promise<CustomStampDef | null>
  deleteCustomStamp(id: string): Promise<void>

  updateSettings(next: AppSettings): Promise<void>
  refreshSettings(): Promise<void>
  refreshRecords(): Promise<void>
  switchSubject(subjectId: SubjectId): Promise<void>
  openRecord(id: string): Promise<void>
  closeRecordTab(id: string): Promise<void>
  createNewRecord(subject?: SubjectId, title?: string): Promise<void>
  moveRecordToSubject(id: string, targetSubjectId: SubjectId): Promise<void>
  deleteRecord(id: string): Promise<void>
  addRecordTag(tag: string): void
  removeRecordTag(tag: string): void
  mutateActiveRecord(updater: (rec: StudyRecord) => StudyRecord, immediate?: boolean): void
  appendStrokeToActiveRecord(stroke: Stroke): void
  flushPendingSave(): Promise<void>

  // 画布工具操作
  setTool(tool: CanvasTool): void
  setPenColor(color: string): void
  setPenWidth(width: number): void
  toggleShowAnnotations(): void
  startStampPlacement(kind: BuiltinStampKind, label: string): void
  startCustomStampPlacement(def: CustomStampDef): void
  rotatePendingStamp(): void
  scalePendingStamp(delta: number): void
  updateCanvasStamp(id: string, patch: Partial<Pick<CanvasStamp, 'x' | 'y' | 'rotation' | 'scale' | 'label'>>): void
  deleteCanvasStamp(id: string): void
  setRecordMastery(mastery: MasteryLevel): void
  pushUndoSnapshot(): void
  undo(): void
  redo(): void
  createNewDraftVersion(): void
  switchDraftVersion(v: number): void
  renameDraftVersion(v: number, name: string): void
  deleteDraftVersion(v: number): void
  refreshGallery(subjectId?: SubjectId): Promise<void>
  deleteGalleryItem(id: string): Promise<void>
  addPendingAttachments(items: Array<{ dataUrl: string; label: string }>): void
  removePendingAttachment(index: number): void
  syncOverlaySubject(): void
  addProblemImage(dataUrl: string, caption?: string): Promise<void>
  removeProblemImage(id: string): void
  addCanvasImage(dataUrl: string, caption?: string, dropWorldPos?: { x: number; y: number }): Promise<void>
  updateCanvasImage(
    id: string,
    patch: Partial<Pick<CanvasImageItem, 'x' | 'y' | 'width' | 'height' | 'caption' | 'locked'>>
  ): void
  removeCanvasImage(id: string): void
  pinCardToCanvas(
    title: string,
    markdown: string,
    options?: Partial<Pick<PinnedCard, 'kind' | 'sourceFilePath' | 'width' | 'height' | 'fontScale'>>
  ): void
  pinMarkdownFileToDraft(): Promise<void>
  updatePinnedCardPos(id: string, x: number, y: number): void
  updatePinnedCard(
    id: string,
    patch: Partial<
      Pick<
        PinnedCard,
        'x' | 'y' | 'width' | 'height' | 'title' | 'markdown' | 'fontScale' | 'collapsed' | 'locked' | 'sourceFilePath'
      >
    >
  ): void
  removePinnedCard(id: string): void
  setCanvasViewport(vp: { x: number; y: number; scale: number; width: number; height: number }): void
  ensureAssetLoaded(assetName: string): Promise<string | null>
  registerCanvasSnapshotFn(
    fn: ((region?: { x: number; y: number; w: number; h: number }) => Promise<string | null>) | null
  ): void

  // AI 双引擎动作
  refreshAcpStatus(): Promise<void>
  connectAcp(profileId?: string): Promise<void>
  disconnectAcp(): Promise<void>
  setPendingDraftImage(img: { dataUrl: string; label: string } | null): void
  prepareMentorPrompt(
    mode: MentorActionMode,
    defaultText: string,
    attachments?: Array<{ dataUrl: string; label: string }>
  ): void
  clearComposerDraft(): void
  sendMentor(mode: MentorActionMode, userText: string, extraImages?: Array<{ dataUrl: string; label: string }>): Promise<void>
  stopMentor(): Promise<void>
  compactCurrentConversation(): Promise<void>
  cleanupInvalidMessages(): Promise<void>
  deleteMessages(messageIds: string[]): Promise<void>
  clearCurrentConversation(): Promise<void>
  regenerateMessage(targetMessageId: string): Promise<void>
  handleStreamEvent(ev: MentorStreamEvent): void
}

let saveTimer: ReturnType<typeof setTimeout> | null = null
let toastTimer: ReturnType<typeof setTimeout> | null = null
let dirtyRecordId: string | null = null
let fullCanvasDirty = false
let pendingAppendStrokes: Stroke[] = []
let pendingMetaChanged = false
let latestCanvasViewport = { x: 0, y: 0, scale: 1, width: 960, height: 640 }
const MAX_ASSET_CACHE = 50

function putAssetCacheLru(cache: Record<string, string>, key: string, value: string): Record<string, string> {
  const next: Record<string, string> = {}
  const keys = Object.keys(cache).filter((k) => k !== key)
  const overflow = Math.max(0, keys.length - (MAX_ASSET_CACHE - 1))
  for (let i = overflow; i < keys.length; i++) {
    next[keys[i]] = cache[keys[i]]
  }
  next[key] = value
  return next
}

const OPEN_TABS_KEY = 'cwk_open_record_tabs'
const SUBJECT_TABS_KEY = 'cwk_subject_record_tabs_v2'

function loadSavedOpenTabs(): string[] {
  try {
    const raw = localStorage.getItem(OPEN_TABS_KEY)
    if (!raw) return []
    const parsed = JSON.parse(raw)
    return Array.isArray(parsed) ? parsed.filter((x): x is string => typeof x === 'string') : []
  } catch {
    return []
  }
}

function loadSavedSubjectTabs(): Partial<SubjectTabsState> | null {
  try {
    const raw = localStorage.getItem(SUBJECT_TABS_KEY)
    if (!raw) return null
    const parsed = JSON.parse(raw)
    return parsed && typeof parsed === 'object' ? (parsed as Partial<SubjectTabsState>) : null
  } catch {
    return null
  }
}

function persistSubjectTabs(state: SubjectTabsState): void {
  try {
    localStorage.setItem(SUBJECT_TABS_KEY, JSON.stringify(state))
  } catch {}
}

const RECENT_MD_KEY = 'cwk_recent_markdown_v1'
const BOLD_BEIGE_KEY = 'cwk_reader_bold_beige_v1'

function loadBoldBeigeHighlight(): boolean {
  try {
    return localStorage.getItem(BOLD_BEIGE_KEY) === '1'
  } catch {
    return false
  }
}
interface RecentMarkdownItem {
  path: string
  name: string
  dir: string
  openedAt: number
}

function loadRecentMarkdown(): RecentMarkdownItem[] {
  try {
    const raw = localStorage.getItem(RECENT_MD_KEY)
    if (!raw) return []
    const parsed = JSON.parse(raw)
    if (!Array.isArray(parsed)) return []
    return parsed.filter(
      (x): x is RecentMarkdownItem =>
        Boolean(x && typeof x.path === 'string' && typeof x.name === 'string')
    )
  } catch {
    return []
  }
}

function persistRecentMarkdown(items: RecentMarkdownItem[]): void {
  try {
    localStorage.setItem(RECENT_MD_KEY, JSON.stringify(items.slice(0, 16)))
  } catch {}
}

function pushRecentMarkdown(
  prev: RecentMarkdownItem[],
  file: MarkdownFileData
): RecentMarkdownItem[] {
  if (!file.path) return prev
  const next = [
    { path: file.path, name: file.name, dir: file.dir, openedAt: Date.now() },
    ...prev.filter((item) => item.path.toLowerCase() !== file.path.toLowerCase())
  ].slice(0, 16)
  persistRecentMarkdown(next)
  return next
}

function buildCanvasPatch(rec: StudyRecord, includeTags = false) {
  return {
    title: rec.title,
    subject: rec.subject,
    problemText: rec.problemText,
    problemImages: rec.problemImages,
    strokes: rec.strokes,
    stamps: rec.stamps,
    pinnedCards: rec.pinnedCards,
    canvasImages: rec.canvasImages,
    activeDraftVersion: rec.activeDraftVersion,
    draftVersionCount: rec.draftVersionCount,
    draftNames: rec.draftNames,
    ...(includeTags ? { tags: rec.tags } : {}),
    mastery: rec.mastery,
    review: rec.review
  }
}

export const useAppStore = create<AppState>((set, get) => ({
  ready: false,
  settings: createDefaultSettings(),
  records: [],
  activeSubjectId: 'circuits',
  openTabsBySubject: {},
  lastActiveBySubject: {},
  openRecordIds: [],
  activeRecord: null,
  galleryItems: [],
  customStamps: [],
  activityCalendar: {},
  assetCache: {},
  acpStatus: { connected: false, supportsImage: false },

  mentorOpen: true,
  alwaysOnTop: false,
  activeModal: 'none',
  settingsTab: 'api',
  stampRibbonMode: 'blank',
  heatmapOpen: false,
  toast: null,

  docReaderOpen: false,
  docReaderExpanded: false,
  docReaderMinimized: false,
  docReaderWidth: 480,
  boldBeigeHighlight: loadBoldBeigeHighlight(),
  docReaderFile: null,
  docReaderFolder: null,
  docReaderRecent: loadRecentMarkdown(),

  tool: 'pen',
  penColor: '#1e293b',
  penWidth: 2.6,
  activeLayer: 'draft',
  showAnnotations: true,
  pendingStamp: null,
  undoStack: [],
  redoStack: [],

  streamingRequestId: null,
  streamingText: '',
  streamingThinking: '',
  streamingTools: [],
  pendingDraftImage: null,
  pendingAttachments: [],
  composerDraft: null,

  captureCanvasSnapshot: null,

  init: async () => {
    const [settings, records, acpStatus, customStamps, activityCalendar] = await Promise.all([
      window.cwk.getSettings(),
      window.cwk.listRecords(),
      window.cwk.getAcpStatus(),
      window.cwk.listCustomStamps(),
      window.cwk.getActivityCalendar()
    ])
    const subjects = settings.subjects?.length ? settings.subjects : DEFAULT_SUBJECTS
    const savedTabs = loadSavedSubjectTabs()
    const legacyTabs = savedTabs ? [] : loadSavedOpenTabs()
    let tabState = reconcileSubjectTabs(savedTabs, records, subjects, legacyTabs)
    const targetSubjId = tabState.activeSubjectId
    const targetSubjInfo = subjects.find((s) => s.id === targetSubjId) || subjects[0]

    let activeRecord: StudyRecord | null = null
    const pickedId = pickSubjectTargetRecordId(tabState, targetSubjId, records, subjects)
    if (pickedId) {
      activeRecord = await window.cwk.getRecord(pickedId)
    }
    if (!activeRecord) {
      activeRecord = await window.cwk.createRecord(targetSubjId, `${targetSubjInfo?.name || '电路分析'} · 演算纸`)
    }

    const freshList = await window.cwk.listRecords()
    tabState = reconcileSubjectTabs(tabState, freshList, subjects)
    if (activeRecord) {
      tabState = ensureRecordInSubjectTabs(tabState, activeRecord.id, targetSubjId)
    }
    const openRecordIds = tabState.openTabsBySubject[targetSubjId] || (activeRecord ? [activeRecord.id] : [])
    persistSubjectTabs(tabState)

    const penColor = settings.canvas.theme === 'ink' ? '#e2e8f0' : '#1e293b'
    set({
      ready: true,
      settings,
      records: freshList,
      activeSubjectId: tabState.activeSubjectId,
      openTabsBySubject: tabState.openTabsBySubject,
      lastActiveBySubject: tabState.lastActiveBySubject,
      openRecordIds,
      activeRecord,
      acpStatus,
      customStamps,
      activityCalendar,
      penColor
    })
    if (activeRecord) {
      for (const p of activeRecord.problemImages) void get().ensureAssetLoaded(p.assetName)
      for (const ci of activeRecord.canvasImages) void get().ensureAssetLoaded(ci.assetName)
    }
    get().syncOverlaySubject()
    await get().refreshGallery(tabState.activeSubjectId)
  },

  showToast: (msg) => {
    if (toastTimer) clearTimeout(toastTimer)
    set({ toast: msg })
    toastTimer = setTimeout(() => set({ toast: null }), 2800)
  },

  setMentorOpen: (open) => set({ mentorOpen: open }),

  setDocReaderOpen: (open) =>
    set((s) => ({
      docReaderOpen: open,
      docReaderMinimized: open ? false : s.docReaderMinimized
    })),
  setDocReaderExpanded: (expanded) =>
    set({
      docReaderExpanded: expanded,
      docReaderMinimized: false
    }),
  setDocReaderMinimized: (minimized) =>
    set({
      docReaderMinimized: minimized,
      docReaderExpanded: minimized ? false : get().docReaderExpanded
    }),
  setDocReaderWidth: (width) =>
    set({ docReaderWidth: Math.max(320, Math.min(960, Math.round(width))) }),
  setBoldBeigeHighlight: (enabled) => {
    try {
      localStorage.setItem(BOLD_BEIGE_KEY, enabled ? '1' : '0')
    } catch {}
    set({ boldBeigeHighlight: enabled })
  },

  openMarkdownFileDialog: async () => {
    const file = await window.cwk.pickMarkdownFile()
    if (!file) return
    const recent = pushRecentMarkdown(get().docReaderRecent, file)
    set({
      docReaderFile: file,
      docReaderOpen: true,
      docReaderMinimized: false,
      docReaderRecent: recent
    })
    // 如果还没挂载文件夹，或文件不在当前文件夹下，自动列出同级文件夹方便切换
    const curDir = get().docReaderFolder?.dir
    if (!curDir || !file.path.toLowerCase().startsWith(curDir.toLowerCase())) {
      const folder = await window.cwk.listMarkdownFolder(file.dir)
      if (folder) set({ docReaderFolder: folder })
    }
    get().showToast(`已打开文档：${file.name}`)
  },

  openMarkdownFolderDialog: async () => {
    const folder = await window.cwk.pickMarkdownFolder()
    if (!folder) return
    set({ docReaderFolder: folder, docReaderOpen: true, docReaderMinimized: false })
    if (folder.files.length === 0) {
      get().showToast(`文件夹「${folder.name}」下暂无 .md 文档`)
      return
    }
    const first = await window.cwk.readMarkdownFile(folder.files[0].path)
    if (first) {
      const recent = pushRecentMarkdown(get().docReaderRecent, first)
      set({ docReaderFile: first, docReaderRecent: recent })
    }
    get().showToast(`已载入笔记库「${folder.name}」（共 ${folder.files.length} 篇）`)
  },

  openMarkdownByPath: async (filePath) => {
    const file = await window.cwk.readMarkdownFile(filePath)
    if (!file) {
      get().showToast('未能读取该文档（文件可能已移动或删除）')
      return
    }
    const recent = pushRecentMarkdown(get().docReaderRecent, file)
    set({
      docReaderFile: file,
      docReaderOpen: true,
      docReaderMinimized: false,
      docReaderRecent: recent
    })
    const curDir = get().docReaderFolder?.dir
    if (!curDir || !file.path.toLowerCase().startsWith(curDir.toLowerCase())) {
      const folder = await window.cwk.listMarkdownFolder(file.dir)
      if (folder) set({ docReaderFolder: folder })
    }
  },

  openDroppedMarkdownFile: async (file) => {
    const nativePath = window.cwk.getPathForFile(file)
    if (nativePath) {
      await get().openMarkdownByPath(nativePath)
      return
    }
    try {
      const content = await file.text()
      set({
        docReaderFile: {
          path: '',
          name: file.name,
          dir: '',
          content,
          mtimeMs: file.lastModified || Date.now()
        },
        docReaderOpen: true,
        docReaderMinimized: false
      })
      get().showToast(`已打开文档：${file.name}`)
    } catch {
      get().showToast('读取拖入的文档失败')
    }
  },

  refreshCurrentMarkdownFile: async () => {
    const cur = get().docReaderFile
    if (!cur?.path) {
      get().showToast('当前文档为临时拖入内容，无可刷新路径')
      return
    }
    const updated = await window.cwk.readMarkdownFile(cur.path)
    if (!updated) {
      get().showToast('刷新失败：原文件不存在或无读取权限')
      return
    }
    set({ docReaderFile: updated })
    if (get().docReaderFolder?.dir) {
      const folder = await window.cwk.listMarkdownFolder(get().docReaderFolder!.dir)
      if (folder) set({ docReaderFolder: folder })
    }
    get().showToast('已同步最新文档内容')
  },

  removeRecentMarkdown: (filePath) => {
    const next = get().docReaderRecent.filter(
      (item) => item.path.toLowerCase() !== filePath.toLowerCase()
    )
    persistRecentMarkdown(next)
    set({ docReaderRecent: next })
  },

  toggleAlwaysOnTop: async () => {
    const next = !get().alwaysOnTop
    const actual = await window.cwk.setAlwaysOnTop(next)
    set({ alwaysOnTop: actual })
    get().showToast(actual ? '窗口已置顶（方便对照网课/PDF）' : '已取消窗口置顶')
  },

  setActiveModal: (modal, tab) =>
    set((s) => ({ activeModal: modal, settingsTab: tab ?? s.settingsTab, heatmapOpen: false })),

  setStampRibbonMode: (mode) => set({ stampRibbonMode: mode }),

  setHeatmapOpen: (open) => {
    set({ heatmapOpen: open })
    if (open) void get().refreshActivityCalendar()
  },

  refreshActivityCalendar: async () => {
    const activityCalendar = await window.cwk.getActivityCalendar()
    set({ activityCalendar })
  },

  refreshCustomStamps: async () => {
    const customStamps = await window.cwk.listCustomStamps()
    set({ customStamps })
  },

  saveCustomStamp: async (input) => {
    const saved = await window.cwk.saveCustomStamp(input)
    await get().refreshCustomStamps()
    return saved
  },

  deleteCustomStamp: async (id) => {
    await window.cwk.deleteCustomStamp(id)
    await get().refreshCustomStamps()
    get().showToast('已删除自定义图元')
  },

  updateSettings: async (next) => {
    const prevTheme = get().settings.canvas.theme
    const saved = await window.cwk.saveSettings(next)
    const patch: Partial<AppState> = { settings: saved }
    if (prevTheme !== saved.canvas.theme) {
      patch.penColor = saved.canvas.theme === 'ink' ? '#e2e8f0' : '#1e293b'
    }
    set(patch)

    const subjects = saved.subjects?.length ? saved.subjects : DEFAULT_SUBJECTS
    const curSubj = get().activeSubjectId
    if (!subjects.some((s) => s.id === curSubj)) {
      await get().switchSubject(subjects[0].id)
    } else {
      get().syncOverlaySubject()
    }
  },

  refreshSettings: async () => {
    const saved = await window.cwk.getSettings()
    set({ settings: saved })
  },

  refreshRecords: async () => {
    const records = await window.cwk.listRecords()
    const subjects = get().settings.subjects?.length ? get().settings.subjects : DEFAULT_SUBJECTS
    let tabState = reconcileSubjectTabs(
      {
        activeSubjectId: get().activeSubjectId,
        openTabsBySubject: get().openTabsBySubject,
        lastActiveBySubject: get().lastActiveBySubject
      },
      records,
      subjects
    )
    const act = get().activeRecord
    if (act && records.some((r) => r.id === act.id)) {
      const actSubj = resolveSubjectId(act.subject, subjects)
      tabState = ensureRecordInSubjectTabs(tabState, act.id, actSubj)
    }
    persistSubjectTabs(tabState)
    set({
      records,
      activeSubjectId: tabState.activeSubjectId,
      openTabsBySubject: tabState.openTabsBySubject,
      lastActiveBySubject: tabState.lastActiveBySubject,
      openRecordIds: tabState.openTabsBySubject[tabState.activeSubjectId] || []
    })
  },

  switchSubject: async (subjectId) => {
    await get().flushPendingSave()
    const subjects = get().settings.subjects?.length ? get().settings.subjects : DEFAULT_SUBJECTS
    const targetSubjId = resolveSubjectId(subjectId, subjects)
    const targetSubjInfo = subjects.find((s) => s.id === targetSubjId) || subjects[0]

    const curRec = get().activeRecord
    if (
      get().activeSubjectId === targetSubjId &&
      curRec &&
      resolveSubjectId(curRec.subject, subjects) === targetSubjId
    ) {
      return
    }

    let records = await window.cwk.listRecords()
    let tabState = reconcileSubjectTabs(
      {
        activeSubjectId: targetSubjId,
        openTabsBySubject: get().openTabsBySubject,
        lastActiveBySubject: get().lastActiveBySubject
      },
      records,
      subjects
    )

    let nextRecord: StudyRecord | null = null
    let createdFresh = false
    const pickedId = pickSubjectTargetRecordId(tabState, targetSubjId, records, subjects)
    if (pickedId) {
      nextRecord = await window.cwk.getRecord(pickedId)
    }
    if (!nextRecord) {
      nextRecord = await window.cwk.createRecord(
        targetSubjId,
        `${targetSubjInfo?.name || '新科目'} · 演算纸`
      )
      records = await window.cwk.listRecords()
      createdFresh = true
    }

    tabState = ensureRecordInSubjectTabs(tabState, nextRecord.id, targetSubjId)
    persistSubjectTabs(tabState)
    set({
      records,
      activeSubjectId: targetSubjId,
      activeRecord: nextRecord,
      openTabsBySubject: tabState.openTabsBySubject,
      lastActiveBySubject: tabState.lastActiveBySubject,
      openRecordIds: tabState.openTabsBySubject[targetSubjId] || [nextRecord.id],
      undoStack: [],
      redoStack: [],
      pendingDraftImage: null,
      pendingAttachments: []
    })
    for (const p of nextRecord.problemImages) void get().ensureAssetLoaded(p.assetName)
    for (const ci of nextRecord.canvasImages) void get().ensureAssetLoaded(ci.assetName)
    get().syncOverlaySubject()
    await get().refreshGallery(targetSubjId)
    const label = targetSubjInfo?.short || targetSubjInfo?.name || targetSubjId
    get().showToast(
      createdFresh ? `已切换到「${label}」并新建专属空白演算页` : `已切换到「${label}」专属草稿空间`
    )
  },

  openRecord: async (id) => {
    await get().flushPendingSave()
    const rec = await window.cwk.getRecord(id)
    if (!rec) return
    const subjects = get().settings.subjects?.length ? get().settings.subjects : DEFAULT_SUBJECTS
    const recSubj = resolveSubjectId(rec.subject, subjects)
    const prevState: SubjectTabsState = {
      activeSubjectId: get().activeSubjectId,
      openTabsBySubject: get().openTabsBySubject,
      lastActiveBySubject: get().lastActiveBySubject
    }
    const nextState = ensureRecordInSubjectTabs(prevState, rec.id, recSubj)
    persistSubjectTabs(nextState)
    set({
      activeRecord: rec,
      activeSubjectId: recSubj,
      openTabsBySubject: nextState.openTabsBySubject,
      lastActiveBySubject: nextState.lastActiveBySubject,
      openRecordIds: nextState.openTabsBySubject[recSubj] || [rec.id],
      undoStack: [],
      redoStack: [],
      pendingDraftImage: null,
      pendingAttachments: []
    })
    for (const p of rec.problemImages) void get().ensureAssetLoaded(p.assetName)
    for (const ci of rec.canvasImages) void get().ensureAssetLoaded(ci.assetName)
    get().syncOverlaySubject()
    await get().refreshGallery(recSubj)
  },

  moveRecordToSubject: async (id, targetSubjectId) => {
    await get().flushPendingSave()
    const subjects = get().settings.subjects?.length ? get().settings.subjects : DEFAULT_SUBJECTS
    const targetSubjId = resolveSubjectId(targetSubjectId, subjects)
    const targetSubjInfo = subjects.find((s) => s.id === targetSubjId) || subjects[0]

    const curActive = get().activeRecord
    const isMovingActive = curActive?.id === id
    const existingSummary = get().records.find((r) => r.id === id)
    const prevSubjId = resolveSubjectId(
      isMovingActive ? curActive?.subject : existingSummary?.subject,
      subjects
    )

    if (prevSubjId === targetSubjId) {
      get().showToast(`该笔记已在「${targetSubjInfo.name}」中`)
      return
    }

    const updated = await window.cwk.patchRecord(id, { subject: targetSubjId })
    if (!updated) {
      get().showToast('转移失败：未找到该笔记记录')
      return
    }

    const records = await window.cwk.listRecords()
    const prevTabState: SubjectTabsState = {
      activeSubjectId: get().activeSubjectId,
      openTabsBySubject: get().openTabsBySubject,
      lastActiveBySubject: get().lastActiveBySubject
    }
    const nextTabState = moveRecordInSubjectTabs(
      prevTabState,
      id,
      targetSubjId,
      isMovingActive
    )
    persistSubjectTabs(nextTabState)

    set({
      records,
      activeRecord: isMovingActive ? updated : curActive,
      activeSubjectId: nextTabState.activeSubjectId,
      openTabsBySubject: nextTabState.openTabsBySubject,
      lastActiveBySubject: nextTabState.lastActiveBySubject,
      openRecordIds: nextTabState.openTabsBySubject[nextTabState.activeSubjectId] || []
    })

    if (isMovingActive) {
      get().syncOverlaySubject()
      await get().refreshGallery(targetSubjId)
    }

    const title = updated.title || existingSummary?.title || '未命名笔记'
    get().showToast(`已将「${title}」转移至「${targetSubjInfo.name}」`)
  },

  closeRecordTab: async (id) => {
    const activeSubj = get().activeSubjectId
    const prevTabs = get().openRecordIds
    if (prevTabs.length <= 1) {
      get().showToast('当前科目至少保留 1 个打开的笔记标签')
      return
    }
    const idx = prevTabs.indexOf(id)
    const nextTabs = prevTabs.filter((x) => x !== id)
    const nextState = removeRecordFromSubjectTabs(
      {
        activeSubjectId: activeSubj,
        openTabsBySubject: get().openTabsBySubject,
        lastActiveBySubject: get().lastActiveBySubject
      },
      id,
      activeSubj
    )
    persistSubjectTabs(nextState)
    if (get().activeRecord?.id === id) {
      const targetId = nextTabs[Math.min(Math.max(0, idx), nextTabs.length - 1)]
      set({
        openTabsBySubject: nextState.openTabsBySubject,
        lastActiveBySubject: nextState.lastActiveBySubject,
        openRecordIds: nextTabs
      })
      if (targetId) {
        await get().openRecord(targetId)
      }
    } else {
      set({
        openTabsBySubject: nextState.openTabsBySubject,
        lastActiveBySubject: nextState.lastActiveBySubject,
        openRecordIds: nextTabs
      })
    }
  },

  createNewRecord: async (subject, title) => {
    await get().flushPendingSave()
    const subjects = get().settings.subjects?.length ? get().settings.subjects : DEFAULT_SUBJECTS
    const subj = resolveSubjectId(subject || get().activeSubjectId || get().activeRecord?.subject, subjects)
    const rec = await window.cwk.createRecord(subj, title)
    const records = await window.cwk.listRecords()
    const baseState = reconcileSubjectTabs(
      {
        activeSubjectId: subj,
        openTabsBySubject: get().openTabsBySubject,
        lastActiveBySubject: get().lastActiveBySubject
      },
      records,
      subjects
    )
    const nextState = ensureRecordInSubjectTabs(baseState, rec.id, subj)
    persistSubjectTabs(nextState)
    set({
      activeRecord: rec,
      activeSubjectId: subj,
      records,
      openTabsBySubject: nextState.openTabsBySubject,
      lastActiveBySubject: nextState.lastActiveBySubject,
      openRecordIds: nextState.openTabsBySubject[subj] || [rec.id],
      undoStack: [],
      redoStack: [],
      pendingDraftImage: null,
      pendingAttachments: [],
      showAnnotations: true
    })
    get().syncOverlaySubject()
    await get().refreshGallery(subj)
    get().showToast('已新建当前科目空白演算页')
  },

  deleteRecord: async (id) => {
    await window.cwk.deleteRecord(id)
    const records = await window.cwk.listRecords()
    const subjects = get().settings.subjects?.length ? get().settings.subjects : DEFAULT_SUBJECTS
    const activeSubj = get().activeSubjectId
    const current = get().activeRecord
    let nextState = removeRecordFromSubjectTabs(
      reconcileSubjectTabs(
        {
          activeSubjectId: activeSubj,
          openTabsBySubject: get().openTabsBySubject,
          lastActiveBySubject: get().lastActiveBySubject
        },
        records,
        subjects
      ),
      id
    )
    if (current?.id === id) {
      const targetId = pickSubjectTargetRecordId(nextState, activeSubj, records, subjects)
      const next = targetId ? await window.cwk.getRecord(targetId) : null
      if (next) {
        nextState = ensureRecordInSubjectTabs(nextState, next.id, activeSubj)
        persistSubjectTabs(nextState)
        set({
          records,
          activeSubjectId: activeSubj,
          openTabsBySubject: nextState.openTabsBySubject,
          lastActiveBySubject: nextState.lastActiveBySubject,
          openRecordIds: nextState.openTabsBySubject[activeSubj] || [next.id],
          activeRecord: next,
          undoStack: [],
          redoStack: []
        })
      } else {
        const subjInfo = subjects.find((s) => s.id === activeSubj) || subjects[0]
        const fresh = await window.cwk.createRecord(activeSubj, `${subjInfo?.name || '新科目'} · 演算纸`)
        const updatedList = await window.cwk.listRecords()
        nextState = ensureRecordInSubjectTabs(nextState, fresh.id, activeSubj)
        persistSubjectTabs(nextState)
        set({
          records: updatedList,
          activeSubjectId: activeSubj,
          openTabsBySubject: nextState.openTabsBySubject,
          lastActiveBySubject: nextState.lastActiveBySubject,
          openRecordIds: nextState.openTabsBySubject[activeSubj] || [fresh.id],
          activeRecord: fresh,
          undoStack: [],
          redoStack: []
        })
      }
    } else {
      persistSubjectTabs(nextState)
      set({
        records,
        openTabsBySubject: nextState.openTabsBySubject,
        lastActiveBySubject: nextState.lastActiveBySubject,
        openRecordIds: nextState.openTabsBySubject[activeSubj] || []
      })
    }
  },

  addRecordTag: (rawTag) => {
    const clean = rawTag.trim().replace(/^#+/, '').slice(0, 20)
    const cur = get().activeRecord
    if (!clean || !cur) return
    if (cur.tags.includes(clean)) return
    const nextTags = [...cur.tags, clean]
    const next = { ...cur, tags: nextTags, updatedAt: Date.now() }
    set((s) => ({
      activeRecord: next,
      records: s.records.map((r) => (r.id === next.id ? { ...r, tags: nextTags } : r))
    }))
    void window.cwk.saveCanvasState(next.id, buildCanvasPatch(next, true))
  },

  removeRecordTag: (tag) => {
    const cur = get().activeRecord
    if (!cur) return
    const nextTags = cur.tags.filter((t) => t !== tag)
    const next = { ...cur, tags: nextTags, updatedAt: Date.now() }
    set((s) => ({
      activeRecord: next,
      records: s.records.map((r) => (r.id === next.id ? { ...r, tags: nextTags } : r))
    }))
    void window.cwk.saveCanvasState(next.id, buildCanvasPatch(next, true))
  },

  mutateActiveRecord: (updater, immediate = false) => {
    const cur = get().activeRecord
    if (!cur) return
    const next = { ...updater(cur), updatedAt: Date.now() }
    const metaChanged =
      next.title !== cur.title || next.subject !== cur.subject || next.mastery !== cur.mastery
    if (dirtyRecordId !== next.id) {
      pendingAppendStrokes = []
      pendingMetaChanged = false
    }
    dirtyRecordId = next.id
    fullCanvasDirty = true
    pendingAppendStrokes = []
    if (metaChanged) pendingMetaChanged = true
    set({ activeRecord: next })

    if (saveTimer) clearTimeout(saveTimer)
    const doSave = async () => {
      saveTimer = null
      const latest = get().activeRecord
      if (!latest || latest.id !== next.id) return
      const shouldRefreshMeta = pendingMetaChanged
      dirtyRecordId = null
      fullCanvasDirty = false
      pendingAppendStrokes = []
      pendingMetaChanged = false
      await window.cwk.saveCanvasState(
        latest.id,
        buildCanvasPatch(latest),
        immediate ? { immediateFlush: true } : undefined
      )
      if (shouldRefreshMeta) {
        const records = await window.cwk.listRecords()
        set({ records })
      }
    }
    if (immediate) {
      void doSave()
    } else {
      saveTimer = setTimeout(() => void doSave(), 900)
    }
  },

  appendStrokeToActiveRecord: (stroke) => {
    const cur = get().activeRecord
    if (!cur) return
    const prevSnap = {
      strokes: cur.strokes,
      stamps: cur.stamps,
      canvasImages: cur.canvasImages,
      pinnedCards: cur.pinnedCards
    }
    const next: StudyRecord = {
      ...cur,
      strokes: [...cur.strokes, stroke],
      updatedAt: Date.now()
    }

    if (dirtyRecordId !== next.id) {
      dirtyRecordId = next.id
      fullCanvasDirty = false
      pendingAppendStrokes = [stroke]
      pendingMetaChanged = false
    } else if (!fullCanvasDirty) {
      pendingAppendStrokes.push(stroke)
    }

    set((s) => ({
      activeRecord: next,
      undoStack: [...s.undoStack.slice(-39), prevSnap],
      redoStack: []
    }))

    if (saveTimer) clearTimeout(saveTimer)
    saveTimer = setTimeout(() => {
      saveTimer = null
      const latest = get().activeRecord
      if (!latest || dirtyRecordId !== latest.id) return
      const isFull = fullCanvasDirty
      const batch = pendingAppendStrokes
      const shouldRefreshMeta = pendingMetaChanged
      dirtyRecordId = null
      fullCanvasDirty = false
      pendingAppendStrokes = []
      pendingMetaChanged = false

      const patch = isFull ? buildCanvasPatch(latest) : { appendStrokes: batch }
      void window.cwk.saveCanvasState(latest.id, patch).then(async () => {
        if (shouldRefreshMeta) {
          const records = await window.cwk.listRecords()
          set({ records })
        }
      })
    }, 1200)
  },

  flushPendingSave: async () => {
    if (saveTimer) {
      clearTimeout(saveTimer)
      saveTimer = null
    }
    const latest = get().activeRecord
    if (latest && dirtyRecordId === latest.id) {
      const isFull = fullCanvasDirty
      const batch = pendingAppendStrokes
      const shouldRefreshMeta = pendingMetaChanged
      dirtyRecordId = null
      fullCanvasDirty = false
      pendingAppendStrokes = []
      pendingMetaChanged = false

      const patch = isFull ? buildCanvasPatch(latest) : { appendStrokes: batch }
      await window.cwk.saveCanvasState(latest.id, patch, { immediateFlush: true })
      if (shouldRefreshMeta) {
        const records = await window.cwk.listRecords()
        set({ records })
      }
    }
  },

  setTool: (tool) => {
    const isRed = tool === 'red_pen'
    set({
      tool,
      activeLayer: isRed ? 'annotation' : 'draft',
      pendingStamp: tool === 'stamp' ? get().pendingStamp : null
    })
  },

  setPenColor: (color) => set({ penColor: color }),
  setPenWidth: (width) => set({ penWidth: width }),

  toggleShowAnnotations: () => {
    const next = !get().showAnnotations
    set({ showAnnotations: next })
    get().showToast(next ? '已显示红笔批注层' : '已隐藏红笔批注层（适合独立重做）')
  },

  startStampPlacement: (kind, label) => {
    set({
      tool: 'stamp',
      activeLayer: 'draft',
      pendingStamp: { kind, label, rotation: 0, scale: 1 },
      activeModal: 'none'
    })
    get().showToast(`点击画布放置「${label || kind}」· R 旋转 · [ / ] 缩放 · Esc 取消`)
  },

  startCustomStampPlacement: (def) => {
    set({
      tool: 'stamp',
      activeLayer: 'draft',
      pendingStamp: {
        kind: 'custom_svg',
        label: def.name,
        rotation: 0,
        scale: 1,
        customStampId: def.id,
        customSvg: def.svg
      },
      activeModal: 'none'
    })
    get().showToast(`点击画布放置「${def.name}」· R 旋转 · [ / ] 缩放 · Esc 取消`)
  },

  rotatePendingStamp: () => {
    const p = get().pendingStamp
    if (!p) return
    set({ pendingStamp: { ...p, rotation: (p.rotation + 90) % 360 } })
  },

  scalePendingStamp: (delta) => {
    const p = get().pendingStamp
    if (!p) return
    const next = Math.max(0.45, Math.min(2.6, Number((p.scale + delta).toFixed(2))))
    set({ pendingStamp: { ...p, scale: next } })
  },

  updateCanvasStamp: (id, patch) => {
    get().mutateActiveRecord((r) => ({
      ...r,
      stamps: r.stamps.map((st) => (st.id === id ? { ...st, ...patch } : st))
    }))
  },

  deleteCanvasStamp: (id) => {
    get().pushUndoSnapshot()
    get().mutateActiveRecord((r) => ({
      ...r,
      stamps: r.stamps.filter((st) => st.id !== id)
    }))
    get().showToast('已删除图元')
  },

  setRecordMastery: (mastery) => {
    get().mutateActiveRecord((r) => ({ ...r, mastery }), true)
    const labelMap: Record<MasteryLevel, string> = {
      unseen: '已标为新题',
      hard: '已标为待二刷',
      careless: '已标为易马虎',
      good: '已标为已掌握',
      mastered: '已标为已掌握'
    }
    get().showToast(labelMap[mastery])
  },

  pushUndoSnapshot: () => {
    const rec = get().activeRecord
    if (!rec) return
    const snap = {
      strokes: rec.strokes,
      stamps: rec.stamps,
      canvasImages: rec.canvasImages,
      pinnedCards: rec.pinnedCards
    }
    set((s) => ({
      undoStack: [...s.undoStack.slice(-39), snap],
      redoStack: []
    }))
  },

  undo: () => {
    const { undoStack, activeRecord } = get()
    if (!activeRecord || undoStack.length === 0) return
    const prev = undoStack[undoStack.length - 1]
    const currentSnap = {
      strokes: activeRecord.strokes,
      stamps: activeRecord.stamps,
      canvasImages: activeRecord.canvasImages,
      pinnedCards: activeRecord.pinnedCards
    }
    set((s) => ({
      undoStack: s.undoStack.slice(0, -1),
      redoStack: [...s.redoStack, currentSnap]
    }))
    get().mutateActiveRecord((r) => ({
      ...r,
      strokes: prev.strokes,
      stamps: prev.stamps,
      canvasImages: prev.canvasImages,
      pinnedCards: prev.pinnedCards
    }))
  },

  redo: () => {
    const { redoStack, activeRecord } = get()
    if (!activeRecord || redoStack.length === 0) return
    const next = redoStack[redoStack.length - 1]
    const currentSnap = {
      strokes: activeRecord.strokes,
      stamps: activeRecord.stamps,
      canvasImages: activeRecord.canvasImages,
      pinnedCards: activeRecord.pinnedCards
    }
    set((s) => ({
      redoStack: s.redoStack.slice(0, -1),
      undoStack: [...s.undoStack, currentSnap]
    }))
    get().mutateActiveRecord((r) => ({
      ...r,
      strokes: next.strokes,
      stamps: next.stamps,
      canvasImages: next.canvasImages,
      pinnedCards: next.pinnedCards
    }))
  },

  createNewDraftVersion: () => {
    const rec = get().activeRecord
    if (!rec) return
    const nextVer = rec.draftVersionCount + 1
    set({ showAnnotations: false })
    get().mutateActiveRecord(
      (r) => ({
        ...r,
        draftVersionCount: nextVer,
        activeDraftVersion: nextVer
      }),
      true
    )
    get().showToast(`已开启第 ${nextVer} 版干净草稿（红笔批注已自动隐藏）`)
  },

  switchDraftVersion: (v) => {
    get().mutateActiveRecord((r) => ({ ...r, activeDraftVersion: v }), true)
  },

  renameDraftVersion: (v, rawName) => {
    const clean = rawName.trim().slice(0, 24)
    get().mutateActiveRecord((r) => {
      const nextNames: Record<number, string> = { ...(r.draftNames || {}) }
      if (clean) {
        nextNames[v] = clean
      } else {
        delete nextNames[v]
      }
      return { ...r, draftNames: nextNames }
    }, true)
  },

  deleteDraftVersion: (v) => {
    const rec = get().activeRecord
    if (!rec) return
    if (rec.draftVersionCount <= 1) {
      get().showToast('至少保留 1 个草稿标签页')
      return
    }
    get().pushUndoSnapshot()
    get().mutateActiveRecord((r) => removeDraftVersionFromRecord(r, v), true)
    get().showToast(`已删除草稿 V${v}`)
  },

  syncOverlaySubject: () => {
    const rec = get().activeRecord
    const subjects = get().settings.subjects?.length ? get().settings.subjects : DEFAULT_SUBJECTS
    const subjId = resolveSubjectId(get().activeSubjectId || rec?.subject, subjects)
    const subj = subjects.find((s) => s.id === subjId) || subjects[0]
    if (subj) {
      void window.cwk.setOverlaySubject(subj.id, subj.name)
    }
  },

  refreshGallery: async (subjectId) => {
    const subjects = get().settings.subjects?.length ? get().settings.subjects : DEFAULT_SUBJECTS
    const targetSubj = resolveSubjectId(subjectId || get().activeSubjectId || get().activeRecord?.subject, subjects)
    if (!targetSubj) {
      set({ galleryItems: [] })
      return
    }
    const items = await window.cwk.listGallery(targetSubj)
    set({ galleryItems: items })
  },

  deleteGalleryItem: async (id) => {
    await window.cwk.deleteGallery(id)
    await get().refreshGallery()
    get().showToast('已从当前科目图库删除')
  },

  addPendingAttachments: (items) => {
    if (items.length === 0) return
    set((s) => ({
      pendingAttachments: [...s.pendingAttachments, ...items]
    }))
    get().showToast(`已添加 ${items.length} 张图库图片到提问附件`)
  },

  removePendingAttachment: (index) => {
    set((s) => ({
      pendingAttachments: s.pendingAttachments.filter((_, i) => i !== index)
    }))
  },

  addProblemImage: async (dataUrl, caption) => {
    const assetName = await window.cwk.saveAsset(dataUrl, 'prob')
    set((s) => ({ assetCache: putAssetCacheLru(s.assetCache, assetName, dataUrl) }))
    get().mutateActiveRecord(
      (r) => ({
        ...r,
        problemImages: [
          ...r.problemImages,
          {
            id: `pimg_${Date.now().toString(36)}`,
            assetName,
            caption: caption || `题图 ${r.problemImages.length + 1}`,
            createdAt: Date.now()
          }
        ]
      }),
      true
    )
    get().showToast('截图已加入顶部题干区')
  },

  removeProblemImage: (id) => {
    get().mutateActiveRecord(
      (r) => ({
        ...r,
        problemImages: r.problemImages.filter((p) => p.id !== id)
      }),
      true
    )
  },

  addCanvasImage: async (dataUrl, caption, dropWorldPos) => {
    const assetName = await window.cwk.saveAsset(dataUrl, 'plot')
    set((s) => ({ assetCache: putAssetCacheLru(s.assetCache, assetName, dataUrl) }))

    // Measure natural dimensions so pasted/problem images keep exact aspect ratio at a readable size
    const { width, height } = await new Promise<{ width: number; height: number }>((resolve) => {
      const img = new Image()
      img.onload = () => {
        const nw = img.naturalWidth || 480
        const nh = img.naturalHeight || 320
        const maxW = 540
        const maxH = 420
        const minW = 240
        const ratio = Math.min(maxW / nw, maxH / nh, 1)
        let w = Math.round(nw * ratio)
        let h = Math.round(nh * ratio)
        if (w < minW && nw < minW) {
          const up = Math.min(minW / nw, maxH / nh)
          w = Math.round(nw * up)
          h = Math.round(nh * up)
        }
        resolve({ width: Math.max(120, w), height: Math.max(80, h) })
      }
      img.onerror = () => resolve({ width: 440, height: 280 })
      img.src = dataUrl
    })

    const vp = latestCanvasViewport
    const sc = Math.max(0.25, vp.scale || 1)
    const centerWorldX = dropWorldPos ? dropWorldPos.x : (vp.width / 2 - vp.x) / sc
    const centerWorldY = dropWorldPos ? dropWorldPos.y : (vp.height / 2 - vp.y) / sc

    get().mutateActiveRecord(
      (r) => {
        const activeVer = r.activeDraftVersion
        let targetX = Math.round(centerWorldX - width / 2)
        let targetY = Math.round(centerWorldY - height / 2)
        // 若居中放置且当前草稿版本该中心点附近已有贴图，则轻微错开，避免多张图完全重合
        if (!dropWorldPos) {
          let shiftCount = 0
          while (
            shiftCount < 6 &&
            r.canvasImages.some(
              (ci) =>
                isItemInDraftVersion(ci, activeVer) &&
                Math.abs(ci.x - targetX) < 14 &&
                Math.abs(ci.y - targetY) < 14
            )
          ) {
            targetX += 24
            targetY += 24
            shiftCount += 1
          }
        }
        return {
          ...r,
          canvasImages: [
            ...r.canvasImages,
            {
              id: `cimg_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 5)}`,
              draftVersion: activeVer,
              x: targetX,
              y: targetY,
              width,
              height,
              assetName,
              caption,
              locked: false
            }
          ]
        }
      },
      true
    )
    get().showToast(
      dropWorldPos
        ? '图片已拖拽放置到指定位置（可在顶部手柄锁定或调整）'
        : '图片已放置到当前画面中心（按住按钮可拖拽到任意位置）'
    )
  },

  updateCanvasImage: (id, patch) => {
    const immediate = patch.locked !== undefined || patch.caption !== undefined
    get().mutateActiveRecord(
      (r) => ({
        ...r,
        canvasImages: r.canvasImages.map((ci) => (ci.id === id ? { ...ci, ...patch } : ci))
      }),
      immediate
    )
  },

  removeCanvasImage: (id) => {
    get().mutateActiveRecord(
      (r) => ({
        ...r,
        canvasImages: r.canvasImages.filter((ci) => ci.id !== id)
      }),
      true
    )
  },

  pinCardToCanvas: (title, markdown, options) => {
    const rec = get().activeRecord
    if (!rec) return
    const hasTable = /\|.+\|\s*\n\s*\|[-:\s|]+\|/.test(markdown)
    const isDoc = options?.kind === 'markdown_doc'
    const defaultWidth = options?.width ?? (isDoc ? 540 : hasTable ? 480 : 380)
    const defaultHeight = options?.height ?? (isDoc ? 480 : undefined)
    const vp = latestCanvasViewport
    const sc = Math.max(0.25, vp.scale || 1)
    const activeVer = rec.activeDraftVersion
    const currentVerCardsCount = rec.pinnedCards.filter((c) => isItemInDraftVersion(c, activeVer)).length
    const offset = (currentVerCardsCount % 5) * 28
    // 落在当前画布可视区域内（世界坐标），避免滚远后卡片飞出视野
    const worldLeft = Math.round((80 - vp.x) / sc) + offset
    const worldTop = Math.round((88 - vp.y) / sc) + offset
    const card: PinnedCard = {
      id: `pin_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 6)}`,
      draftVersion: activeVer,
      x: worldLeft,
      y: worldTop,
      width: defaultWidth,
      height: defaultHeight,
      title,
      markdown,
      kind: options?.kind || 'note',
      sourceFilePath: options?.sourceFilePath,
      fontScale: options?.fontScale ?? 100,
      collapsed: false,
      locked: false,
      createdAt: Date.now()
    }
    get().pushUndoSnapshot()
    get().mutateActiveRecord((r) => ({ ...r, pinnedCards: [...r.pinnedCards, card] }), true)
    get().showToast(
      isDoc ? `已将「${title}」放入当前草稿小窗口（可拖动、缩放、滚动阅读）` : '已将导师要点钉在当前草稿视口（可拖动、缩放或点 × 删除）'
    )
  },

  pinMarkdownFileToDraft: async () => {
    const file = await window.cwk.pickMarkdownFile()
    if (!file) return
    get().pinCardToCanvas(file.name.replace(/\.(md|markdown|mdx)$/i, ''), file.content, {
      kind: 'markdown_doc',
      sourceFilePath: file.path,
      width: 540,
      height: 480
    })
  },

  updatePinnedCardPos: (id, x, y) => {
    get().mutateActiveRecord((r) => ({
      ...r,
      pinnedCards: r.pinnedCards.map((c) => (c.id === id ? { ...c, x, y } : c))
    }))
  },

  updatePinnedCard: (id, patch) => {
    get().mutateActiveRecord((r) => ({
      ...r,
      pinnedCards: r.pinnedCards.map((c) => (c.id === id ? { ...c, ...patch } : c))
    }))
  },

  removePinnedCard: (id) => {
    get().pushUndoSnapshot()
    get().mutateActiveRecord(
      (r) => ({ ...r, pinnedCards: r.pinnedCards.filter((c) => c.id !== id) }),
      true
    )
  },

  setCanvasViewport: (vp) => {
    latestCanvasViewport = vp
  },

  ensureAssetLoaded: async (assetName) => {
    const cached = get().assetCache[assetName]
    if (cached) return cached
    const dataUrl = await window.cwk.readAsset(assetName)
    if (dataUrl) {
      set((s) => ({ assetCache: putAssetCacheLru(s.assetCache, assetName, dataUrl) }))
    }
    return dataUrl
  },

  registerCanvasSnapshotFn: (fn) => set({ captureCanvasSnapshot: fn }),

  refreshAcpStatus: async () => {
    const acpStatus = await window.cwk.getAcpStatus()
    set({ acpStatus })
  },

  connectAcp: async (profileId) => {
    const acpStatus = await window.cwk.connectAcp(profileId)
    set({ acpStatus })
    if (acpStatus.connected) {
      get().showToast(`ACP 已连接：${acpStatus.agentName || acpStatus.profileName}`)
    } else {
      get().showToast(`ACP 连接失败：${acpStatus.error || '请检查命令配置'}`)
    }
  },

  disconnectAcp: async () => {
    await window.cwk.disconnectAcp()
    set({ acpStatus: { connected: false, supportsImage: false } })
    get().showToast('ACP 连接已断开')
  },

  setPendingDraftImage: (img) => set({ pendingDraftImage: img }),

  prepareMentorPrompt: (mode, defaultText, attachments) => {
    set((s) => {
      let nextAtts = s.pendingAttachments
      if (attachments && attachments.length > 0) {
        const existingUrls = new Set(nextAtts.map((a) => a.dataUrl))
        const toAdd = attachments.filter((a) => a.dataUrl && !existingUrls.has(a.dataUrl))
        if (toAdd.length > 0) nextAtts = [...nextAtts, ...toAdd]
      }
      return {
        mentorOpen: true,
        pendingAttachments: nextAtts,
        composerDraft: {
          text: defaultText,
          mode,
          nonce: Date.now() + Math.floor(Math.random() * 1000)
        }
      }
    })
  },

  clearComposerDraft: () => set({ composerDraft: null }),

  sendMentor: async (mode, userText, extraImages) => {
    const rec = get().activeRecord
    if (!rec) return
    if (get().streamingRequestId) {
      get().showToast('导师正在回复中，可先点击停止')
      return
    }

    // 确保当前画布改动已正交落盘（绝不覆盖已有消息）
    await get().flushPendingSave()

    const imagesToSend: Array<{ dataUrl: string; label: string }> = []
    const seenDataUrls = new Set<string>()
    const pushUniqueImg = (item: { dataUrl: string; label: string }) => {
      if (!item.dataUrl || seenDataUrls.has(item.dataUrl)) return
      seenDataUrls.add(item.dataUrl)
      imagesToSend.push(item)
    }

    // 1. 自动附带当前题干多图
    for (const pimg of rec.problemImages) {
      const dataUrl = await get().ensureAssetLoaded(pimg.assetName)
      if (dataUrl) {
        pushUniqueImg({ dataUrl, label: pimg.caption || '题干图' })
      }
    }

    // 2. 若有局部框选图、图库多图附件或额外图，一并带上；否则在 check_careless / hint 时自动拍当前草稿画布
    const pendingImg = get().pendingDraftImage
    const pendingAtts = get().pendingAttachments
    if (pendingAtts.length > 0) {
      for (const att of pendingAtts) pushUniqueImg(att)
      set({ pendingAttachments: [] })
    }
    if (extraImages && extraImages.length > 0) {
      for (const img of extraImages) pushUniqueImg(img)
    } else if (pendingImg) {
      pushUniqueImg(pendingImg)
      set({ pendingDraftImage: null })
    } else if (pendingAtts.length === 0 && (mode === 'check_careless' || mode === 'hint')) {
      const snapFn = get().captureCanvasSnapshot
      if (snapFn) {
        const snap = await snapFn()
        if (snap) {
          pushUniqueImg({ dataUrl: snap, label: '学生手写草稿' })
        }
      }
    }

    const requestId = `req_${Date.now().toString(36)}`
    set({
      mentorOpen: true,
      streamingRequestId: requestId,
      streamingText: '',
      streamingThinking: '',
      streamingTools: []
    })

    await window.cwk.sendMentorMessage({
      requestId,
      recordId: rec.id,
      mode,
      userText,
      imagesBase64: imagesToSend.length ? imagesToSend : undefined
    })

    // 拉取包含新 user 消息的记录刷新展示
    const refreshed = await window.cwk.getRecord(rec.id)
    if (refreshed && get().activeRecord?.id === rec.id) {
      set({ activeRecord: refreshed })
    }
  },

  stopMentor: async () => {
    const reqId = get().streamingRequestId
    const recId = get().activeRecord?.id
    if (!reqId) return
    await window.cwk.stopMentorMessage(reqId, recId)
    set({ streamingRequestId: null })
  },

  compactCurrentConversation: async () => {
    const rec = get().activeRecord
    if (!rec) return
    if (get().streamingRequestId) {
      get().showToast('请等待当前回复结束后再压缩对话')
      return
    }
    try {
      const res = await window.cwk.compactConversation(rec.id)
      if (res.record) {
        set({ activeRecord: res.record })
        await get().refreshRecords()
      }
      get().showToast(
        `已${res.usedAi ? '由 AI ' : '本地'}压缩 ${res.removedCount} 条历史对话，大幅节省上下文`
      )
    } catch (err) {
      get().showToast(err instanceof Error ? err.message : '压缩对话失败')
    }
  },

  cleanupInvalidMessages: async () => {
    const rec = get().activeRecord
    if (!rec) return
    const res = await window.cwk.cleanupInvalidMessages(rec.id)
    if (res.removedCount === 0) {
      get().showToast('当前对话很干净，没有检测到空回复或无效水句')
      return
    }
    if (res.record) {
      set({ activeRecord: res.record })
      await get().refreshRecords()
    }
    get().showToast(`已自动清理 ${res.removedCount} 条无效对话内容`)
  },

  deleteMessages: async (messageIds) => {
    const rec = get().activeRecord
    if (!rec || messageIds.length === 0) return
    const updated = await window.cwk.deleteMentorMessages(rec.id, messageIds)
    if (updated) {
      set({ activeRecord: updated })
      await get().refreshRecords()
      get().showToast(`已删除 ${messageIds.length} 条对话`)
    }
  },

  clearCurrentConversation: async () => {
    const rec = get().activeRecord
    if (!rec) return
    const updated = await window.cwk.clearMentorMessages(rec.id)
    if (updated) {
      set({ activeRecord: updated })
      await get().refreshRecords()
      get().showToast('已清空当前对话（画布草稿与题干不受影响）')
    }
  },

  regenerateMessage: async (targetMessageId) => {
    const rec = get().activeRecord
    if (!rec) return
    if (get().streamingRequestId) {
      get().showToast('导师正在回复中，请先停止后再重新生成')
      return
    }
    const requestId = `req_${Date.now().toString(36)}`
    set({
      mentorOpen: true,
      streamingRequestId: requestId,
      streamingText: '',
      streamingThinking: '',
      streamingTools: []
    })
    await window.cwk.regenerateMentorMessage({
      requestId,
      recordId: rec.id,
      targetMessageId
    })
    const refreshed = await window.cwk.getRecord(rec.id)
    if (refreshed && get().activeRecord?.id === rec.id) {
      set({ activeRecord: refreshed })
    }
  },

  handleStreamEvent: (ev) => {
    const curReq = get().streamingRequestId
    if (ev.type === 'record_mutated' && ev.mutatedRecordId) {
      void get().refreshRecords()
      if (get().activeRecord?.id === ev.mutatedRecordId) {
        void get()
          .flushPendingSave()
          .then(() => window.cwk.getRecord(ev.mutatedRecordId!))
          .then((fresh) => {
            if (fresh && get().activeRecord?.id === fresh.id) {
              set({ activeRecord: fresh })
            }
          })
      }
      return
    }

    if (curReq && ev.requestId !== curReq) return

    if (ev.type === 'delta' && ev.text) {
      set((s) => ({ streamingText: s.streamingText + ev.text }))
    } else if (ev.type === 'thinking' && ev.text) {
      set((s) => ({ streamingThinking: s.streamingThinking + ev.text }))
    } else if (ev.type === 'tool_start' && ev.toolEvent) {
      set((s) => ({ streamingTools: [...s.streamingTools, ev.toolEvent!] }))
    } else if (ev.type === 'tool_end' && ev.toolEvent) {
      set((s) => ({
        streamingTools: s.streamingTools.map((t) => (t.id === ev.toolEvent!.id ? ev.toolEvent! : t))
      }))
    } else if (ev.type === 'done') {
      set({
        streamingRequestId: null,
        streamingText: '',
        streamingThinking: '',
        streamingTools: []
      })
      void get().refreshRecords()
      if (get().activeRecord?.id === ev.recordId) {
        void get()
          .flushPendingSave()
          .then(() => window.cwk.getRecord(ev.recordId))
          .then((fresh) => {
            if (fresh && get().activeRecord?.id === fresh.id) {
              set({ activeRecord: fresh })
            }
          })
      }
    } else if (ev.type === 'error') {
      set({
        streamingRequestId: null,
        streamingText: '',
        streamingThinking: '',
        streamingTools: []
      })
      get().showToast(`导师响应异常：${ev.error || '未知错误'}`)
    }
  }
}))
