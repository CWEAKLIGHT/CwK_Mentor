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

  // 画板交互状态
  tool: CanvasTool
  penColor: string
  penWidth: number
  activeLayer: CanvasLayer
  showAnnotations: boolean
  pendingStamp: PendingStampState | null
  undoStack: Array<{ strokes: Stroke[]; stamps: CanvasStamp[] }>
  redoStack: Array<{ strokes: Stroke[]; stamps: CanvasStamp[] }>

  // 流式 AI 导师状态
  streamingRequestId: string | null
  streamingText: string
  streamingThinking: string
  streamingTools: ToolEventBadge[]
  pendingDraftImage: { dataUrl: string; label: string } | null
  pendingAttachments: Array<{ dataUrl: string; label: string }>

  // 画布截图导出回调（由 InkCanvas 注册）
  captureCanvasSnapshot: ((region?: { x: number; y: number; w: number; h: number }) => Promise<string | null>) | null

  // Actions
  init(): Promise<void>
  showToast(msg: string): void
  setMentorOpen(open: boolean): void
  toggleAlwaysOnTop(): Promise<void>
  setActiveModal(modal: ActiveModal, settingsTab?: SettingsTab): void
  setStampRibbonMode(mode: StampRibbonMode): void
  setHeatmapOpen(open: boolean): void
  refreshActivityCalendar(): Promise<void>
  refreshCustomStamps(): Promise<void>
  saveCustomStamp(input: { name: string; category: StampCategory; svg: string }): Promise<CustomStampDef | null>
  deleteCustomStamp(id: string): Promise<void>

  updateSettings(next: AppSettings): Promise<void>
  refreshRecords(): Promise<void>
  openRecord(id: string): Promise<void>
  createNewRecord(subject?: SubjectId, title?: string): Promise<void>
  deleteRecord(id: string): Promise<void>
  mutateActiveRecord(updater: (rec: StudyRecord) => StudyRecord, immediate?: boolean): void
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
  deleteDraftVersion(v: number): void
  refreshGallery(): Promise<void>
  deleteGalleryItem(id: string): Promise<void>
  addPendingAttachments(items: Array<{ dataUrl: string; label: string }>): void
  removePendingAttachment(index: number): void
  syncOverlaySubject(): void
  addProblemImage(dataUrl: string, caption?: string): Promise<void>
  removeProblemImage(id: string): void
  addCanvasImage(dataUrl: string, caption?: string): Promise<void>
  updateCanvasImage(id: string, patch: Partial<Pick<CanvasImageItem, 'x' | 'y' | 'width' | 'height' | 'caption'>>): void
  removeCanvasImage(id: string): void
  pinCardToCanvas(title: string, markdown: string): void
  updatePinnedCardPos(id: string, x: number, y: number): void
  removePinnedCard(id: string): void
  ensureAssetLoaded(assetName: string): Promise<string | null>
  registerCanvasSnapshotFn(
    fn: ((region?: { x: number; y: number; w: number; h: number }) => Promise<string | null>) | null
  ): void

  // AI 双引擎动作
  refreshAcpStatus(): Promise<void>
  connectAcp(profileId?: string): Promise<void>
  disconnectAcp(): Promise<void>
  setPendingDraftImage(img: { dataUrl: string; label: string } | null): void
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

function buildCanvasPatch(rec: StudyRecord) {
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
    mastery: rec.mastery,
    review: rec.review
  }
}

