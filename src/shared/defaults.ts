import { DEFAULT_SUBJECTS, type AppSettings, type StudyRecord, type SubjectId } from './types'

export function createDefaultSettings(): AppSettings {
  return {
    activeEngine: 'api',
    api: {
      baseUrl: 'https://api.openai.com/v1',
      apiKey: '',
      model: 'gpt-4o',
      temperature: 0.3,
      maxTokens: 16384,
      proxy: {
        enabled: false,
        url: 'http://127.0.0.1:7897'
      },
      enableMemoryTools: true,
      autoRagRecall: true
    },
    acp: {
      activeProfileId: 'gemini-acp',
      profiles: [
        {
          id: 'gemini-acp',
          name: 'Gemini CLI (ACP)',
          command: 'gemini',
          args: ['--acp'],
          cwd: '',
          env: {},
          inheritProxy: true
        },
        {
          id: 'claude-acp',
          name: 'Claude Code (ACP)',
          command: 'claude-code-acp',
          args: [],
          cwd: '',
          env: {},
          inheritProxy: true
        },
        {
          id: 'opencode-acp',
          name: 'OpenCode (ACP)',
          command: 'opencode',
          args: ['acp'],
          cwd: '',
          env: {},
          inheritProxy: true
        },
        {
          id: 'custom-acp',
          name: '自定义 ACP Agent',
          command: '',
          args: [],
          cwd: '',
          env: {},
          inheritProxy: false
        }
      ],
      proxy: {
        enabled: false,
        url: 'http://127.0.0.1:7897'
      }
    },
    embedding: {
      enabled: false,
      reuseApiAuth: true,
      baseUrl: 'https://api.openai.com/v1',
      apiKey: '',
      model: 'text-embedding-3-small',
      useProxy: true,
      topK: 4
    },
    canvas: {
      theme: 'paper',
      grid: 'dot',
      smoothing: 0.45,
      pressureSensitivity: 0.9,
      sideButtonAction: 'eraser',
      penButtons: {
        rightButton: 'eraser',
        eraserButton: 'pan',
        middleButton: 'pan'
      },
      captureShortcut: 'Alt+S',
      floatBallShortcut: 'Alt+M',
      fontSize: 14,
      mentorWidth: 430,
      cursorPreset: 'dot',
      cursorSize: 8
    },
    subjects: DEFAULT_SUBJECTS.map((s) => ({ ...s })),
    customSystemPrompt: ''
  }
}

export function createEmptyRecord(
  id: string,
  subject: SubjectId = 'circuits',
  title?: string
): StudyRecord {
  const now = Date.now()
  return {
    id,
    title: title || `未命名演算 ${new Date(now).toLocaleTimeString('zh-CN', { hour: '2-digit', minute: '2-digit' })}`,
    subject,
    tags: [],
    pitfalls: [],
    summary: '',
    problemText: '',
    problemImages: [],
    strokes: [],
    stamps: [],
    pinnedCards: [],
    canvasImages: [],
    activeDraftVersion: 1,
    draftVersionCount: 1,
    mastery: 'unseen',
    review: {
      repetitions: 0,
      intervalDays: 0,
      easeFactor: 2.5,
      dueAt: now
    },
    messages: [],
    createdAt: now,
    updatedAt: now
  }
}
