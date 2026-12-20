export type SubjectId = string

export interface SubjectInfo {
  id: SubjectId
  name: string
  short: string
  color: string
  pitfallHints: string
}

export const DEFAULT_SUBJECTS: SubjectInfo[] = [
  {
    id: 'circuits',
    name: '电路分析',
    short: '电路',
    color: '#d97706',
    pitfallHints:
      '重点核查：电压/电流参考方向是否关联、KVL/KCL 符号正负、受控源置零时不可断开/短路受控源、正弦稳态相量有效值与最大值是否混淆、复阻抗并串联计算与相角单位（弧度/角度）。'
  },
  {
    id: 'calculus',
    name: '高等数学',
    short: '高数',
    color: '#2563eb',
    pitfallHints:
      '重点核查：定义域与分段点连续性、极限洛必达适用条件与等价无穷小替换范围、换元积分上下限同步替换、不定积分常数 +C、分部积分符号及偏导链式法则漏项。'
  },
  {
    id: 'linear_algebra',
    name: '线性代数',
    short: '线代',
    color: '#7c3aed',
    pitfallHints:
      '重点核查：矩阵乘法不可交换与维度匹配、初等行变换某一行系数算错或漏乘、行列式换行变号/提公因子规则、齐次与非齐次解结构、特征值重根几何重数判断。'
  },
  {
    id: 'general',
    name: '通用理工',
    short: '通用',
    color: '#0f766e',
    pitfallHints: '重点核查：代数化简移项变号、量纲单位一致性、边界条件与隐含假设。'
  }
]

// 兼容别名
export const SUBJECTS = DEFAULT_SUBJECTS

// ==================== 画布与笔记数据结构 ====================

export interface StrokePoint {
  x: number
  y: number
  pressure: number
  t: number
}

export type CanvasLayer = 'draft' | 'annotation'

export interface Stroke {
  id: string
  layer: CanvasLayer
  draftVersion: number
  color: string
  baseWidth: number
  opacity: number
  isStraight?: boolean
  points: StrokePoint[]
}

export type CircuitSymbolKind =
  | 'resistor'
  | 'capacitor'
  | 'inductor'
  | 'vsource_dc'
  | 'vsource_ac'
  | 'isource'
  | 'vcvs'
  | 'cccs'
  | 'opamp'
  | 'ground'
  | 'switch'
  | 'node'
  | 'twoport'

export type MathSymbolKind =
  | 'coord_2d'
  | 'coord_3d'
  | 'polar_unit'
  | 'number_line'
  | 'matrix_bracket'
  | 'det_bars'
  | 'circle_std'
  | 'right_triangle'
  | 'vector_arrow'

export type BuiltinStampKind = CircuitSymbolKind | MathSymbolKind
export type StampKind = BuiltinStampKind | 'custom_svg'
export type StampCategory = 'circuits' | 'math'

export interface CustomStampDef {
  id: string
  name: string
  category: StampCategory
  svg: string // 已净化、使用 currentColor 的纯矢量 SVG
  defaultWidth: number
  defaultHeight: number
  createdAt: number
}

export interface CanvasStamp {
  id: string
  layer: CanvasLayer
  draftVersion: number
  kind: StampKind
  customStampId?: string // kind === 'custom_svg' 时指向 CustomStampDef.id
  customSvg?: string // 内联快照，保证删掉库内模板后旧草稿依然正常显示
  x: number
  y: number
  rotation: number // degrees: 0, 90, 180, 270
  scale: number
  label: string
}

export interface DailySubjectActivity {
  draftEdits: number
  aiTurns: number
  overlaySaves: number
  total: number
  titles: string[]
}

export type ActivityCalendarMap = Record<string, Record<SubjectId, DailySubjectActivity>>

export interface PinnedCard {
  id: string
  draftVersion?: number
  x: number
  y: number
  width: number
  height?: number
  title: string
  markdown: string
  kind?: 'note' | 'markdown_doc'
  sourceFilePath?: string
  fontScale?: number
  collapsed?: boolean
  locked?: boolean
  createdAt: number
}

