import type { MasteryLevel, SubjectId } from '../../shared/types'
import type { VaultStore } from '../vault/vaultStore'

export const MEMORY_OPENAI_TOOLS = [
  {
    type: 'function',
    function: {
      name: 'search_study_history',
      description: '使用向量语义检索（或混合检索）查找学生历史学习记录、过往错题与马虎点。',
      parameters: {
        type: 'object',
        properties: {
          query: { type: 'string', description: '检索关键词或问题语义描述，例如“戴维南等效 受控源”' },
          subject: {
            type: 'string',
            description: '可选，按科目 ID 过滤（支持用户自定义科目）'
          },
          topK: { type: 'number', description: '返回结果数，默认 4，最大 10' }
        },
        required: ['query']
      }
    }
  },
  {
    type: 'function',
    function: {
      name: 'read_study_record',
      description: '读取指定历史学习记录的完整内容（标题、题干、精炼笔记、马虎点、标签、最近对话）。',
      parameters: {
        type: 'object',
        properties: {
          recordId: { type: 'string', description: '记录 ID，例如 rec_xxx' }
        },
        required: ['recordId']
      }
    }
  },
  {
    type: 'function',
    function: {
      name: 'update_study_record',
      description: '修改并保存指定（或当前）学习记录的标题、精炼笔记、标签、马虎点、题干文本或掌握度，自动刷新向量索引。',
      parameters: {
        type: 'object',
        properties: {
          recordId: { type: 'string', description: '目标记录 ID（不填则默认修改当前记录）' },
          title: { type: 'string', description: '新标题' },
          subject: {
            type: 'string',
            description: '科目 ID（支持用户自定义科目）'
          },
          summary: { type: 'string', description: '覆盖写入的精炼笔记与标准解析（支持 Markdown + LaTeX）' },
          appendSummary: { type: 'string', description: '向现有精炼笔记末尾追加一段内容' },
          tags: { type: 'array', items: { type: 'string' }, description: '知识点标签列表' },
          pitfalls: { type: 'array', items: { type: 'string' }, description: '高频马虎/易错点列表' },
          problemText: { type: 'string', description: '文字版题干' },
          mastery: {
            type: 'string',
            enum: ['unseen', 'hard', 'careless', 'good', 'mastered']
          }
        }
      }
    }
  },
  {
    type: 'function',
    function: {
      name: 'create_study_record',
      description: '新建并保存一条学习/知识点笔记记录到历史档案库并自动向量化。',
      parameters: {
        type: 'object',
        properties: {
          title: { type: 'string', description: '记录标题' },
          subject: {
            type: 'string',
            description: '科目 ID（支持用户自定义科目）'
          },
          summary: { type: 'string', description: '笔记正文（Markdown + LaTeX）' },
          problemText: { type: 'string', description: '可选题干文本' },
          tags: { type: 'array', items: { type: 'string' } },
          pitfalls: { type: 'array', items: { type: 'string' } }
        },
        required: ['title', 'subject', 'summary']
      }
    }
  },
  {
    type: 'function',
    function: {
      name: 'list_recent_records',
      description: '列出学生最近保存的学习记录概要（含掌握度与马虎点）。',
      parameters: {
        type: 'object',
        properties: {
          subject: {
            type: 'string',
            description: '科目 ID（支持用户自定义科目）'
          },
          limit: { type: 'number', description: '最多返回条数，默认 10' }
        }
      }
    }
  }
] as const

export interface ExecutedToolResult {
  outputJson: string
  summary: string
  mutatedRecordId?: string
}

