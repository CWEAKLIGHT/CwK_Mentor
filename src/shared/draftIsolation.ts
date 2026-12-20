import {
  DEFAULT_SUBJECTS,
  type StudyRecord,
  type StudyRecordSummary,
  type SubjectId,
  type SubjectInfo
} from './types'

export interface SubjectTabsState {
  activeSubjectId: SubjectId
  openTabsBySubject: Record<SubjectId, string[]>
  lastActiveBySubject: Record<SubjectId, string>
}

export function getItemDraftVersion(item: { draftVersion?: number } | null | undefined): number {
  const v = item?.draftVersion
  if (typeof v === 'number' && Number.isFinite(v) && v >= 1) {
    return Math.floor(v)
  }
  return 1
}

export function isItemInDraftVersion(
  item: { draftVersion?: number } | null | undefined,
  activeDraftVersion: number
): boolean {
  return getItemDraftVersion(item) === activeDraftVersion
}

export function removeDraftVersionFromRecord(rec: StudyRecord, versionToDelete: number): StudyRecord {
  if (rec.draftVersionCount <= 1) return rec
  if (versionToDelete < 1 || versionToDelete > rec.draftVersionCount) return rec

  const nextCount = rec.draftVersionCount - 1
  const nextActive =
    rec.activeDraftVersion === versionToDelete
      ? Math.max(1, versionToDelete - 1)
      : rec.activeDraftVersion > versionToDelete
        ? rec.activeDraftVersion - 1
        : rec.activeDraftVersion

  const nextNames: Record<number, string> = {}
  const oldNames = rec.draftNames || {}
  for (const [kStr, val] of Object.entries(oldNames)) {
    const k = Number(kStr)
    if (!Number.isFinite(k) || k === versionToDelete || !val) continue
    nextNames[k > versionToDelete ? k - 1 : k] = val
  }

  return {
    ...rec,
    draftVersionCount: nextCount,
    activeDraftVersion: Math.min(nextCount, Math.max(1, nextActive)),
    draftNames: nextNames,
    strokes: rec.strokes
      .filter((s) => !(s.layer === 'draft' && getItemDraftVersion(s) === versionToDelete))
      .map((s) => {
        const ver = getItemDraftVersion(s)
        return s.layer === 'draft' && ver > versionToDelete ? { ...s, draftVersion: ver - 1 } : s
      }),
    stamps: rec.stamps
      .filter((st) => !(st.layer === 'draft' && getItemDraftVersion(st) === versionToDelete))
      .map((st) => {
        const ver = getItemDraftVersion(st)
        return st.layer === 'draft' && ver > versionToDelete ? { ...st, draftVersion: ver - 1 } : st
      }),
    canvasImages: rec.canvasImages
      .filter((ci) => getItemDraftVersion(ci) !== versionToDelete)
      .map((ci) => {
        const ver = getItemDraftVersion(ci)
        return ver > versionToDelete ? { ...ci, draftVersion: ver - 1 } : { ...ci, draftVersion: ver }
      }),
    pinnedCards: rec.pinnedCards
      .filter((card) => getItemDraftVersion(card) !== versionToDelete)
      .map((card) => {
        const ver = getItemDraftVersion(card)
        return ver > versionToDelete ? { ...card, draftVersion: ver - 1 } : { ...card, draftVersion: ver }
      })
  }
}

export function normalizeSubjectId(rawSubject: string | undefined, subjects?: SubjectInfo[]): SubjectId {
  const list = subjects && subjects.length > 0 ? subjects : DEFAULT_SUBJECTS
  const fallback = list[0]?.id || 'circuits'
  const raw = (rawSubject || '').trim()
  if (!raw) return fallback

  const byId = list.find((s) => s.id === raw)
  if (byId) return byId.id

  const lower = raw.toLowerCase()
  const byNameOrShort = list.find(
    (s) => s.name.trim().toLowerCase() === lower || s.short.trim().toLowerCase() === lower
  )
  if (byNameOrShort) return byNameOrShort.id

  return raw
}

