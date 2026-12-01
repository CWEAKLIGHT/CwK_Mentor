import type { AppSettings, StampCategory } from '../../shared/types'
import { sanitizeSvgMarkup } from '../../shared/svgSanitize'
import { buildChatRequestBody } from './directApiEngine'
import { requestJson } from './httpProxy'
import { logger } from '../logger'

export interface StampGenMessage {
  role: 'user' | 'assistant'
  content: string
}

export interface StampGenResult {
  svg: string
  suggestedName: string
  replyText: string
}

const STAMP_SYSTEM_PROMPT = `你是 CwK_Mentor 的专业理工科矢量图元设计师（专精电路符号、电子器件、高等数学/线性代数/物理几何示意图）。
根据用户要求，输出一个**极简、清晰、标准、适合作为手写草稿贴纸的纯矢量 SVG**。

严格输出规范：
1. 必须包含一个完整的 <svg viewBox="0 0 120 120" xmlns="http://www.w3.org/2000/svg">...</svg>。
2. 所有线条颜色统一使用 currentColor（stroke="currentColor"），填充优先 fill="none"，实心点/箭头/文字可用 fill="currentColor"，绝对不要写死纯黑 #000 或白色背景矩形（确保自动适配纸白与暗色主题）。
3. 线宽建议 stroke-width="2.2"、stroke-linecap="round"、stroke-linejoin="round"，图形居中且留出约 10px 边距，不要被裁剪。
4. 禁止包含 <script>、<style>、外链图片或事件属性。
5. 如果需要给图元建议一个简短中文名称，可在第一行用 NAME: 名称 格式标出（如 NAME: NPN 三极管），随后直接输出 <svg>...</svg> 和一句简短说明。`

export async function generateCustomStampWithApi(
  settings: AppSettings,
  category: StampCategory,
  history: StampGenMessage[],
  userPrompt: string
): Promise<StampGenResult> {
  const { api } = settings
  if (!api.baseUrl.trim() || !api.apiKey.trim()) {
    throw new Error('请先在「设置 → API 与代理」配置 Direct API 的地址与 Key 后再使用 AI 搓图元')
  }

  const cleanBase = api.baseUrl.trim().replace(/\/+$/, '')
  const url = cleanBase.endsWith('/chat/completions') ? cleanBase : `${cleanBase}/chat/completions`

  const categoryHint = category === 'circuits' ? '当前分类：电路与电子元件' : '当前分类：数学与几何图元'
  const messages = [
    { role: 'system', content: `${STAMP_SYSTEM_PROMPT}\n${categoryHint}` },
    ...history.slice(-8),
    { role: 'user', content: userPrompt }
  ]

  const bodyObj = buildChatRequestBody({
    model: api.model || 'gpt-4o',
    messages,
    temperature: 0.25,
    maxTokens: 2048,
    stream: false
  })

  const res = await requestJson<{ choices?: Array<{ message?: { content?: string } }> }>({
    url,
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${api.apiKey.trim()}`
    },
    body: JSON.stringify(bodyObj),
    proxy: api.proxy,
    timeoutMs: 90_000
  })

  const rawText = res.data?.choices?.[0]?.message?.content || ''
  if (!rawText.trim()) {
    throw new Error('AI 未返回内容，请重试')
  }

  const svg = sanitizeSvgMarkup(rawText)
  const nameMatch = rawText.match(/^NAME\s*[:：]\s*(.+)$/im)
  const suggestedName = nameMatch ? nameMatch[1].trim().slice(0, 18) : userPrompt.trim().slice(0, 12)
  const replyText = rawText
    .replace(/```svg[\s\S]*?```/gi, '')
    .replace(/<svg[\s\S]*?<\/svg>/gi, '')
    .replace(/^NAME\s*[:：].+$/im, '')
    .trim()

  logger.info('stampGenerator', `成功生成自定义 SVG 图元: ${suggestedName}`)
  return {
    svg,
    suggestedName: suggestedName || '自定义图元',
    replyText: replyText || `已为你生成「${suggestedName || '自定义图元'}」矢量图元，可继续对话微调或直接保存使用。`
  }
}
