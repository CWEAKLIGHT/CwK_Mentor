import { spawn, type ChildProcessWithoutNullStreams } from 'child_process'
import fs from 'fs'
import path from 'path'
import readline from 'readline'
import type {
  AcpConnectionStatus,
  AcpProfile,
  AppSettings,
  MentorStreamEvent,
  ProxyConfig,
  SendMentorPayload,
  StudyRecord,
  ToolEventBadge,
  VectorSearchHit
} from '../../shared/types'
import type { VaultStore } from '../vault/vaultStore'
import { logger } from '../logger'
import { buildSystemPrompt } from './prompts'

/**
 * 评估 ACP 权限请求是否安全：
 * 仅自动批准明确属于读取或编辑 vault 内部路径的请求；
 * 凡涉及 shell/命令执行、删除或外部路径，一律拒绝。
 */
export function evaluateAcpPermissionRequest(
  params: Record<string, any>,
  vaultRootDir: string
): { allow: boolean; reason: string } {
  const toolCall = params?.toolCall || {}
  const kind = String(toolCall.kind || params?.kind || '').toLowerCase()
  const title = String(toolCall.title || params?.title || '').toLowerCase()

  // 1. 一律拒绝任何命令执行 / 终端 / 删除 / 网络类危险权限
  if (
    /exec|shell|terminal|bash|cmd|powershell|run_command|delete|remove|fetch|http/.test(kind) ||
    /exec|shell|terminal|bash|powershell|rm |del |command/.test(title)
  ) {
    return { allow: false, reason: `拒绝高危工具权限: ${kind || title}` }
  }

  // 2. 校验请求涉及的所有文件路径必须严格位于 vaultRootDir 内
  const root = path.resolve(vaultRootDir)
  const isInside = (p: string): boolean => {
    const resolved = path.resolve(p)
    return resolved === root || resolved.startsWith(root + path.sep)
  }

  const candidatePaths: string[] = []
  if (Array.isArray(toolCall.locations)) {
    for (const loc of toolCall.locations) {
      if (loc && typeof loc.path === 'string' && loc.path.trim()) {
        candidatePaths.push(loc.path.trim())
      }
    }
  }
  const rawInput = toolCall.rawInput || params?.rawInput
  if (rawInput && typeof rawInput === 'object') {
    for (const key of ['path', 'filePath', 'file_path', 'target', 'cwd']) {
      if (typeof rawInput[key] === 'string' && rawInput[key].trim()) {
        candidatePaths.push(rawInput[key].trim())
      }
    }
  }

  if (candidatePaths.length === 0) {
    // 没提供路径时，仅允许明确声明为纯只读(read/search/think)且无写意图的请求
    if (kind === 'read' || kind === 'search' || kind === 'think') {
      return { allow: true, reason: `允许只读工具: ${kind}` }
    }
    return { allow: false, reason: `未声明安全路径且非只读权限: ${kind || title || 'unknown'}` }
  }

  for (const p of candidatePaths) {
    if (!isInside(p)) {
      return { allow: false, reason: `路径越界，拒绝访问记忆库外路径: ${p}` }
    }
  }

  if (kind === 'read' || kind === 'edit' || kind === 'write' || kind === 'search' || kind === '') {
    return { allow: true, reason: '允许访问记忆库内部路径' }
  }
  return { allow: false, reason: `未知工具类型默认拒绝: ${kind}` }
}

/**
 * Windows 下安全解析命令路径，避免无差别 shell: true 带来命令注入风险
 */