export function resolveSubjectId(rawSubject: string | undefined, subjects?: SubjectInfo[]): SubjectId {
  const list = subjects && subjects.length > 0 ? subjects : DEFAULT_SUBJECTS
  const fallback = list[0]?.id || 'circuits'
  const normalized = normalizeSubjectId(rawSubject, list)
  return list.some((s) => s.id === normalized) ? normalized : fallback
}

export function getRecordSubjectId(
  record: { subject?: SubjectId } | null | undefined,
  subjects?: SubjectInfo[]
): SubjectId {
  return resolveSubjectId(record?.subject, subjects)
}

export function reconcileSubjectTabs(
  prev: Partial<SubjectTabsState> | null | undefined,
  records: StudyRecordSummary[],
  subjects?: SubjectInfo[],
  legacyOpenIds: string[] = []
): SubjectTabsState {
  const list = subjects && subjects.length > 0 ? subjects : DEFAULT_SUBJECTS
  const recordSubjectMap = new Map<string, SubjectId>()
  for (const r of records) {
    recordSubjectMap.set(r.id, resolveSubjectId(r.subject, list))
  }

  const nextOpenBySubject: Record<SubjectId, string[]> = {}
  const nextLastActive: Record<SubjectId, string> = {}

  const addTab = (subjId: SubjectId, rid: string) => {
    if (!nextOpenBySubject[subjId]) nextOpenBySubject[subjId] = []
    if (!nextOpenBySubject[subjId].includes(rid)) {
      nextOpenBySubject[subjId].push(rid)
    }
  }

  // 1. 校验已有按科目分桶的标签（仅保留存在且当前仍归属该科目的记录）
  if (prev?.openTabsBySubject && typeof prev.openTabsBySubject === 'object') {
    for (const [rawSubj, ids] of Object.entries(prev.openTabsBySubject)) {
      if (!Array.isArray(ids)) continue
      const normalizedSubj = resolveSubjectId(rawSubj, list)
      for (const rid of ids) {
        if (typeof rid !== 'string') continue
        const actualSubj = recordSubjectMap.get(rid)
        if (actualSubj && actualSubj === normalizedSubj) {
          addTab(actualSubj, rid)
        }
      }
    }
  }

  // 2. 兼容迁移旧版全局 openRecordIds，按每条记录的真实科目自动分拣
  for (const rid of legacyOpenIds) {
    const actualSubj = recordSubjectMap.get(rid)
    if (actualSubj) {
      addTab(actualSubj, rid)
    }
  }

  // 3. 校验每个科目上次激活的记录
  if (prev?.lastActiveBySubject && typeof prev.lastActiveBySubject === 'object') {
    for (const [rawSubj, rid] of Object.entries(prev.lastActiveBySubject)) {
      if (typeof rid !== 'string') continue
      const normalizedSubj = resolveSubjectId(rawSubj, list)
      const actualSubj = recordSubjectMap.get(rid)
      if (actualSubj && actualSubj === normalizedSubj) {
        nextLastActive[actualSubj] = rid
        addTab(actualSubj, rid)
      }
    }
  }

  const activeSubjectId = prev?.activeSubjectId
    ? resolveSubjectId(prev.activeSubjectId, list)
    : records.length > 0
      ? resolveSubjectId(records[0].subject, list)
      : list[0]?.id || 'circuits'

  return {
    activeSubjectId,
    openTabsBySubject: nextOpenBySubject,
    lastActiveBySubject: nextLastActive
  }
}