export const useAppStore = create<AppState>((set, get) => ({
  ready: false,
  settings: createDefaultSettings(),
  records: [],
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

  captureCanvasSnapshot: null,

  init: async () => {
    const [settings, records, acpStatus, customStamps, activityCalendar] = await Promise.all([
      window.cwk.getSettings(),
      window.cwk.listRecords(),
      window.cwk.getAcpStatus(),
      window.cwk.listCustomStamps(),
      window.cwk.getActivityCalendar()
    ])
    let activeRecord: StudyRecord | null = null
    if (records.length > 0) {
      activeRecord = await window.cwk.getRecord(records[0].id)
    } else {
      activeRecord = await window.cwk.createRecord('circuits', '电路分析 · 演算纸')
    }
    const freshList = await window.cwk.listRecords()
    const penColor = settings.canvas.theme === 'ink' ? '#e2e8f0' : '#1e293b'
    set({
      ready: true,
      settings,
      records: freshList,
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
    await get().refreshGallery()
  },

  showToast: (msg) => {
    if (toastTimer) clearTimeout(toastTimer)
    set({ toast: msg })
    toastTimer = setTimeout(() => set({ toast: null }), 2800)
  },

  setMentorOpen: (open) => set({ mentorOpen: open }),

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
  },

  refreshRecords: async () => {
    const records = await window.cwk.listRecords()
    set({ records })
  },

  openRecord: async (id) => {
    const rec = await window.cwk.getRecord(id)
    if (!rec) return
    set({
      activeRecord: rec,
      undoStack: [],
      redoStack: [],
      pendingDraftImage: null,
      pendingAttachments: []
    })
    for (const p of rec.problemImages) void get().ensureAssetLoaded(p.assetName)
    for (const ci of rec.canvasImages) void get().ensureAssetLoaded(ci.assetName)
    get().syncOverlaySubject()
    await get().refreshGallery()
  },

  createNewRecord: async (subject, title) => {
    const fallbackSubj = get().settings.subjects?.[0]?.id || 'circuits'
    const subj = subject || get().activeRecord?.subject || fallbackSubj
    const rec = await window.cwk.createRecord(subj, title)
    const records = await window.cwk.listRecords()
    set({
      activeRecord: rec,
      records,
      undoStack: [],
      redoStack: [],
      pendingDraftImage: null,
      pendingAttachments: [],
      showAnnotations: true
    })
    get().syncOverlaySubject()
    await get().refreshGallery()
    get().showToast('已新建空白演算页')
  },

  deleteRecord: async (id) => {
    await window.cwk.deleteRecord(id)
    const records = await window.cwk.listRecords()
    const current = get().activeRecord
    if (current?.id === id) {
      if (records.length > 0) {
        const next = await window.cwk.getRecord(records[0].id)
        set({ records, activeRecord: next, undoStack: [], redoStack: [] })
      } else {
        const fresh = await window.cwk.createRecord('circuits', '新演算页')
        const updatedList = await window.cwk.listRecords()
        set({ records: updatedList, activeRecord: fresh, undoStack: [], redoStack: [] })
      }
    } else {
      set({ records })
    }
  },

  mutateActiveRecord: (updater, immediate = false) => {
    const cur = get().activeRecord
    if (!cur) return
    const next = { ...updater(cur), updatedAt: Date.now() }
    const metaChanged =
      next.title !== cur.title || next.subject !== cur.subject || next.mastery !== cur.mastery
    dirtyRecordId = next.id
    set({ activeRecord: next })

    if (saveTimer) clearTimeout(saveTimer)
    const doSave = async () => {
      saveTimer = null
      const latest = get().activeRecord
      if (!latest || latest.id !== next.id) return
      dirtyRecordId = null
      await window.cwk.saveCanvasState(latest.id, buildCanvasPatch(latest))
      if (metaChanged) {
        const records = await window.cwk.listRecords()
        set({ records })
      }
    }
    if (immediate) {
      void doSave()
    } else {
      saveTimer = setTimeout(() => void doSave(), 450)
    }
  },

  flushPendingSave: async () => {
    if (saveTimer) {
      clearTimeout(saveTimer)
      saveTimer = null
    }
    const latest = get().activeRecord
    if (latest && dirtyRecordId === latest.id) {
      dirtyRecordId = null
      await window.cwk.saveCanvasState(latest.id, buildCanvasPatch(latest))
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
      stamps: rec.stamps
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
    const currentSnap = { strokes: activeRecord.strokes, stamps: activeRecord.stamps }
    set((s) => ({
      undoStack: s.undoStack.slice(0, -1),
      redoStack: [...s.redoStack, currentSnap]
    }))
    get().mutateActiveRecord((r) => ({ ...r, strokes: prev.strokes, stamps: prev.stamps }))
  },

  redo: () => {
    const { redoStack, activeRecord } = get()
    if (!activeRecord || redoStack.length === 0) return
    const next = redoStack[redoStack.length - 1]
    const currentSnap = { strokes: activeRecord.strokes, stamps: activeRecord.stamps }
    set((s) => ({
      redoStack: s.redoStack.slice(0, -1),
      undoStack: [...s.undoStack, currentSnap]
    }))
    get().mutateActiveRecord((r) => ({ ...r, strokes: next.strokes, stamps: next.stamps }))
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

  deleteDraftVersion: (v) => {
    const rec = get().activeRecord
    if (!rec) return
    if (rec.draftVersionCount <= 1) {
      get().showToast('至少保留 1 个草稿标签页')
      return
    }
    get().pushUndoSnapshot()
    const nextCount = rec.draftVersionCount - 1
    const nextActive =
      rec.activeDraftVersion === v
        ? Math.max(1, v - 1)
        : rec.activeDraftVersion > v
          ? rec.activeDraftVersion - 1
          : rec.activeDraftVersion

    get().mutateActiveRecord(
      (r) => ({
        ...r,
        draftVersionCount: nextCount,
        activeDraftVersion: Math.min(nextCount, Math.max(1, nextActive)),
        strokes: r.strokes
          .filter((s) => !(s.layer === 'draft' && s.draftVersion === v))
          .map((s) =>
            s.layer === 'draft' && s.draftVersion > v
              ? { ...s, draftVersion: s.draftVersion - 1 }
              : s
          ),
        stamps: r.stamps
          .filter((st) => !(st.layer === 'draft' && st.draftVersion === v))
          .map((st) =>
            st.layer === 'draft' && st.draftVersion > v
              ? { ...st, draftVersion: st.draftVersion - 1 }
              : st
          )
      }),
      true
    )
    get().showToast(`已删除草稿 V${v}`)
  },

  syncOverlaySubject: () => {
    const rec = get().activeRecord
    const subjects = get().settings.subjects?.length ? get().settings.subjects : DEFAULT_SUBJECTS
    const subj = subjects.find((s) => s.id === rec?.subject) || subjects[0]
    if (subj) {
      void window.cwk.setOverlaySubject(subj.id, subj.name)
    }
  },

  refreshGallery: async () => {
    const rec = get().activeRecord
    if (!rec) {
      set({ galleryItems: [] })
      return
    }
    const items = await window.cwk.listGallery(rec.subject)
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

  addCanvasImage: async (dataUrl, caption) => {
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

    get().mutateActiveRecord(
      (r) => ({
        ...r,
        canvasImages: [
          ...r.canvasImages,
          {
            id: `cimg_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 5)}`,
            x: 72 + (r.canvasImages.length % 5) * 28,
            y: 92 + (r.canvasImages.length % 5) * 28,
            width,
            height,
            assetName,
            caption
          }
        ]
      }),
      true
    )
    get().showToast('图片已放置到画布（顶部手柄可拖动 / 缩放 / 删除）')
  },

  updateCanvasImage: (id, patch) => {
    get().mutateActiveRecord(
      (r) => ({
        ...r,
        canvasImages: r.canvasImages.map((ci) => (ci.id === id ? { ...ci, ...patch } : ci))
      }),
      true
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

  pinCardToCanvas: (title, markdown) => {
    const rec = get().activeRecord
    if (!rec) return
    const card: PinnedCard = {
      id: `pin_${Date.now().toString(36)}`,
      x: 40 + (rec.pinnedCards.length % 4) * 26,
      y: 84 + (rec.pinnedCards.length % 4) * 26,
      width: 280,
      title,
      markdown,
      createdAt: Date.now()
    }
    get().mutateActiveRecord((r) => ({ ...r, pinnedCards: [...r.pinnedCards, card] }), true)
    get().showToast('已将公式卡片钉在画布上')
  },

  updatePinnedCardPos: (id, x, y) => {
    get().mutateActiveRecord((r) => ({
      ...r,
      pinnedCards: r.pinnedCards.map((c) => (c.id === id ? { ...c, x, y } : c))
    }))
  },

  removePinnedCard: (id) => {
    get().mutateActiveRecord(
      (r) => ({ ...r, pinnedCards: r.pinnedCards.filter((c) => c.id !== id) }),
      true
    )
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

  sendMentor: async (mode, userText, extraImages) => {
    const rec = get().activeRecord
    if (!rec) return
    if (get().streamingRequestId) {
      get().showToast('导师正在回复中，可先点击停止')
      return
    }

    // 确保当前画布改动已正交落盘（绝不覆盖已有消息）
    await get().flushPendingSave()
    await window.cwk.saveCanvasState(rec.id, buildCanvasPatch(rec))

    const imagesToSend: Array<{ dataUrl: string; label: string }> = []

    // 1. 自动附带当前题干多图
    for (const pimg of rec.problemImages) {
      const dataUrl = await get().ensureAssetLoaded(pimg.assetName)
      if (dataUrl) {
        imagesToSend.push({ dataUrl, label: pimg.caption || '题干图' })
      }
    }

    // 2. 若有局部框选图、图库多图附件或额外图，一并带上；否则在 check_careless / hint 时自动拍当前草稿画布
    const pendingImg = get().pendingDraftImage
    const pendingAtts = get().pendingAttachments
    if (pendingAtts.length > 0) {
      imagesToSend.push(...pendingAtts)
      set({ pendingAttachments: [] })
    }
    if (extraImages && extraImages.length > 0) {
      imagesToSend.push(...extraImages)
    } else if (pendingImg) {
      imagesToSend.push(pendingImg)
      set({ pendingDraftImage: null })
    } else if (pendingAtts.length === 0 && (mode === 'check_careless' || mode === 'hint')) {
      const snapFn = get().captureCanvasSnapshot
      if (snapFn) {
        const snap = await snapFn()
        if (snap) {
          imagesToSend.push({ dataUrl: snap, label: '学生手写草稿' })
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
        void window.cwk.getRecord(ev.mutatedRecordId).then((fresh) => {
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
        void window.cwk.getRecord(ev.recordId).then((fresh) => {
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
