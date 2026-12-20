import React, { useEffect, useState } from 'react'
import {
  X,
  BookMarked,
  Search,
  Sparkles,
  RotateCcw,
  Trash2,
  Plus,
  Database,
  Clock,
  Save
} from 'lucide-react'
import { DEFAULT_SUBJECTS, type StudyRecord, type SubjectId, type VectorSearchHit } from '../../../../shared/types'
import { resolveSubjectId } from '../../../../shared/draftIsolation'
import { useAppStore } from '../../store/useAppStore'

export const HistoryMemoryModal: React.FC = () => {
  const activeModal = useAppStore((s) => s.activeModal)
  const setActiveModal = useAppStore((s) => s.setActiveModal)
  const settings = useAppStore((s) => s.settings)
  const records = useAppStore((s) => s.records)
  const activeRecord = useAppStore((s) => s.activeRecord)
  const openRecord = useAppStore((s) => s.openRecord)
  const createNewRecord = useAppStore((s) => s.createNewRecord)
  const moveRecordToSubject = useAppStore((s) => s.moveRecordToSubject)
  const deleteRecord = useAppStore((s) => s.deleteRecord)
  const createNewDraftVersion = useAppStore((s) => s.createNewDraftVersion)
  const setRecordMastery = useAppStore((s) => s.setRecordMastery)
  const sendMentor = useAppStore((s) => s.sendMentor)
  const refreshRecords = useAppStore((s) => s.refreshRecords)
  const showToast = useAppStore((s) => s.showToast)

  const [tab, setTab] = useState<'all' | 'weak' | 'search' | 'edit'>('all')
  const [subjectFilter, setSubjectFilter] = useState<SubjectId | 'all'>('all')
  const [searchQuery, setSearchQuery] = useState('')
  const [searchHits, setSearchHits] = useState<VectorSearchHit[]>([])
  const [searching, setSearching] = useState(false)

  // 当前选中记录的笔记/马虎点编辑器
  const [editTitle, setEditTitle] = useState('')
  const [editSubject, setEditSubject] = useState<SubjectId>('circuits')
  const [editTags, setEditTags] = useState('')
  const [editPitfalls, setEditPitfalls] = useState('')
  const [editSummary, setEditSummary] = useState('')
  const [editProblemText, setEditProblemText] = useState('')

  useEffect(() => {
    if (activeModal === 'history' && activeRecord) {
      const subjectList = settings.subjects?.length ? settings.subjects : DEFAULT_SUBJECTS
      setEditTitle(activeRecord.title)
      setEditSubject(resolveSubjectId(activeRecord.subject, subjectList))
      setEditTags(activeRecord.tags.join(', '))
      setEditPitfalls(activeRecord.pitfalls.join('\n'))
      setEditSummary(activeRecord.summary)
      setEditProblemText(activeRecord.problemText)
    }
  }, [activeModal, activeRecord?.id, activeRecord?.updatedAt, settings.subjects])

  if (activeModal !== 'history') return null

  const subjects = settings.subjects?.length ? settings.subjects : DEFAULT_SUBJECTS
  const filtered = records.filter((r) => {
    if (subjectFilter !== 'all' && r.subject !== subjectFilter) return false
    if (tab === 'weak') return r.mastery === 'hard' || r.mastery === 'careless' || r.pitfalls.length > 0
    return true
  })

  const formatDaysAgo = (ts: number): string => {
    const days = Math.floor((Date.now() - ts) / (24 * 3600 * 1000))
    if (days <= 0) return '今天'
    if (days === 1) return '昨天'
    return `${days} 天前`
  }

  const triggerAiVariantQuiz = async () => {
    const subjName =
      subjectFilter === 'all'
        ? '当前学科'
        : subjects.find((s) => s.id === subjectFilter)?.name || '当前学科'
    setActiveModal('none')
    await sendMentor(
      'chat',
      `请先检索我历史学习档案里【${subjName}】的高频马虎点（pitfalls）和薄弱题，挑出最值得巩固的 1 个考点，现场给我出一道**同考点但换数值/换条件的新变式题**自测（先别给答案，等我写完草稿再帮我批改）。`
    )
  }

  const runVectorSearch = async () => {
    if (!searchQuery.trim()) return
    setSearching(true)
    try {
      const hits = await window.cwk.semanticSearch(searchQuery.trim(), {
        subject: subjectFilter === 'all' ? undefined : subjectFilter,
        topK: 8
      })
      setSearchHits(hits)
    } finally {
      setSearching(false)
    }
  }

  const handleSaveCurrentNote = async () => {
    if (!activeRecord) return
    const updated: StudyRecord | null = await window.cwk.patchRecord(activeRecord.id, {
      title: editTitle.trim() || activeRecord.title,
      subject: editSubject,
      tags: editTags
        .split(/[,，]/)
        .map((s) => s.trim())
        .filter(Boolean),
      pitfalls: editPitfalls
        .split('\n')
        .map((s) => s.trim())
        .filter(Boolean),
      summary: editSummary,
      problemText: editProblemText
    })
    if (updated) {
      await openRecord(updated.id)
      await refreshRecords()
      showToast('已保存档案并自动刷新向量索引')
    }
  }

  const startRedoRecord = async (id: string) => {
    await openRecord(id)
    createNewDraftVersion()
    setActiveModal('none')
  }

  const masteryLabel: Record<string, string> = {
    unseen: '新题',
    hard: '待二刷',
    careless: '易马虎',
    good: '已掌握',
    mastered: '已掌握'
  }

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/25 backdrop-blur-[2px]"
      onClick={() => setActiveModal('none')}
    >
      <div
        className="w-[740px] max-w-[95vw] h-[78vh] flex flex-col rounded-2xl border shadow-2xl overflow-hidden"
        style={{
          backgroundColor: 'var(--bg-elevated)',
          borderColor: 'var(--border-subtle)',
          color: 'var(--text-primary)'
        }}
        onClick={(e) => e.stopPropagation()}
      >
        <div
          className="flex items-center justify-between px-4 py-3 border-b"
          style={{ borderColor: 'var(--border-subtle)' }}
        >
          <div className="flex items-center gap-2 text-sm font-semibold">
            <BookMarked className="w-4 h-4 text-emerald-500" />
            <span>自动历史记忆库</span>
          </div>
          <div className="flex items-center gap-1 text-xs">
            {(
              [
                ['all', `全部记录 (${records.length})`],
                ['weak', '薄弱待二刷'],
                ['search', '向量语义检索'],
                ['edit', '当前档案编辑']
              ] as const
            ).map(([k, label]) => (
              <button
                key={k}
                onClick={() => setTab(k)}
                className={`px-2.5 py-1 rounded-lg ${
                  tab === k
                    ? 'bg-emerald-500/15 text-emerald-700 dark:text-emerald-300 font-medium'
                    : 'opacity-65 hover:opacity-100'
                }`}
              >
                {label}
              </button>
            ))}
            <button onClick={() => setActiveModal('none')} className="ml-2 p-1 rounded-lg hover:bg-slate-500/10">
              <X className="w-4 h-4" />
            </button>
          </div>
        </div>

        {/* 学科过滤 + 新建 */}
        {tab !== 'edit' && (
          <div
            className="flex items-center gap-1.5 px-4 py-2 border-b text-xs"
            style={{ borderColor: 'var(--border-subtle)' }}
          >
            <button
              onClick={() => setSubjectFilter('all')}
              className={`px-2.5 py-1 rounded-lg ${subjectFilter === 'all' ? 'bg-slate-500/15 font-medium' : 'opacity-65'}`}
            >
              全部学科
            </button>
            {subjects.map((s) => (
              <button
                key={s.id}
                onClick={() => setSubjectFilter(s.id)}
                className={`px-2.5 py-1 rounded-lg ${subjectFilter === s.id ? 'bg-slate-500/15 font-medium' : 'opacity-65'}`}
              >
                {s.name}
              </button>
            ))}
            <div className="ml-auto flex items-center gap-1.5">
              <button
                onClick={() => void triggerAiVariantQuiz()}
                className="flex items-center gap-1 px-2.5 py-1 rounded-lg bg-violet-500/15 text-violet-700 dark:text-violet-300 hover:bg-violet-500/25 font-medium"
                title="让 AI 根据历史高频马虎点，现场出 1 道同考点变式题自测"
              >
                <Sparkles className="w-3.5 h-3.5" /> AI 变式抽查
              </button>
              <button
                onClick={() => {
                  void createNewRecord(subjectFilter === 'all' ? undefined : subjectFilter)
                  setActiveModal('none')
                }}
                className="flex items-center gap-1 px-2.5 py-1 rounded-lg bg-slate-900 text-white dark:bg-slate-100 dark:text-slate-900 font-medium"
              >
                <Plus className="w-3.5 h-3.5" /> 新建演算页
              </button>
            </div>
          </div>
        )}

        <div className="flex-1 overflow-y-auto p-4">
          {tab === 'search' ? (
            <div className="space-y-3 text-xs">
              <div className="flex gap-2">
                <input
                  value={searchQuery}
                  onChange={(e) => setSearchQuery(e.target.value)}
                  onKeyDown={(e) => e.key === 'Enter' && void runVectorSearch()}
                  placeholder="用自然语言或知识点搜索过往错题与笔记，例如“受控源戴维南求等效电阻算错”"
                  className="flex-1 px-3 py-2 rounded-xl border bg-transparent outline-none"
                  style={{ borderColor: 'var(--border-subtle)' }}
                />
                <button
                  onClick={() => void runVectorSearch()}
                  disabled={searching}
                  className="flex items-center gap-1.5 px-4 py-2 rounded-xl bg-emerald-600 text-white font-medium hover:bg-emerald-500 disabled:opacity-50"
                >
                  <Search className="w-3.5 h-3.5" /> {searching ? '检索中…' : '语义检索'}
                </button>
              </div>

              {searchHits.length === 0 ? (
                <div className="py-12 text-center opacity-55">
                  输入关键词回车检索（启用向量模型 API 后自动走 Embedding 余弦相似度，未启用时自动词法混合检索）
                </div>
              ) : (
                <div className="space-y-2">
                  {searchHits.map((hit) => (
                    <div
                      key={hit.recordId}
                      className="p-3 rounded-xl border flex items-start justify-between gap-3 hover:border-emerald-500/40 transition"
                      style={{ backgroundColor: 'var(--bg-canvas)', borderColor: 'var(--border-subtle)' }}
                    >
                      <div className="min-w-0 flex-1 space-y-1">
                        <div className="flex items-center gap-2">
                          <span className="font-semibold truncate">{hit.title}</span>
                          <span className="px-1.5 py-0.5 rounded bg-emerald-500/15 text-emerald-700 dark:text-emerald-300 text-[10px]">
                            {hit.method === 'vector' ? '向量' : '词法'} {(hit.score * 100).toFixed(0)}%
                          </span>
                        </div>
                        <p className="opacity-75 line-clamp-2">{hit.snippet}</p>
                        {hit.pitfalls.length > 0 && (
                          <div className="text-[11px] text-amber-600 dark:text-amber-300">
                            马虎点：{hit.pitfalls.join('；')}
                          </div>
                        )}
                      </div>
                      <button
                        onClick={() => {
                          void openRecord(hit.recordId)
                          setActiveModal('none')
                        }}
                        className="px-2.5 py-1 rounded-lg bg-slate-500/12 hover:bg-slate-500/20 shrink-0"
                      >
                        打开
                      </button>
                    </div>
                  ))}
                </div>
              )}
            </div>
          ) : tab === 'edit' && activeRecord ? (
            <div className="space-y-3 text-xs">
              <div className="flex items-center justify-between">
                <span className="opacity-65">
                  记录 ID：<code className="px-1 py-0.5 rounded bg-slate-500/15">{activeRecord.id}</code>（AI 导师可直接读取与修改保存此档案）
                </span>
                <div className="flex items-center gap-1">
                  <span className="opacity-65 mr-1">状态标记：</span>
                  {(
                    [
                      ['unseen', '新题', 'bg-slate-500/15 text-slate-700 dark:text-slate-300'],
                      ['hard', '待二刷', 'bg-rose-500/15 text-rose-600 dark:text-rose-300'],
                      ['careless', '易马虎', 'bg-amber-500/15 text-amber-700 dark:text-amber-300'],
                      ['good', '已掌握', 'bg-emerald-500/15 text-emerald-700 dark:text-emerald-300']
                    ] as const
                  ).map(([level, label, cls]) => (
                    <button
                      key={level}
                      onClick={() => setRecordMastery(level)}
                      className={`px-2 py-1 rounded-lg font-medium ${cls} ${
                        activeRecord.mastery === level ? 'ring-1 ring-current' : 'opacity-75 hover:opacity-100'
                      }`}
                    >
                      {label}
                    </button>
                  ))}
                </div>
              </div>

              <div className="grid grid-cols-3 gap-2.5">
                <input
                  value={editTitle}
                  onChange={(e) => setEditTitle(e.target.value)}
                  placeholder="题目标题"
                  className="col-span-2 px-3 py-2 rounded-xl border bg-transparent outline-none"
                  style={{ borderColor: 'var(--border-subtle)' }}
                />
                <select
                  value={editSubject}
                  onChange={(e) => setEditSubject(e.target.value as SubjectId)}
                  className="px-3 py-2 rounded-xl border bg-transparent outline-none"
                  style={{ borderColor: 'var(--border-subtle)' }}
                >
                  {subjects.map((s) => (
                    <option key={s.id} value={s.id} className="text-slate-900">
                      {s.name}
                    </option>
                  ))}
                </select>
              </div>

              <input
                value={editTags}
                onChange={(e) => setEditTags(e.target.value)}
                placeholder="知识点标签（逗号分隔，如：戴维南等效, 受控源）"
                className="w-full px-3 py-2 rounded-xl border bg-transparent outline-none"
                style={{ borderColor: 'var(--border-subtle)' }}
              />

              <textarea
                rows={2}
                value={editPitfalls}
                onChange={(e) => setEditPitfalls(e.target.value)}
                placeholder="高频马虎 / 易错点（每行一条，AI 查错时会自动结合历史提醒）"
                className="w-full px-3 py-2 rounded-xl border bg-transparent outline-none resize-none"
                style={{ borderColor: 'var(--border-subtle)' }}
              />

              <textarea
                rows={2}
                value={editProblemText}
                onChange={(e) => setEditProblemText(e.target.value)}
                placeholder="文字题干（可选，方便向量检索）"
                className="w-full px-3 py-2 rounded-xl border bg-transparent outline-none resize-none"
                style={{ borderColor: 'var(--border-subtle)' }}
              />

              <textarea
                rows={6}
                value={editSummary}
                onChange={(e) => setEditSummary(e.target.value)}
                placeholder="精炼笔记与标准解析（支持 Markdown + LaTeX；AI 调用 update_study_record 修改保存的内容也会同步显示在此）"
                className="w-full px-3 py-2 rounded-xl border bg-transparent font-mono outline-none"
                style={{ borderColor: 'var(--border-subtle)' }}
              />

              <div className="flex justify-end">
                <button
                  onClick={() => void handleSaveCurrentNote()}
                  className="flex items-center gap-1.5 px-4 py-2 rounded-xl bg-emerald-600 text-white font-medium hover:bg-emerald-500"
                >
                  <Save className="w-3.5 h-3.5" /> 保存并更新向量索引
                </button>
              </div>
            </div>
          ) : (
            <div className="space-y-2 text-xs">
              {filtered.length === 0 ? (
                <div className="py-12 text-center opacity-55">
                  {tab === 'weak' ? '当前没有标记为「待二刷 / 易马虎」的记录' : '暂无历史记录'}
                </div>
              ) : (
                filtered.map((rec) => {
                  const subj = subjects.find((s) => s.id === rec.subject) || subjects[0]
                  const isCurrent = activeRecord?.id === rec.id
                  return (
                    <div
                      key={rec.id}
                      className={`p-3 rounded-xl border flex items-center justify-between gap-3 transition ${
                        isCurrent ? 'border-sky-500/50 bg-sky-500/6' : 'hover:border-slate-400/40'
                      }`}
                      style={!isCurrent ? { backgroundColor: 'var(--bg-canvas)', borderColor: 'var(--border-subtle)' } : undefined}
                    >
                      <div
                        className="min-w-0 flex-1 cursor-pointer"
                        onClick={() => {
                          void openRecord(rec.id)
                          setActiveModal('none')
                        }}
                      >
                        <div className="flex items-center gap-2">
                          <span
                            className="w-2 h-2 rounded-full shrink-0"
                            style={{ backgroundColor: subj.color }}
                          />
                          <span className="font-semibold truncate">{rec.title}</span>
                          <span className="px-1.5 py-0.5 rounded bg-slate-500/12 text-[10px]">
                            {masteryLabel[rec.mastery] || rec.mastery}
                          </span>
                          {rec.hasEmbedding && (
                            <span className="text-[10px] text-violet-500 flex items-center gap-0.5" title="已建立向量索引">
                              <Database className="w-2.5 h-2.5" /> 向量化
                            </span>
                          )}
                        </div>
                        <div className="mt-1 flex items-center gap-3 text-[11px] opacity-65">
                          <span>{subj.name}</span>
                          <span>对话 {rec.messageCount} 条</span>
                          <span className="flex items-center gap-0.5">
                            <Clock className="w-3 h-3" /> {formatDaysAgo(rec.updatedAt)}
                          </span>
                        </div>
                        {rec.pitfalls.length > 0 && (
                          <div className="mt-1 text-[11px] text-amber-600 dark:text-amber-300 truncate">
                            马虎点：{rec.pitfalls.join('；')}
                          </div>
                        )}
                      </div>

                      <div className="flex items-center gap-1 shrink-0">
                        <select
                          value={rec.subject}
                          onClick={(e) => e.stopPropagation()}
                          onChange={(e) => {
                            const nextSubj = e.target.value as SubjectId
                            if (nextSubj !== rec.subject) {
                              void moveRecordToSubject(rec.id, nextSubj)
                            }
                          }}
                          className="px-2 py-1 rounded-lg border text-[11px] bg-transparent outline-none cursor-pointer hover:bg-slate-500/10"
                          style={{ borderColor: 'var(--border-subtle)' }}
                          title="快速转移此笔记到其他科目"
                        >
                          {subjects.map((s) => (
                            <option key={s.id} value={s.id} className="text-slate-900">
                              移至：{s.short || s.name}
                            </option>
                          ))}
                        </select>
                        <button
                          onClick={() => void startRedoRecord(rec.id)}
                          className="flex items-center gap-1 px-2.5 py-1.5 rounded-lg bg-amber-500/15 text-amber-700 dark:text-amber-300 hover:bg-amber-500/25 font-medium"
                          title="隐藏红笔批注并新建干净草稿重做一遍"
                        >
                          <RotateCcw className="w-3 h-3" /> 重做
                        </button>
                        <button
                          onClick={() => void deleteRecord(rec.id)}
                          className="p-1.5 rounded-lg hover:bg-rose-500/15 text-rose-500/75 hover:text-rose-500"
                          title="删除记录"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                        </button>
                      </div>
                    </div>
                  )
                })
              )}
            </div>
          )}
        </div>
      </div>
    </div>
  )
}