export function ensureRecordInSubjectTabs(
  state: SubjectTabsState,
  recordId: string,
  subjectId: SubjectId
): SubjectTabsState {
  const nextOpen: Record<SubjectId, string[]> = {}
  const nextLast: Record<SubjectId, string> = { ...state.lastActiveBySubject }

  // 确保该记录不残留于其他科目的标签页中（防止改科目后串台）
  for (const [sid, tabs] of Object.entries(state.openTabsBySubject)) {
    if (sid === subjectId) {
      nextOpen[sid] = tabs.includes(recordId) ? [...tabs] : [...tabs, recordId]
    } else {
      const filtered = tabs.filter((id) => id !== recordId)
      if (filtered.length > 0) nextOpen[sid] = filtered
      if (nextLast[sid] === recordId) {
        if (filtered.length > 0) nextLast[sid] = filtered[0]
        else delete nextLast[sid]
      }
    }
  }
  if (!nextOpen[subjectId]) {
    nextOpen[subjectId] = [recordId]
  }
  nextLast[subjectId] = recordId

  return {
    activeSubjectId: subjectId,
    openTabsBySubject: nextOpen,
    lastActiveBySubject: nextLast
  }
}

export function removeRecordFromSubjectTabs(
  state: SubjectTabsState,
  recordId: string,
  targetSubjectId?: SubjectId
): SubjectTabsState {
  const nextOpen: Record<SubjectId, string[]> = {}
  const nextLast: Record<SubjectId, string> = { ...state.lastActiveBySubject }

  for (const [sid, tabs] of Object.entries(state.openTabsBySubject)) {
    if (targetSubjectId && sid !== targetSubjectId) {
      nextOpen[sid] = [...tabs]
      continue
    }
    const filtered = tabs.filter((id) => id !== recordId)
    if (filtered.length > 0) {
      nextOpen[sid] = filtered
    }
    if (nextLast[sid] === recordId) {
      if (filtered.length > 0) nextLast[sid] = filtered[0]
      else delete nextLast[sid]
    }
  }

  return {
    activeSubjectId: state.activeSubjectId,
    openTabsBySubject: nextOpen,
    lastActiveBySubject: nextLast
  }
}

/**
 * 将某条笔记的标签页归属从一个科目迁移到另一个科目：
 * - switchToTarget = true：自动切换到目标科目并聚焦该笔记（适用于转移当前正在看的笔记）
 * - switchToTarget = false：静默从旧科目标签移除并加入目标科目标签，不打断当前视角
 */
export function moveRecordInSubjectTabs(
  state: SubjectTabsState,
  recordId: string,
  targetSubjectId: SubjectId,
  switchToTarget: boolean
): SubjectTabsState {
  if (switchToTarget) {
    return ensureRecordInSubjectTabs(state, recordId, targetSubjectId)
  }

  const cleaned = removeRecordFromSubjectTabs(state, recordId)
  const nextOpen: Record<SubjectId, string[]> = { ...cleaned.openTabsBySubject }
  const targetTabs = nextOpen[targetSubjectId] ? [...nextOpen[targetSubjectId]] : []
  if (!targetTabs.includes(recordId)) {
    targetTabs.push(recordId)
  }
  nextOpen[targetSubjectId] = targetTabs

  return {
    activeSubjectId: cleaned.activeSubjectId,
    openTabsBySubject: nextOpen,
    lastActiveBySubject: cleaned.lastActiveBySubject
  }
}

export function pickSubjectTargetRecordId(
  state: SubjectTabsState,
  subjectId: SubjectId,
  records: StudyRecordSummary[],
  subjects?: SubjectInfo[]
): string | null {
  const subjectRecords = records.filter((r) => resolveSubjectId(r.subject, subjects) === subjectId)
  if (subjectRecords.length === 0) return null

  const validIds = new Set(subjectRecords.map((r) => r.id))
  const remembered = state.lastActiveBySubject[subjectId]
  if (remembered && validIds.has(remembered)) {
    return remembered
  }

  const openTabs = state.openTabsBySubject[subjectId] || []
  const firstOpen = openTabs.find((id) => validIds.has(id))
  if (firstOpen) {
    return firstOpen
  }

  return subjectRecords[0].id
}