export interface CanvasImageItem {
  id: string
  draftVersion?: number
  x: number
  y: number
  width: number
  height: number
  assetName: string // saved under vault/assets/
  caption?: string
  locked?: boolean
}

export interface ProblemAttachment {
  id: string
  assetName: string
  caption: string
  createdAt: number
}

export interface ChatMessage {
  id: string
  role: 'user' | 'assistant' | 'system'
  content: string
  thinking?: string
  images?: string[] // assetNames or data URLs for preview
  toolEvents?: ToolEventBadge[]
  createdAt: number
  mode?: MentorActionMode
}

export interface ToolEventBadge {
  id: string
  toolName: string
  summary: string
  recordId?: string
  status: 'running' | 'done' | 'error'
}

export type MasteryLevel = 'unseen' | 'hard' | 'careless' | 'good' | 'mastered'

export interface ReviewSchedule {
  repetitions: number
  intervalDays: number
  easeFactor: number
  dueAt: number
  lastReviewedAt?: number
}

export interface StudyRecord {
  id: string
  title: string
  subject: SubjectId
  tags: string[]
  pitfalls: string[] // 记录高频马虎点
  summary: string // AI 或用户整理的精炼笔记（Markdown + LaTeX）
  problemText: string
  problemImages: ProblemAttachment[]
  strokes: Stroke[]
  stamps: CanvasStamp[]
  pinnedCards: PinnedCard[]
  canvasImages: CanvasImageItem[]
  activeDraftVersion: number
  draftVersionCount: number
  draftNames?: Record<number, string>
  mastery: MasteryLevel
  review: ReviewSchedule
  messages: ChatMessage[]
  createdAt: number
  updatedAt: number
  embeddingUpdatedAt?: number
}

export interface StudyRecordSummary {
  id: string
  title: string
  subject: SubjectId
  tags: string[]
  pitfalls: string[]
  summary: string
  mastery: MasteryLevel
  dueAt: number
  updatedAt: number
  createdAt: number
  messageCount: number
  hasEmbedding: boolean
}

// ==================== AI 双引擎与向量配置 ====================

export type AIEngineType = 'api' | 'acp'

export type MentorActionMode = 'chat' | 'check_careless' | 'hint' | 'explain'

export interface ProxyConfig {
  enabled: boolean
  url: string // e.g. http://127.0.0.1:7897 or socks5://127.0.0.1:7890
}

export interface DirectApiConfig {
  baseUrl: string // e.g. https://api.openai.com/v1
  apiKey: string // stored encrypted via safeStorage in main process
  model: string // e.g. gpt-4o / gemini-2.5-pro / deepseek-chat
  availableModels?: string[] // 缓存的可用模型列表，方便随时下拉切换
  temperature: number
  maxTokens: number
  proxy: ProxyConfig
  enableMemoryTools: boolean
  autoRagRecall: boolean
}

export interface AcpProfile {
  id: string
  name: string
  command: string
  args: string[]
  cwd: string
  env: Record<string, string>
  inheritProxy: boolean
}

export interface AcpConfig {
  activeProfileId: string
  profiles: AcpProfile[]
  proxy: ProxyConfig
}

export interface EmbeddingConfig {
  enabled: boolean
  reuseApiAuth: boolean
  baseUrl: string
  apiKey: string
  model: string // e.g. text-embedding-3-small / BAAI/bge-m3
  useProxy: boolean
  topK: number
}

export type PenSideButtonAction = 'eraser' | 'pan' | 'region_select' | 'red_pen' | 'undo' | 'none'
export type CursorPreset = 'dot' | 'ring' | 'crossdot' | 'glow'

export interface PenButtonBindings {
  rightButton: PenSideButtonAction // button=2（多数数位板下侧键或右键）
  eraserButton: PenSideButtonAction // buttons&32 / button=5（Windows Ink 橡皮键）
  middleButton: PenSideButtonAction // button=1（中键或部分数位板上侧键）
}

