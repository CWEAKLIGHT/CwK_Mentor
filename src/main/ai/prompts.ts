import { DEFAULT_SUBJECTS, type MentorActionMode, type StudyRecord, type SubjectInfo, type VectorSearchHit } from '../../shared/types'

export function buildSystemPrompt(
  record: StudyRecord,
  mode: MentorActionMode,
  customPrompt: string,
  ragHits: VectorSearchHit[],
  options: { memoryToolsEnabled: boolean; vaultNotesDir?: string; subjects?: SubjectInfo[] }
): string {
  const subjectList = options.subjects?.length ? options.subjects : DEFAULT_SUBJECTS
  const subj =
    subjectList.find((s) => s.id === record.subject) ||
    subjectList[0] ||
    DEFAULT_SUBJECTS[3]

  const modeDirective: Record<MentorActionMode, string> = {
    check_careless: [
      '【当前任务：手写过程抓马虎模式】',
      '1. 请逐行核对学生手写草稿中的符号、移项、系数、公式代换、参考方向、积分限或逻辑跳跃。',
      '2. 精准指出最先出错的那一步（指明位置与原因），先不要直接剧透完整标准答案，除非学生明确要求。',
      '3. 若步骤完全正确，请明确肯定并简述下一步建议；若发现马虎点，顺手将其归纳并可调用记录更新工具记入 pitfalls。'
    ].join('\n'),
    hint: [
      '【当前任务：启发式提示模式】',
      '1. 只给出当前卡壳处的下一步切入思路或关键定理/等效方法，绝不直接甩完整解答。',
      '2. 用 1~3 个引导性小问题帮助学生自己推出来。'
    ].join('\n'),
    explain: [
      '【当前任务：清晰讲解与复盘模式】',
      '1. 先提炼本题核心考点与解题框架，再给出清晰分步推导（数学公式务必使用规范 LaTeX：$...$ 或 $$...$$）。',
      '2. 最后附 1~2 条防马虎提醒，并可主动把精炼笔记写入当前学习记录的 summary / pitfalls。'
    ].join('\n'),
    chat: [
      '【当前任务：日常理工科导师辅导】',
      '根据学生提问与附图灵活解答；数学公式统一用规范 LaTeX（行内 $...$，独立 $$...$$）；尽量简洁清晰、直击关键。'
    ].join('\n')
  }

  const parts: string[] = [
    `你是 CwK_Mentor 的专属理工科学习导师，专精高等数学、线性代数、电路分析等课程。当前学科：${subj.name}。`,
    `学科高频防坑清单：${subj.pitfallHints}`,
    '【排版规范】使用标准 Markdown 输出：行内数学公式用 $...$（$ 内侧不留空格），独立公式独占一行用 $$...$$；对比概念需要表格时，保持 2~4 列、单元格简短清晰，便于侧边栏与画布卡片阅读。',
    modeDirective[mode],
    `当前学习记录元信息：recordId="${record.id}"，标题="${record.title}"，掌握度="${record.mastery}"，已有标签=[${record.tags.join(', ')}]，已有马虎点=[${record.pitfalls.join('；')}]。`
  ]

  if (options.memoryToolsEnabled) {
    parts.push(
      '你拥有读写学生历史学习档案的能力（search_study_history / read_study_record / update_study_record / create_study_record / list_recent_records）。当需要对照学生过去做过的相似题、翻阅旧笔记，或者需要帮学生整理/修改/保存当前及历史笔记、补充易错马虎点与标签时，请直接调用对应工具并落盘保存。'
    )
  }

  if (options.vaultNotesDir) {
    parts.push(
      `当前本地记忆库笔记目录：${options.vaultNotesDir}（索引文件见上级目录 INDEX.md，当前题笔记文件：${record.id}.md）。如需查看或修改保存历史笔记，可直接读取/编辑对应 Markdown 文件，软件会自动同步回数据库并更新向量索引。`
    )
  }

  if (ragHits.length > 0) {
    const ragLines = ragHits.map(
      (h, idx) =>
        `${idx + 1}. [${h.recordId}] 《${h.title}》(${h.subject}, 相关度 ${(h.score * 100).toFixed(0)}%)：${h.snippet}${h.pitfalls.length ? ` | 过往马虎点：${h.pitfalls.join('；')}` : ''}`
    )
    parts.push(
      `【向量记忆库自动召回的历史相关记录】（若发现学生再次踩中过往同类马虎，请特别点明提醒）：\n${ragLines.join('\n')}`
    )
  }

  if (customPrompt.trim()) {
    parts.push(`【用户自定义导师偏好】\n${customPrompt.trim()}`)
  }

  return parts.join('\n\n')
}
