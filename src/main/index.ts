import { app, BrowserWindow, clipboard, dialog, globalShortcut, ipcMain, nativeImage, safeStorage, shell } from 'electron'
import crypto from 'crypto'
import fs from 'fs'
import path from 'path'
import type {
  AppSettings,
  MarkdownFileData,
  MarkdownFolderData,
  MarkdownFolderEntry,
  MasteryLevel,
  ReaderAiAskPayload,
  ReaderAnnotationsData,
  SendMentorPayload,
  StampCategory,
  StudyRecord,
  SubjectId
} from '../shared/types'
import { resolvePenButtons } from '../shared/penButton'
import { atomicWriteFileSync, VaultStore, type CanvasStatePatch, type SecretCodec } from './vault/vaultStore'
import { MentorService } from './ai/mentorService'
import { generateCustomStampWithApi, type StampGenMessage } from './ai/stampGenerator'
import { captureScreenRegion } from './capture'
import { FloatingOverlayManager } from './overlayManager'
import { logger } from './logger'

// 防止 Windows Chromium 原生窗口遮挡检测误判透明覆层或挂起渲染
app.commandLine.appendSwitch('disable-features', 'CalculateNativeWinOcclusion')

let mainWindow: BrowserWindow | null = null
let imageViewerWin: BrowserWindow | null = null
let vault: VaultStore
let mentor: MentorService
let overlay: FloatingOverlayManager
let registeredShortcut: string | null = null
let registeredFloatShortcut: string | null = null
let isQuittingAfterFlush = false

const electronSecretCodec: SecretCodec = {
  encrypt(plain: string): string {
    if (!plain) return ''
    if (plain.startsWith('enc:')) return plain
    try {
      if (safeStorage.isEncryptionAvailable()) {
        return 'enc:' + safeStorage.encryptString(plain).toString('base64')
      }
      logger.warn('safeStorage', '系统加密不可用，API Key 以原样保存')
    } catch (err) {
      logger.error('safeStorage', '加密 API Key 失败', err)
    }
    return plain
  },
  decrypt(stored: string): { value: string; failed?: boolean } {
    if (!stored) return { value: '' }
    if (!stored.startsWith('enc:')) return { value: stored }
    try {
      if (safeStorage.isEncryptionAvailable()) {
        return { value: safeStorage.decryptString(Buffer.from(stored.slice(4), 'base64')) }
      }
      return { value: '', failed: true }
    } catch (err) {
      logger.error('safeStorage', '解密 API Key 失败', err)
      return { value: '', failed: true }
    }
  }
}

function resolveAppIconPath(): string | undefined {
  const candidates = [
    path.join(app.getAppPath(), 'build', 'icon.png'),
    path.join(process.resourcesPath || '', 'build', 'icon.png'),
    path.join(__dirname, '../../build/icon.png')
  ]
  return candidates.find((p) => fs.existsSync(p))
}

function resolveVaultRoot(): string {
  // 支持真便携模式：若便携 EXE 同目录存在 CwK_Mentor_Vault 或 portable.flag，则数据跟随 EXE 目录
  const portableDir = process.env.PORTABLE_EXECUTABLE_DIR
  if (portableDir) {
    const sideVault = path.join(portableDir, 'CwK_Mentor_Vault')
    const flagFile = path.join(portableDir, 'portable.flag')
    if (fs.existsSync(sideVault) || fs.existsSync(flagFile)) {
      return sideVault
    }
  }
  return path.join(app.getPath('userData'), 'CwK_Mentor_Vault')
}

function notifyShortcutConflict(label: string, accel: string): void {
  const msg = `全局快捷键「${accel}」（${label}）注册失败，可能已被 QQ/微信/输入法占用，请在设置中修改`
  logger.warn('shortcut', msg)
  if (mainWindow && !mainWindow.isDestroyed()) {
    mainWindow.webContents.send('cwk:shortcut-warning', msg)
  }
}

function registerCaptureShortcut(shortcut: string): boolean {
  if (registeredShortcut) {
    try {
      globalShortcut.unregister(registeredShortcut)
    } catch {
      // ignore
    }
    registeredShortcut = null
  }
  const accel = shortcut.trim()
  if (!accel) return false
  try {
    const ok = globalShortcut.register(accel, async () => {
      const dataUrl = await captureScreenRegion(mainWindow)
      if (dataUrl && mainWindow && !mainWindow.isDestroyed()) {
        mainWindow.webContents.send('cwk:captured-image', dataUrl)
      }
    })
    if (ok) registeredShortcut = accel
    else notifyShortcutConflict('区域截屏', accel)
    return ok
  } catch (err) {
    logger.warn('shortcut', `注册截屏快捷键异常: ${accel}`, err)
    notifyShortcutConflict('区域截屏', accel)
    return false
  }
}