function resolveSpawnSpec(
  command: string,
  args: string[]
): { file: string; args: string[]; shell: boolean } {
  const trimmed = command.trim()
  if (process.platform !== 'win32') {
    return { file: trimmed, args, shell: false }
  }

  // 检查是否已经带路径且存在
  if (trimmed.includes(path.sep) || trimmed.includes('/')) {
    const ext = path.extname(trimmed).toLowerCase()
    if (ext === '.cmd' || ext === '.bat') {
      return { file: process.env.ComSpec || 'cmd.exe', args: ['/d', '/s', '/c', trimmed, ...args], shell: false }
    }
    return { file: trimmed, args, shell: false }
  }

  // 在 PATH 中查找真实可执行文件（优先 .exe，再 .cmd / .bat）
  const pathDirs = (process.env.PATH || '').split(path.delimiter).filter(Boolean)
  const hasExt = Boolean(path.extname(trimmed))
  const exts = hasExt ? [''] : ['.exe', '.cmd', '.bat']

  for (const dir of pathDirs) {
    for (const ext of exts) {
      const candidate = path.join(dir, trimmed + ext)
      if (fs.existsSync(candidate)) {
        const low = candidate.toLowerCase()
        if (low.endsWith('.cmd') || low.endsWith('.bat')) {
          return {
            file: process.env.ComSpec || 'cmd.exe',
            args: ['/d', '/s', '/c', candidate, ...args],
            shell: false
          }
        }
        return { file: candidate, args, shell: false }
      }
    }
  }

  // 未找到精确文件时仍保持 shell: false，避免 shell 元字符注入
  return { file: trimmed, args, shell: false }
}

interface JsonRpcPending {
  resolve: (value: any) => void
  reject: (err: Error) => void
}

/**
 * 标准 Agent Client Protocol (ACP) JSON-RPC 2.0 over stdio 客户端
 * 支持多 Agent Profile、能力探测（promptCapabilities.image）、流式 session/update、
 * 会话取消（session/cancel）以及受限的 vault 文件读写回调（让 ACP Agent 可查改保存历史记录）。
 */
export class AcpClientManager {
  private proc: ChildProcessWithoutNullStreams | null = null
  private rl: readline.Interface | null = null
  private nextId = 1
  private pending = new Map<number, JsonRpcPending>()
  private status: AcpConnectionStatus = {
    connected: false,
    supportsImage: false
  }
  private sessionByRecord = new Map<string, string>()
  private activeStreamListener: ((update: any) => void) | null = null
  private vault: VaultStore

  constructor(vault: VaultStore) {
    this.vault = vault
  }

  getStatus(): AcpConnectionStatus {
    return { ...this.status }
  }

  async disconnect(): Promise<void> {
    this.sessionByRecord.clear()
    this.activeStreamListener = null
    for (const [, p] of this.pending) {
      p.reject(new Error('ACP 连接已关闭'))
    }
    this.pending.clear()
    if (this.rl) {
      this.rl.close()
      this.rl = null
    }
    if (this.proc) {
      const p = this.proc
      this.proc = null
      await new Promise<void>((resolve) => {
        const done = () => resolve()
        p.once('close', done)
        setTimeout(done, 500)
        try {
          p.kill()
        } catch {
          done()
        }
      })
    }
    this.status = { connected: false, supportsImage: false }
  }

