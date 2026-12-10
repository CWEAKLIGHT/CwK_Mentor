import { app, BrowserWindow, clipboard, globalShortcut, ipcMain, nativeImage, safeStorage, shell } from 'electron'
import fs from 'fs'
import path from 'path'
import type { AppSettings, MasteryLevel, SendMentorPayload, StampCategory, StudyRecord, SubjectId } from '../shared/types'
import { resolvePenButtons } from '../shared/penButton'
import { VaultStore, type CanvasStatePatch, type SecretCodec } from './vault/vaultStore'
import { MentorService } from './ai/mentorService'
import { generateCustomStampWithApi, type StampGenMessage } from './ai/stampGenerator'
import { captureScreenRegion } from './capture'
import { FloatingOverlayManager } from './overlayManager'
import { logger } from './logger'

// 防止 Windows Chromium 原生窗口遮挡检测误判透明覆层或挂起渲染
app.commandLine.appendSwitch('disable-features', 'CalculateNativeWinOcclusion')

let mainWindow: BrowserWindow | null = null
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

  // ---- 图片资源 ----
  ipcMain.handle('cwk:save-asset', (_e, dataUrl: string, prefix?: string) => {
    return vault.saveAssetDataUrl(dataUrl, prefix || 'img')
  })
  ipcMain.handle('cwk:read-asset', (_e, assetName: string) => {
    return vault.readAssetAsDataUrl(assetName)
  })

  // ---- 学习记录自动持久化（支持正交画布增量保存防覆盖） ----
  ipcMain.handle('cwk:list-records', (_e, subject?: SubjectId) => vault.listRecords(subject))
  ipcMain.handle('cwk:get-record', (_e, id: string) => vault.getRecord(id))
  ipcMain.handle('cwk:create-record', (_e, subject?: SubjectId, title?: string) => {
    return vault.createRecord(subject || 'circuits', title)
  })
  ipcMain.handle('cwk:save-record', (_e, record: StudyRecord) => vault.saveRecord(record))
  ipcMain.handle('cwk:save-canvas-state', (_e, id: string, patch: CanvasStatePatch) =>
    vault.saveCanvasState(id, patch)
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
  overlay = new FloatingOverlayManager(vault, () => mainWindow)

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

app.on('will-quit', () => {
  globalShortcut.unregisterAll()
  overlay?.destroyAll()
  vault?.stopWatcher()
  void mentor?.disconnectAcp()
  logger.info('app', 'CwK_Mentor 退出')
})

app.on('window-all-closed', () => {
  if (process.platform !== 'darwin') {
    app.quit()
  }
})