function registerFloatBallShortcut(shortcut: string): boolean {
  if (registeredFloatShortcut) {
    try {
      globalShortcut.unregister(registeredFloatShortcut)
    } catch {
      // ignore
    }
    registeredFloatShortcut = null
  }
  const accel = shortcut.trim()
  if (!accel) return false
  try {
    const ok = globalShortcut.register(accel, () => {
      overlay?.toggleFloatingMode()
    })
    if (ok) registeredFloatShortcut = accel
    else notifyShortcutConflict('悬浮球切换', accel)
    return ok
  } catch (err) {
    logger.warn('shortcut', `注册悬浮球快捷键异常: ${accel}`, err)
    notifyShortcutConflict('悬浮球切换', accel)
    return false
  }
}

function createWindow(): void {
  const iconPath = resolveAppIconPath()
  mainWindow = new BrowserWindow({
    width: 1380,
    height: 880,
    minWidth: 960,
    minHeight: 640,
    title: 'CwK_Mentor',
    icon: iconPath,
    backgroundColor: '#f8f6f1',
    titleBarStyle: 'hidden',
    titleBarOverlay: {
      color: '#00000000',
      symbolColor: '#64748b',
      height: 36
    },
    webPreferences: {
      preload: path.join(__dirname, '../preload/index.js'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: false
    }
  })

  // 禁止 Chromium 整页缩放，确保 Ctrl+滚轮 100% 只缩放画布
  mainWindow.webContents.on('did-finish-load', () => {
    void mainWindow?.webContents.setVisualZoomLevelLimits(1, 1)
  })

  // 安全拦截：绝不允许点击 AI 回答中的链接把本地应用窗口导航走
  mainWindow.webContents.on('will-navigate', (event, targetUrl) => {
    const devUrl = process.env.ELECTRON_RENDERER_URL
    if (devUrl && targetUrl.startsWith(devUrl)) return
    if (targetUrl.startsWith('file://')) return
    event.preventDefault()
    if (/^https?:\/\//i.test(targetUrl)) {
      void shell.openExternal(targetUrl)
    }
  })

  mainWindow.webContents.setWindowOpenHandler(({ url }) => {
    if (/^https?:\/\//i.test(url)) {
      void shell.openExternal(url)
    }
    return { action: 'deny' }
  })

  // 关闭前先通知渲染进程同步 flush 未落盘的防抖画布笔迹（P0-3）
  mainWindow.on('close', (event) => {
    if (isQuittingAfterFlush) return
    if (!mainWindow || mainWindow.isDestroyed()) return
    event.preventDefault()
    isQuittingAfterFlush = true

    const finishClose = () => {
      if (mainWindow && !mainWindow.isDestroyed()) {
        mainWindow.destroy()
      }
    }

    const timer = setTimeout(() => {
      logger.warn('main', '关闭前 flush 超时，直接关闭窗口')
      ipcMain.removeListener('cwk:flush-done', onFlushDone)
      finishClose()
    }, 800)

    const onFlushDone = () => {
      clearTimeout(timer)
      finishClose()
    }

    ipcMain.once('cwk:flush-done', onFlushDone)
    try {
      mainWindow.webContents.send('cwk:flush-before-quit')
    } catch {
      clearTimeout(timer)
      ipcMain.removeListener('cwk:flush-done', onFlushDone)
      finishClose()
    }
  })

  if (process.env.ELECTRON_RENDERER_URL) {
    void mainWindow.loadURL(process.env.ELECTRON_RENDERER_URL)
  } else {
    void mainWindow.loadFile(path.join(__dirname, '../renderer/index.html'))
  }

  mainWindow.on('closed', () => {
    mainWindow = null
  })
}

function registerIpcHandlers(): void {
  // ---- 设置与窗口 ----
  ipcMain.handle('cwk:get-settings', () => vault.getSettings())
  ipcMain.handle('cwk:save-settings', (_e, settings: AppSettings) => {
    const saved = vault.saveSettings(settings)
    registerCaptureShortcut(saved.canvas.captureShortcut)
    registerFloatBallShortcut(saved.canvas.floatBallShortcut || 'Alt+M')
    overlay.updatePenButtons(resolvePenButtons(saved.canvas))
    return saved
  })
  ipcMain.handle('cwk:toggle-float-ball', () => {
    overlay.toggleFloatingMode()
    return true
  })
  ipcMain.handle('cwk:set-overlay-subject', (_e, subjectId: SubjectId, subjectName: string) => {
    overlay.setCurrentSubject(subjectId, subjectName)
    return true
  })

  // ---- 分科图库 ----
  ipcMain.handle('cwk:list-gallery', (_e, subject: SubjectId) => vault.listGallery(subject))
  ipcMain.handle('cwk:add-gallery', (_e, subject: SubjectId, dataUrl: string, caption?: string) =>
    vault.addGalleryItem(subject, dataUrl, caption)
  )
  ipcMain.handle('cwk:delete-gallery', (_e, id: string) => vault.deleteGalleryItem(id))

  // ---- 自定义矢量图元库 & AI 搓图元 ----
  ipcMain.handle('cwk:list-custom-stamps', (_e, category?: StampCategory) =>
    vault.listCustomStamps(category)
  )
  ipcMain.handle(
    'cwk:save-custom-stamp',
    (_e, input: { id?: string; name: string; category: StampCategory; svg: string }) =>
      vault.saveCustomStamp(input)
  )
  ipcMain.handle('cwk:delete-custom-stamp', (_e, id: string) => vault.deleteCustomStamp(id))
  ipcMain.handle(
    'cwk:generate-custom-stamp',
    (_e, category: StampCategory, history: StampGenMessage[], prompt: string) =>
      generateCustomStampWithApi(vault.getSettings(), category, history, prompt)
  )

  // ---- 每日学习热力图活动统计 ----
  ipcMain.handle('cwk:get-activity-calendar', () => vault.getActivityCalendar())

  ipcMain.handle('cwk:set-always-on-top', (_e, flag: boolean) => {
    if (mainWindow && !mainWindow.isDestroyed()) {
      mainWindow.setAlwaysOnTop(flag, 'floating')
      return mainWindow.isAlwaysOnTop()
    }
    return false
  })
  ipcMain.handle('cwk:get-vault-path', () => vault.rootDir)
  ipcMain.handle('cwk:open-vault-folder', async () => {
    await shell.openPath(vault.rootDir)
    return true
  })

  // ---- 本地 Markdown 文档阅读器 ----
  const isMarkdownFile = (filePath: string): boolean => {
    const ext = path.extname(filePath).toLowerCase()
    return ext === '.md' || ext === '.markdown' || ext === '.mdx' || ext === '.txt'
  }

  const readMarkdownFileSafe = (filePath: string): MarkdownFileData | null => {
    try {
      const resolved = path.resolve(filePath)
      if (!fs.existsSync(resolved)) return null
      const stat = fs.statSync(resolved)
      if (!stat.isFile()) return null
      // 防止误选超大非文本文件把渲染进程撑卡（上限 10 MB）
      if (stat.size > 10 * 1024 * 1024) {
        throw new Error('文档体积超过 10MB，暂不支持直接预览')
      }
      const content = fs.readFileSync(resolved, 'utf8')
      return {
        path: resolved,
        name: path.basename(resolved),
        dir: path.dirname(resolved),
        content,
        mtimeMs: stat.mtimeMs
      }
    } catch (err) {
      logger.warn('markdown-reader', `读取 Markdown 文件失败: ${filePath}`, err)
      return null
    }
  }

  const scanMarkdownFolder = (dirPath: string): MarkdownFolderData | null => {
    try {
      const resolvedDir = path.resolve(dirPath)
      if (!fs.existsSync(resolvedDir) || !fs.statSync(resolvedDir).isDirectory()) return null
      const files: MarkdownFolderEntry[] = []
      const SKIP_DIRS = new Set(['node_modules', '.git', '.obsidian', 'dist', 'out', 'build', '.venv'])

      const walk = (curDir: string, depth: number): void => {
        if (depth > 3 || files.length >= 250) return
        let entries: fs.Dirent[]
        try {
          entries = fs.readdirSync(curDir, { withFileTypes: true })
        } catch {
          return
        }
        for (const ent of entries) {
          if (files.length >= 250) break
          if (ent.name.startsWith('.') && ent.isDirectory()) continue
          const full = path.join(curDir, ent.name)
          if (ent.isDirectory()) {
            if (!SKIP_DIRS.has(ent.name)) {
              walk(full, depth + 1)
            }
          } else if (ent.isFile() && isMarkdownFile(ent.name)) {
            try {
              const st = fs.statSync(full)
              files.push({
                path: full,
                name: ent.name,
                relativePath: path.relative(resolvedDir, full).replace(/\\/g, '/'),
                mtimeMs: st.mtimeMs
              })
            } catch {
              // ignore unreadable file
            }
          }
        }
      }

      walk(resolvedDir, 0)
      files.sort((a, b) => b.mtimeMs - a.mtimeMs)
      return {
        dir: resolvedDir,
        name: path.basename(resolvedDir) || resolvedDir,
        files
      }
    } catch (err) {
      logger.warn('markdown-reader', `扫描文件夹失败: ${dirPath}`, err)
      return null
    }
  }

  ipcMain.handle('cwk:pick-markdown-file', async () => {
    const res = await dialog.showOpenDialog(mainWindow || undefined!, {
      title: '打开 Markdown 文档',
      properties: ['openFile'],
      filters: [
        { name: 'Markdown 文档', extensions: ['md', 'markdown', 'mdx', 'txt'] },
        { name: '所有文件', extensions: ['*'] }
      ]
    })
    if (res.canceled || !res.filePaths[0]) return null
    return readMarkdownFileSafe(res.filePaths[0])
  })

  ipcMain.handle('cwk:pick-markdown-folder', async () => {
    const res = await dialog.showOpenDialog(mainWindow || undefined!, {
      title: '选择笔记文件夹（像 Obsidian 一样浏览 .md 文档）',
      properties: ['openDirectory']
    })
    if (res.canceled || !res.filePaths[0]) return null
    return scanMarkdownFolder(res.filePaths[0])
  })

  ipcMain.handle('cwk:read-markdown-file', (_e, filePath: string) => {
    if (!filePath || typeof filePath !== 'string') return null
    return readMarkdownFileSafe(filePath)
  })

  ipcMain.handle('cwk:list-markdown-folder', (_e, dirPath: string) => {
    if (!dirPath || typeof dirPath !== 'string') return null
    return scanMarkdownFolder(dirPath)
  })

  ipcMain.handle('cwk:show-file-in-folder', (_e, filePath: string) => {
    if (!filePath || typeof filePath !== 'string') return false
    shell.showItemInFolder(filePath)
    return true
  })

  // ---- 阅读器荧光笔/批注/手绘标注持久化（存在 Vault/reader_annotations 下） ----
  const getAnnotationFilePath = (docPath: string): string => {
    const key = crypto
      .createHash('sha1')
      .update(path.resolve(docPath).toLowerCase())
      .digest('hex')
    return path.join(vault.rootDir, 'reader_annotations', `${key}.json`)
  }

  ipcMain.handle('cwk:load-reader-annotations', (_e, docPath: string): ReaderAnnotationsData | null => {
    if (!docPath || typeof docPath !== 'string') return null
    const full = getAnnotationFilePath(docPath)
    if (!fs.existsSync(full)) {
      return { filePath: docPath, highlights: [], strokes: [], updatedAt: 0 }
    }
    try {
      const parsed = JSON.parse(fs.readFileSync(full, 'utf8')) as ReaderAnnotationsData
      return {
        filePath: docPath,
        highlights: Array.isArray(parsed.highlights) ? parsed.highlights : [],
        strokes: Array.isArray(parsed.strokes) ? parsed.strokes : [],
        updatedAt: typeof parsed.updatedAt === 'number' ? parsed.updatedAt : Date.now()
      }
    } catch (err) {
      logger.warn('markdown-reader', `读取文档标注失败: ${docPath}`, err)
      return { filePath: docPath, highlights: [], strokes: [], updatedAt: 0 }
    }
  })

  ipcMain.handle('cwk:save-reader-annotations', (_e, data: ReaderAnnotationsData): boolean => {
    if (!data?.filePath || typeof data.filePath !== 'string') return false
    try {
      const full = getAnnotationFilePath(data.filePath)
      const payload: ReaderAnnotationsData = {
        filePath: data.filePath,
        highlights: Array.isArray(data.highlights) ? data.highlights : [],
        strokes: Array.isArray(data.strokes) ? data.strokes : [],
        updatedAt: Date.now()
      }
      atomicWriteFileSync(full, JSON.stringify(payload, null, 2))
      return true
    } catch (err) {
      logger.warn('markdown-reader', `保存文档标注失败: ${data.filePath}`, err)
      return false
    }
  })

  // ---- 阅读器悬浮窗独立 AI 问答流 & 窗口局部截图（用于框选手写+原文问导师） ----
  ipcMain.handle(
    'cwk:capture-window-rect',
    async (_e, rect: { x: number; y: number; width: number; height: number }) => {
      if (!mainWindow || mainWindow.isDestroyed()) return null
      const x = Math.max(0, Math.round(rect.x))
      const y = Math.max(0, Math.round(rect.y))
      const width = Math.max(10, Math.round(rect.width))
      const height = Math.max(10, Math.round(rect.height))
      try {
        const img = await mainWindow.webContents.capturePage({ x, y, width, height })
        if (img.isEmpty()) return null
        return img.toDataURL()
      } catch (err) {
        logger.warn('markdown-reader', '截取阅读器局部画面失败', err)
        return null
      }
    }
  )

  ipcMain.handle('cwk:reader-ai-ask', async (event, payload: ReaderAiAskPayload) => {
    void mentor.askReaderAi(payload, (streamEvent) => {
      if (!event.sender.isDestroyed()) {
        event.sender.send('cwk:reader-ai-stream', streamEvent)
      }
    })
    return { accepted: true }
  })

  ipcMain.handle('cwk:reader-ai-stop', (_e, requestId: string) => {
    mentor.stopRequest(requestId)
    return true
  })

  // ---- 截屏与剪贴板 ----
  ipcMain.handle('cwk:trigger-capture', async () => captureScreenRegion(mainWindow))
  ipcMain.handle('cwk:copy-image-dataurl', (_e, dataUrl: string) => {
    const img = nativeImage.createFromDataURL(dataUrl)
    clipboard.writeImage(img)
    return true
  })
  ipcMain.handle('cwk:read-clipboard-image', () => {
    const img = clipboard.readImage()
    if (img.isEmpty()) return null
    return img.toDataURL()
  })

  // ---- 图片资源与独立悬浮看图窗口 ----
  ipcMain.handle('cwk:save-asset', (_e, dataUrl: string, prefix?: string) => {
    return vault.saveAssetDataUrl(dataUrl, prefix || 'img')
  })
  ipcMain.handle('cwk:read-asset', (_e, assetName: string) => {
    return vault.readAssetAsDataUrl(assetName)
  })
  ipcMain.handle(
    'cwk:open-image-viewer',
    (_e, payload: { title?: string; images: Array<{ src: string; label?: string }> }) => {
      const resolved: Array<{ dataUrl: string; label: string }> = []
      for (const item of payload?.images || []) {
        if (!item?.src) continue
        const dataUrl = item.src.startsWith('data:')
          ? item.src
          : vault.readAssetAsDataUrl(item.src)
        if (dataUrl) {
          resolved.push({ dataUrl, label: item.label || '提问附图' })
        }
      }
      if (resolved.length === 0) return false
      openFloatingImageViewer(payload?.title || '提问附图 · 悬浮对照窗', resolved)
      return true
    }
  )

  // ---- 学习记录自动持久化（支持正交画布增量保存防覆盖） ----
  ipcMain.handle('cwk:list-records', (_e, subject?: SubjectId) => vault.listRecords(subject))
  ipcMain.handle('cwk:get-record', (_e, id: string) => vault.getRecord(id))
  ipcMain.handle('cwk:create-record', (_e, subject?: SubjectId, title?: string) => {
    return vault.createRecord(subject || 'circuits', title)
  })
  ipcMain.handle('cwk:save-record', (_e, record: StudyRecord) => vault.saveRecord(record))
  ipcMain.handle(
    'cwk:save-canvas-state',
    (_e, id: string, patch: CanvasStatePatch, options?: { immediateFlush?: boolean }) =>
      vault.saveCanvasStateAsync(id, patch, options)
  )
  ipcMain.handle(
    'cwk:patch-record',
    (
      _e,
      id: string,
      patch: Partial<{
        title: string
        subject: SubjectId
        tags: string[]
        pitfalls: string[]
        summary: string
        problemText: string
        mastery: MasteryLevel
      }>
    ) => {
      const updated = vault.patchRecord(id, patch)
      if (updated) {
        void vault.indexRecordEmbedding(id).catch((err) => logger.warn('vault', '向量更新失败', err))
      }
      return updated
    }
  )
  ipcMain.handle('cwk:delete-record', (_e, id: string) => vault.deleteRecord(id))

  // ---- 向量模型 API 与语义检索 ----
  ipcMain.handle(
    'cwk:semantic-search',
    (_e, query: string, options?: { subject?: SubjectId; topK?: number; excludeRecordId?: string }) => {
      return vault.semanticSearch(query, options)
    }
  )
  ipcMain.handle('cwk:index-record', (_e, recordId: string, force?: boolean) => {
    return vault.indexRecordEmbedding(recordId, Boolean(force))
  })
  ipcMain.handle('cwk:reindex-all', () => vault.reindexAllEmbeddings())
  ipcMain.handle('cwk:test-embedding', (_e, settings?: AppSettings) => mentor.testEmbedding(settings))

  // ---- 双引擎 AI 导师（API + ACP + 本地代理） ----
  ipcMain.handle('cwk:test-api', (_e, settings?: AppSettings) => mentor.testApi(settings))
  ipcMain.handle('cwk:fetch-models', (_e, settings?: AppSettings, target?: 'api' | 'embedding') =>
    mentor.fetchModels(settings, target || 'api')
  )
  ipcMain.handle('cwk:acp-status', () => mentor.getAcpStatus())
  ipcMain.handle('cwk:acp-connect', (_e, profileId?: string) => mentor.connectAcp(profileId))
  ipcMain.handle('cwk:acp-disconnect', () => mentor.disconnectAcp())

  ipcMain.handle('cwk:mentor-send', async (event, payload: SendMentorPayload) => {
    void mentor.sendMessage(payload, (streamEvent) => {
      if (!event.sender.isDestroyed()) {
        event.sender.send('cwk:mentor-stream', streamEvent)
      }
    })
    return { accepted: true }
  })
  ipcMain.handle('cwk:mentor-stop', (_e, requestId: string, recordId?: string) => {
    mentor.stopRequest(requestId, recordId)
    return true
  })

  // ---- 对话管理：压缩 / 单删&批删 / 清空 / 清理无效内容 / 单句重新生成 ----
  ipcMain.handle('cwk:mentor-compact', (_e, recordId: string) =>
    mentor.compactConversation(recordId)
  )
  ipcMain.handle('cwk:mentor-cleanup-invalid', (_e, recordId: string) =>
    mentor.cleanupInvalidMessages(recordId)
  )
  ipcMain.handle('cwk:mentor-delete-messages', (_e, recordId: string, messageIds: string[]) => {
    const saved = vault.deleteRecordMessages(recordId, messageIds)
    if (saved) void vault.indexRecordEmbedding(recordId, true).catch(() => {})
    return saved
  })
  ipcMain.handle('cwk:mentor-clear-messages', (_e, recordId: string) => {
    const saved = vault.clearRecordMessages(recordId)
    if (saved) void vault.indexRecordEmbedding(recordId, true).catch(() => {})
    return saved
  })
  ipcMain.handle(
    'cwk:mentor-regenerate',
    async (event, params: { requestId: string; recordId: string; targetMessageId: string }) => {
      void mentor.regenerateMessage(params, (streamEvent) => {
        if (!event.sender.isDestroyed()) {
          event.sender.send('cwk:mentor-stream', streamEvent)
        }
      })
      return { accepted: true }
    }
  )
}

process.on('uncaughtException', (err) => {
  logger.error('process', 'uncaughtException', err)
})
process.on('unhandledRejection', (reason) => {
  logger.error('process', 'unhandledRejection', reason)
})

app.whenReady().then(() => {
  logger.init(path.join(app.getPath('userData'), 'logs'))
  logger.info('app', 'CwK_Mentor 启动')

  const vaultRoot = resolveVaultRoot()
  vault = new VaultStore(vaultRoot, electronSecretCodec)
  mentor = new MentorService(vault)
  overlay = new FloatingOverlayManager(vault, () => mainWindow, mentor)

  vault.startNoteMirrorWatcher((recordId) => {
    if (mainWindow && !mainWindow.isDestroyed()) {
      mainWindow.webContents.send('cwk:record-external-updated', recordId)
    }
  })

  registerIpcHandlers()
  createWindow()

  // 等前端首屏加载后再注册快捷键，以便冲突告警能即时送达 toast
  mainWindow?.webContents.once('did-finish-load', () => {
    const settings = vault.getSettings()
    registerCaptureShortcut(settings.canvas.captureShortcut)
    registerFloatBallShortcut(settings.canvas.floatBallShortcut || 'Alt+M')
  })

  app.on('activate', () => {
    if (BrowserWindow.getAllWindows().length === 0) createWindow()
  })
})

function openFloatingImageViewer(
  winTitle: string,
  images: Array<{ dataUrl: string; label: string }>
): void {
  const pushImages = (win: BrowserWindow) => {
    if (win.isDestroyed()) return
    win.setTitle(winTitle)
    const js = `window.__setViewerImages && window.__setViewerImages(${JSON.stringify(images)});`
    void win.webContents.executeJavaScript(js).catch(() => {})
    if (win.isMinimized()) win.restore()
    win.show()
    win.focus()
  }

  if (imageViewerWin && !imageViewerWin.isDestroyed()) {
    pushImages(imageViewerWin)
    return
  }

  const iconPath = resolveAppIconPath()
  const win = new BrowserWindow({
    width: 740,
    height: 540,
    minWidth: 340,
    minHeight: 260,
    title: winTitle,
    icon: iconPath,
    alwaysOnTop: true,
    autoHideMenuBar: true,
    backgroundColor: '#12161d',
    webPreferences: {
      nodeIntegration: false,
      contextIsolation: true,
      sandbox: true
    }
  })

  win.setAlwaysOnTop(true, 'floating')
  win.on('closed', () => {
    if (imageViewerWin === win) imageViewerWin = null
  })

  const html = `<!doctype html>
<html>
<head>
<meta charset="utf-8" />
<style>
  * { box-sizing: border-box; user-select: none; }
  html, body {
    margin: 0; padding: 0; width: 100vw; height: 100vh;
    overflow: hidden; background: #12161d; color: #e2e8f0;
    font-family: "Segoe UI Variable", "PingFang SC", "Microsoft YaHei UI", sans-serif;
    display: flex; flex-direction: column;
  }
  #toolbar {
    height: 38px; padding: 0 12px; display: flex; align-items: center; gap: 8px;
    background: #1a202c; border-bottom: 1px solid rgba(255,255,255,0.08);
    font-size: 12px; flex-shrink: 0;
  }
  .btn {
    border: 1px solid rgba(255,255,255,0.14); background: rgba(255,255,255,0.06);
    color: #e2e8f0; border-radius: 7px; padding: 3px 9px; font-size: 12px;
    cursor: pointer; transition: background 120ms ease;
  }
  .btn:hover { background: rgba(56, 189, 248, 0.22); border-color: rgba(56, 189, 248, 0.5); }
  .btn:disabled { opacity: 0.35; cursor: default; }
  #label { flex: 1; min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; opacity: 0.85; }
  #zoom-val { min-width: 44px; text-align: center; font-family: Consolas, monospace; opacity: 0.85; }
  #stage {
    flex: 1; position: relative; overflow: hidden; cursor: grab;
    display: flex; align-items: center; justify-content: center;
    background-image: radial-gradient(rgba(148,163,184,0.16) 1px, transparent 1px);
    background-size: 20px 20px;
  }
  #stage.dragging { cursor: grabbing; }
  #img {
    max-width: none; max-height: none; transform-origin: center center;
    box-shadow: 0 10px 34px rgba(0,0,0,0.45); border-radius: 6px;
    pointer-events: none; will-change: transform;
  }
  #hint {
    position: fixed; bottom: 8px; right: 12px; font-size: 11px; opacity: 0.45; pointer-events: none;
  }
</style>
</head>
<body>
  <div id="toolbar">
    <button class="btn" id="btn-prev" title="上一张 (←)">‹</button>
    <span id="counter">1 / 1</span>
    <button class="btn" id="btn-next" title="下一张 (→)">›</button>
    <span id="label">提问附图</span>
    <button class="btn" id="btn-out" title="缩小">−</button>
    <span id="zoom-val">适应</span>
    <button class="btn" id="btn-in" title="放大">+</button>
    <button class="btn" id="btn-fit" title="适应窗口大小">适应</button>
    <button class="btn" id="btn-100" title="原始 100% 尺寸">1:1</button>
  </div>
  <div id="stage">
    <img id="img" alt="提问附图" />
  </div>
  <div id="hint">滚轮/按钮缩放 · 拖拽平移 · 双击切换适应/原大 · 窗口默认置顶</div>
  <script>
    const imgEl = document.getElementById('img');
    const stage = document.getElementById('stage');
    const labelEl = document.getElementById('label');
    const counterEl = document.getElementById('counter');
    const zoomVal = document.getElementById('zoom-val');
    const btnPrev = document.getElementById('btn-prev');
    const btnNext = document.getElementById('btn-next');
    let list = [];
    let idx = 0;
    let scale = 1;
    let tx = 0, ty = 0;
    let isFit = true;

    function applyTransform() {
      imgEl.style.transform = 'translate(' + tx + 'px,' + ty + 'px) scale(' + scale + ')';
      zoomVal.textContent = Math.round(scale * 100) + '%';
    }
    function fitImage() {
      const nw = imgEl.naturalWidth || 1;
      const nh = imgEl.naturalHeight || 1;
      const sw = Math.max(100, stage.clientWidth - 28);
      const sh = Math.max(100, stage.clientHeight - 28);
      scale = Math.min(1, sw / nw, sh / nh);
      if (scale <= 0 || !isFinite(scale)) scale = 1;
      tx = 0; ty = 0; isFit = true;
      applyTransform();
    }
    function showIndex(i) {
      if (!list.length) return;
      idx = (i + list.length) % list.length;
      const cur = list[idx];
      counterEl.textContent = (idx + 1) + ' / ' + list.length;
      labelEl.textContent = cur.label || '提问附图';
      btnPrev.disabled = list.length <= 1;
      btnNext.disabled = list.length <= 1;
      imgEl.onload = fitImage;
      imgEl.src = cur.dataUrl;
    }
    window.__setViewerImages = (items) => {
      list = Array.isArray(items) ? items : [];
      showIndex(0);
    };
    btnPrev.addEventListener('click', () => showIndex(idx - 1));
    btnNext.addEventListener('click', () => showIndex(idx + 1));
    document.getElementById('btn-in').addEventListener('click', () => { isFit = false; scale = Math.min(6, scale * 1.2); applyTransform(); });
    document.getElementById('btn-out').addEventListener('click', () => { isFit = false; scale = Math.max(0.15, scale * 0.83); applyTransform(); });
    document.getElementById('btn-fit').addEventListener('click', fitImage);
    document.getElementById('btn-100').addEventListener('click', () => { isFit = false; scale = 1; tx = 0; ty = 0; applyTransform(); });

    stage.addEventListener('wheel', (e) => {
      e.preventDefault();
      isFit = false;
      const factor = e.deltaY < 0 ? 1.14 : 0.88;
      scale = Math.max(0.15, Math.min(6, scale * factor));
      applyTransform();
    }, { passive: false });

    stage.addEventListener('dblclick', () => {
      if (isFit) { isFit = false; scale = 1; tx = 0; ty = 0; applyTransform(); }
      else { fitImage(); }
    });

    let dragging = false, sx = 0, sy = 0, ox = 0, oy = 0;
    stage.addEventListener('pointerdown', (e) => {
      if (e.button !== 0) return;
      dragging = true; sx = e.clientX; sy = e.clientY; ox = tx; oy = ty;
      stage.classList.add('dragging');
      stage.setPointerCapture(e.pointerId);
    });
    stage.addEventListener('pointermove', (e) => {
      if (!dragging) return;
      tx = ox + (e.clientX - sx);
      ty = oy + (e.clientY - sy);
      applyTransform();
    });
    const endDrag = () => { dragging = false; stage.classList.remove('dragging'); };
    stage.addEventListener('pointerup', endDrag);
    stage.addEventListener('pointercancel', endDrag);
    window.addEventListener('resize', () => { if (isFit) fitImage(); });
    window.addEventListener('keydown', (e) => {
      if (e.key === 'ArrowLeft') showIndex(idx - 1);
      else if (e.key === 'ArrowRight') showIndex(idx + 1);
      else if (e.key === 'Escape') window.close();
    });
  </script>
</body>
</html>`

  imageViewerWin = win
  win.webContents.once('did-finish-load', () => pushImages(win))
  void win.loadURL(`data:text/html;charset=utf-8,${encodeURIComponent(html)}`)
}

app.on('will-quit', () => {
  globalShortcut.unregisterAll()
  overlay?.destroyAll()
  if (imageViewerWin && !imageViewerWin.isDestroyed()) {
    imageViewerWin.close()
  }
  vault?.flushAllPendingWritesSync()
  vault?.stopWatcher()
  void mentor?.disconnectAcp()
  logger.info('app', 'CwK_Mentor 退出')
})

app.on('window-all-closed', () => {
  if (process.platform !== 'darwin') {
    app.quit()
  }
})