  async connect(profile: AcpProfile, proxy?: ProxyConfig): Promise<AcpConnectionStatus> {
    await this.disconnect()

    if (!profile.command.trim()) {
      this.status = { connected: false, supportsImage: false, error: 'ACP 启动命令为空' }
      return this.getStatus()
    }

    const workDir = profile.cwd.trim() || this.vault.rootDir
    const env: Record<string, string | undefined> = {
      ...process.env,
      ...(profile.env || {})
    }
    if (profile.inheritProxy && proxy?.enabled && proxy.url.trim()) {
      env.HTTP_PROXY = proxy.url.trim()
      env.HTTPS_PROXY = proxy.url.trim()
      env.http_proxy = proxy.url.trim()
      env.https_proxy = proxy.url.trim()
    }

    const spec = resolveSpawnSpec(profile.command.trim(), profile.args || [])
    const child = spawn(spec.file, spec.args, {
      cwd: workDir,
      env: env as NodeJS.ProcessEnv,
      stdio: ['pipe', 'pipe', 'pipe'],
      shell: spec.shell,
      windowsHide: true
    })

    this.proc = child

    let stderrTail = ''
    child.stderr.on('data', (buf: Buffer) => {
      stderrTail = (stderrTail + buf.toString('utf8')).slice(-800)
    })

    child.on('exit', (code) => {
      if (this.proc === child) {
        this.proc = null
        this.status = {
          connected: false,
          supportsImage: false,
          profileId: profile.id,
          profileName: profile.name,
          error: code === 0 ? undefined : `ACP 进程已退出 (code=${code})${stderrTail ? `: ${stderrTail.trim()}` : ''}`
        }
        for (const [, p] of this.pending) {
          p.reject(new Error(this.status.error || 'ACP 进程已退出'))
        }
        this.pending.clear()
      }
    })

    this.rl = readline.createInterface({ input: child.stdout })
    this.rl.on('line', (line) => this.handleIncomingLine(line))

    try {
      const initResult = await this.sendRequest('initialize', {
        protocolVersion: 1,
        clientCapabilities: {
          fs: {
            readTextFile: true,
            writeTextFile: true
          }
        },
        clientInfo: {
          name: 'CwK_Mentor',
          version: '1.0.0'
        }
      })

      const supportsImage = Boolean(initResult?.agentCapabilities?.promptCapabilities?.image)
      const agentName = initResult?.agentInfo?.name || profile.name

      this.status = {
        connected: true,
        profileId: profile.id,
        profileName: profile.name,
        agentName,
        supportsImage
      }
      return this.getStatus()
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err)
      await this.disconnect()
      this.status = {
        connected: false,
        supportsImage: false,
        profileId: profile.id,
        profileName: profile.name,
        error: `${msg}${stderrTail ? ` | ${stderrTail.trim()}` : ''}`
      }
      return this.getStatus()
    }
  }

  private sendRaw(payload: Record<string, any>): void {
    if (!this.proc || !this.proc.stdin.writable) {
      throw new Error('ACP 进程未连接')
    }
    this.proc.stdin.write(JSON.stringify(payload) + '\n')
  }

  private sendRequest(method: string, params: Record<string, any>, timeoutMs = 120_000): Promise<any> {
    const id = this.nextId++
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        if (this.pending.has(id)) {
          this.pending.delete(id)
          reject(new Error(`ACP 请求 ${method} 超时`))
        }
      }, timeoutMs)

      this.pending.set(id, {
        resolve: (v) => {
          clearTimeout(timer)
          resolve(v)
        },
        reject: (e) => {
          clearTimeout(timer)
          reject(e)
        }
      })

      try {
        this.sendRaw({ jsonrpc: '2.0', id, method, params })
      } catch (err) {
        clearTimeout(timer)
        this.pending.delete(id)
        reject(err instanceof Error ? err : new Error(String(err)))
      }
    })
  }

  private sendNotification(method: string, params: Record<string, any>): void {
    this.sendRaw({ jsonrpc: '2.0', method, params })
  }

  private handleIncomingLine(line: string): void {
    const trimmed = line.trim()
    if (!trimmed) return
    let msg: any
    try {
      msg = JSON.parse(trimmed)
    } catch {
      return
    }

    // 1. 响应我方发起的请求
    if (msg.id !== undefined && (msg.result !== undefined || msg.error !== undefined)) {
      const pending = this.pending.get(msg.id)
      if (!pending) return
      this.pending.delete(msg.id)
      if (msg.error) {
        pending.reject(new Error(msg.error.message || `ACP Error ${msg.error.code}`))
      } else {
        pending.resolve(msg.result)
      }
      return
    }

    // 2. Agent 发来的通知（主要是 session/update）
    if (msg.method === 'session/update') {
      this.activeStreamListener?.(msg.params)
      return
    }

    // 3. Agent 发起的双向工具/权限请求
    if (msg.id !== undefined && msg.method) {
      void this.handleAgentRequest(msg.id, msg.method, msg.params || {})
    }
  }

  private isInsideVault(targetPath: string): boolean {
    const resolved = path.resolve(targetPath)
    const root = path.resolve(this.vault.rootDir)
    return resolved === root || resolved.startsWith(root + path.sep)
  }

  private async handleAgentRequest(id: number | string, method: string, params: Record<string, any>): Promise<void> {
    try {
      if (method === 'fs/read_text_file') {
        const filePath = path.resolve(String(params.path || ''))
        if (!this.isInsideVault(filePath)) {
          throw new Error('仅允许读取 CwK_Mentor 记忆库目录内的文件')
        }
        const content = fs.readFileSync(filePath, 'utf8')
        this.sendRaw({ jsonrpc: '2.0', id, result: { content } })
        return
      }

      if (method === 'fs/write_text_file') {
        const filePath = path.resolve(String(params.path || ''))
        if (!this.isInsideVault(filePath)) {
          throw new Error('仅允许修改 CwK_Mentor 记忆库目录内的笔记文件')
        }
        fs.mkdirSync(path.dirname(filePath), { recursive: true })
        fs.writeFileSync(filePath, String(params.content ?? ''), 'utf8')
        // 如果修改的是 notes/<id>.md，立刻同步回数据库并重算向量
        if (filePath.startsWith(path.resolve(this.vault.notesDir) + path.sep) && filePath.endsWith('.md')) {
          const recId = path.basename(filePath, '.md')
          this.vault.syncFromMirrorFile(recId)
          void this.vault.indexRecordEmbedding(recId).catch(() => {})
        }
        this.sendRaw({ jsonrpc: '2.0', id, result: {} })
        return
      }

      if (method === 'session/request_permission') {
        const verdict = evaluateAcpPermissionRequest(params, this.vault.rootDir)
        const options = Array.isArray(params.options) ? params.options : []
        if (verdict.allow) {
          const allowOpt = options.find((o: any) => o.kind === 'allow_once' || o.kind === 'allow_always')
          logger.info('AcpEngine', `权限已放行: ${verdict.reason}`)
          this.sendRaw({
            jsonrpc: '2.0',
            id,
            result: {
              outcome: allowOpt ? { outcome: 'selected', optionId: allowOpt.optionId } : { outcome: 'cancelled' }
            }
          })
        } else {
          const rejectOpt = options.find((o: any) => o.kind === 'reject_once' || o.kind === 'reject_always')
          logger.warn('AcpEngine', `安全拦截 ACP 权限请求: ${verdict.reason}`)
          this.sendRaw({
            jsonrpc: '2.0',
            id,
            result: {
              outcome: rejectOpt ? { outcome: 'selected', optionId: rejectOpt.optionId } : { outcome: 'cancelled' }
            }
          })
        }
        return
      }

      this.sendRaw({
        jsonrpc: '2.0',
        id,
        error: { code: -32601, message: `Unsupported client method: ${method}` }
      })
    } catch (err) {
      this.sendRaw({
        jsonrpc: '2.0',
        id,
        error: { code: -32000, message: err instanceof Error ? err.message : String(err) }
      })
    }
  }

  async ensureConnected(settings: AppSettings): Promise<AcpConnectionStatus> {
    const profile =
      settings.acp.profiles.find((p) => p.id === settings.acp.activeProfileId) ||
      settings.acp.profiles[0]
    if (!profile) {
      throw new Error('未配置 ACP Agent Profile')
    }
    if (this.status.connected && this.status.profileId === profile.id && this.proc) {
      return this.getStatus()
    }
    const st = await this.connect(profile, settings.acp.proxy)
    if (!st.connected) {
      throw new Error(st.error || '无法连接 ACP Agent')
    }
    return st
  }

  async cancelRecordSession(recordId: string): Promise<void> {
    const sessionId = this.sessionByRecord.get(recordId)
    if (!sessionId || !this.proc) return
    try {
      this.sendNotification('session/cancel', { sessionId })
    } catch {
      // ignore
    }
  }

  async runPromptTurn(params: {
    settings: AppSettings
    record: StudyRecord
    payload: SendMentorPayload
    ragHits: VectorSearchHit[]
    signal: AbortSignal
    emit: (event: MentorStreamEvent) => void
  }): Promise<{ content: string; thinking: string; toolEvents: ToolEventBadge[] }> {
    const { settings, record, payload, ragHits, signal, emit } = params
    await this.ensureConnected(settings)

    let sessionId = this.sessionByRecord.get(record.id)
    if (!sessionId) {
      const res = await this.sendRequest('session/new', {
        cwd: this.vault.rootDir,
        mcpServers: []
      })
      sessionId = res?.sessionId
      if (!sessionId) throw new Error('ACP session/new 未返回 sessionId')
      this.sessionByRecord.set(record.id, sessionId)
    }

    const systemContext = buildSystemPrompt(record, payload.mode, settings.customSystemPrompt, ragHits, {
      memoryToolsEnabled: false,
      vaultNotesDir: this.vault.notesDir,
      subjects: settings.subjects
    })

    const contentBlocks: Array<Record<string, any>> = [
      {
        type: 'text',
        text: `${systemContext}\n\n---\n学生本轮提问：\n${payload.userText}`
      }
    ]

    const images = payload.imagesBase64 || []
    for (let i = 0; i < images.length; i++) {
      const img = images[i]
      const m = img.dataUrl.match(/^data:(image\/[a-zA-Z0-9.+-]+);base64,(.+)$/)
      if (!m) continue
      const savedName = this.vault.saveAssetDataUrl(img.dataUrl, 'acp_turn')
      const savedPath = this.vault.getAssetPath(savedName)

      if (this.status.supportsImage) {
        contentBlocks.push({
          type: 'image',
          mimeType: m[1],
          data: m[2],
          uri: `file:///${savedPath.replace(/\\/g, '/')}`
        })
      } else {
        contentBlocks.push({
          type: 'text',
          text: `[附图 ${i + 1} (${img.label}) 已保存至本地路径：${savedPath}]`
        })
      }
    }

    let fullContent = ''
    let fullThinking = ''
    const toolEvents: ToolEventBadge[] = []

    const onAbort = () => {
      void this.cancelRecordSession(record.id)
    }
    signal.addEventListener('abort', onAbort, { once: true })

    this.activeStreamListener = (updateParams: any) => {
      const update = updateParams?.update || updateParams
      if (!update) return
      const kind = update.sessionUpdate || update.type

      if (kind === 'agent_message_chunk' || kind === 'agent_message') {
        const text = update.content?.text ?? update.text ?? ''
        if (text) {
          fullContent += text
          emit({
            requestId: payload.requestId,
            recordId: payload.recordId,
            type: 'delta',
            text
          })
        }
      } else if (kind === 'agent_thought_chunk') {
        const text = update.content?.text ?? update.text ?? ''
        if (text) {
          fullThinking += text
          emit({
            requestId: payload.requestId,
            recordId: payload.recordId,
            type: 'thinking',
            text
          })
        }
      } else if (kind === 'tool_call' || kind === 'tool_call_update') {
        const badge: ToolEventBadge = {
          id: String(update.toolCallId || `acp_${Date.now()}`),
          toolName: String(update.title || update.name || 'ACP Tool'),
          summary: String(update.title || update.status || 'ACP 工具执行中'),
          status: update.status === 'failed' ? 'error' : update.status === 'completed' ? 'done' : 'running'
        }
        const existingIdx = toolEvents.findIndex((t) => t.id === badge.id)
        if (existingIdx >= 0) toolEvents[existingIdx] = badge
        else toolEvents.push(badge)
        emit({
          requestId: payload.requestId,
          recordId: payload.recordId,
          type: badge.status === 'running' ? 'tool_start' : 'tool_end',
          toolEvent: badge
        })
      }
    }

    try {
      await this.sendRequest('session/prompt', {
        sessionId,
        prompt: contentBlocks
      })
    } finally {
      this.activeStreamListener = null
      signal.removeEventListener('abort', onAbort)
    }

    return { content: fullContent, thinking: fullThinking, toolEvents }
  }
}