export interface GalleryItem {
  id: string
  subject: SubjectId
  dateKey: string // YYYY-MM-DD
  assetName: string
  caption: string
  createdAt: number
}

export interface CanvasPreferences {
  theme: 'paper' | 'ink'
  grid: 'dot' | 'coord' | 'blank'
  smoothing: number // 0 - 1
  pressureSensitivity: number // 0.3 - 1.5
  sideButtonAction: PenSideButtonAction // 向后兼容旧字段
  penButtons: PenButtonBindings
  captureShortcut: string // default Alt+S
  floatBallShortcut: string // default Alt+M
  fontSize: number // 12 - 20 px, default 14
  mentorWidth: number // 340 - 720 px, default 430
  cursorPreset: CursorPreset // OneNote 风格悬板笔尖点预设
  cursorSize: number // 4 - 24 px, default 8
}

export interface AppSettings {
  activeEngine: AIEngineType
  api: DirectApiConfig
  acp: AcpConfig
  embedding: EmbeddingConfig
  canvas: CanvasPreferences
  subjects: SubjectInfo[]
  customSystemPrompt: string
}

// ==================== 流式事件与检索结果 ====================

export interface VectorSearchHit {
  recordId: string
  title: string
  subject: SubjectId
  score: number
  method: 'vector' | 'hybrid_lexical'
  snippet: string
  pitfalls: string[]
  tags: string[]
  updatedAt: number
}

export interface MentorStreamEvent {
  requestId: string
  recordId: string
  type:
    | 'start'
    | 'delta'
    | 'thinking'
    | 'tool_start'
    | 'tool_end'
    | 'record_mutated'
    | 'done'
    | 'error'
  text?: string
  toolEvent?: ToolEventBadge
  mutatedRecordId?: string
  error?: string
}

export interface AcpConnectionStatus {
  connected: boolean
  profileId?: string
  profileName?: string
  agentName?: string
  supportsImage: boolean
  error?: string
}

export interface SendMentorPayload {
  requestId: string
  recordId: string
  mode: MentorActionMode
  userText: string
  imagesBase64?: Array<{ dataUrl: string; label: string }>
}

export interface TestConnectionResult {
  ok: boolean
  latencyMs: number
  message: string
  details?: string
  models?: string[]
}

// ==================== 本地 Markdown 文档阅读器 ====================

export interface MarkdownFileData {
  path: string
  name: string
  dir: string
  content: string
  mtimeMs: number
}

export interface MarkdownFolderEntry {
  path: string
  name: string
  relativePath: string
  mtimeMs: number
}

export interface MarkdownFolderData {
  dir: string
  name: string
  files: MarkdownFolderEntry[]
}

export type ReaderHighlightColor = 'yellow' | 'pink' | 'cyan' | 'green'

export interface ReaderHighlight {
  id: string
  quote: string
  prefix: string
  suffix: string
  color: ReaderHighlightColor
  note: string
  createdAt: number
  updatedAt: number
}

export interface ReaderInkPoint {
  rx: number // 0..1 相对正文区宽度比例
  ry: number // 0..1 相对正文区总高度比例
}

export interface ReaderInkStroke {
  id: string
  tool: 'highlighter' | 'pen'
  color: string
  width: number
  opacity: number
  points: ReaderInkPoint[]
}

export interface ReaderAnnotationsData {
  filePath: string
  highlights: ReaderHighlight[]
  strokes: ReaderInkStroke[]
  updatedAt: number
}

export interface ReaderAiMessageInput {
  role: 'user' | 'assistant'
  content: string
  images?: Array<{ dataUrl: string; label: string }>
}

export interface ReaderAiAskPayload {
  requestId: string
  docName: string
  docContext?: string
  selection?: string
  customPrompt?: string
  messages: ReaderAiMessageInput[]
}

export interface ReaderAiStreamEvent {
  requestId: string
  type: 'start' | 'delta' | 'thinking' | 'done' | 'error'
  text?: string
  error?: string
}