export async function executeMemoryTool(
  vault: VaultStore,
  currentRecordId: string,
  toolName: string,
  rawArgs: string
): Promise<ExecutedToolResult> {
  let args: Record<string, any> = {}
  try {
    args = rawArgs ? JSON.parse(rawArgs) : {}
  } catch {
    return {
      outputJson: JSON.stringify({ error: '工具参数不是合法 JSON' }),
      summary: `${toolName} 参数解析失败`
    }
  }

  if (toolName === 'search_study_history') {
    const query = String(args.query || '').trim()
    const topK = Math.min(10, Math.max(1, Number(args.topK) || 4))
    const hits = await vault.semanticSearch(query, {
      subject: args.subject as SubjectId | undefined,
      topK
    })
    return {
      outputJson: JSON.stringify({ query, count: hits.length, hits }),
      summary: `检索历史记忆「${query.slice(0, 20)}」命中 ${hits.length} 条`
    }
  }

  if (toolName === 'read_study_record') {
    const targetId = String(args.recordId || currentRecordId)
    const rec = vault.getRecord(targetId)
    if (!rec) {
      return {
        outputJson: JSON.stringify({ error: `未找到记录 ${targetId}` }),
        summary: `未找到记录 ${targetId}`
      }
    }
    return {
      outputJson: JSON.stringify({
        id: rec.id,
        title: rec.title,
        subject: rec.subject,
        tags: rec.tags,
        pitfalls: rec.pitfalls,
        mastery: rec.mastery,
        problemText: rec.problemText,
        summary: rec.summary,
        problemImageCount: rec.problemImages.length,
        recentMessages: rec.messages.slice(-8).map((m) => ({
          role: m.role,
          content: m.content.slice(0, 600)
        })),
        updatedAt: new Date(rec.updatedAt).toISOString()
      }),
      summary: `读取历史档案「${rec.title}」`
    }
  }

  if (toolName === 'update_study_record') {
    const targetId = String(args.recordId || currentRecordId)
    const existing = vault.getRecord(targetId)
    if (!existing) {
      return {
        outputJson: JSON.stringify({ error: `未找到记录 ${targetId}` }),
        summary: `更新失败：记录 ${targetId} 不存在`
      }
    }

    let nextSummary = existing.summary
    if (typeof args.summary === 'string') {
      nextSummary = args.summary
    } else if (typeof args.appendSummary === 'string' && args.appendSummary.trim()) {
      nextSummary = existing.summary
        ? `${existing.summary.trim()}\n\n${args.appendSummary.trim()}`
        : args.appendSummary.trim()
    }

    const mergedTags = Array.isArray(args.tags)
      ? Array.from(new Set([...existing.tags, ...args.tags.map(String)]))
      : existing.tags
    const mergedPitfalls = Array.isArray(args.pitfalls)
      ? Array.from(new Set([...existing.pitfalls, ...args.pitfalls.map(String)]))
      : existing.pitfalls

    const updated = vault.patchRecord(targetId, {
      title: typeof args.title === 'string' ? args.title : undefined,
      subject: args.subject as SubjectId | undefined,
      summary: nextSummary,
      tags: mergedTags,
      pitfalls: mergedPitfalls,
      problemText: typeof args.problemText === 'string' ? args.problemText : undefined,
      mastery: args.mastery as MasteryLevel | undefined
    })

    // 异步刷新向量索引（不阻塞回复流）
    void vault.indexRecordEmbedding(targetId).catch(() => {})

    return {
      outputJson: JSON.stringify({
        ok: true,
        recordId: targetId,
        title: updated?.title,
        tags: updated?.tags,
        pitfalls: updated?.pitfalls,
        mastery: updated?.mastery
      }),
      summary: `已更新并保存档案「${updated?.title || targetId}」`,
      mutatedRecordId: targetId
    }
  }

  if (toolName === 'create_study_record') {
    const title = String(args.title || 'AI 整理笔记').trim()
    const subject = (args.subject as SubjectId) || 'general'
    const created = vault.createRecord(subject, title)
    const updated = vault.patchRecord(created.id, {
      summary: typeof args.summary === 'string' ? args.summary : '',
      problemText: typeof args.problemText === 'string' ? args.problemText : '',
      tags: Array.isArray(args.tags) ? args.tags.map(String) : [],
      pitfalls: Array.isArray(args.pitfalls) ? args.pitfalls.map(String) : []
    })
    void vault.indexRecordEmbedding(created.id).catch(() => {})

    return {
      outputJson: JSON.stringify({
        ok: true,
        recordId: created.id,
        title: updated?.title
      }),
      summary: `已新建并保存档案「${updated?.title || title}」`,
      mutatedRecordId: created.id
    }
  }

  if (toolName === 'list_recent_records') {
    const limit = Math.min(25, Math.max(1, Number(args.limit) || 10))
    const list = vault.listRecords(args.subject as SubjectId | undefined).slice(0, limit)
    return {
      outputJson: JSON.stringify({ count: list.length, records: list }),
      summary: `查看近期 ${list.length} 条学习档案`
    }
  }

  return {
    outputJson: JSON.stringify({ error: `未知工具: ${toolName}` }),
    summary: `未知工具: ${toolName}`
  }
}
