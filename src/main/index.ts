import { app, BrowserWindow, clipboard, globalShortcut, ipcMain, nativeImage, safeStorage, shell } from 'electron'
import path from 'path'
import type { AppSettings, MasteryLevel, SendMentorPayload, StudyRecord, SubjectId } from '../shared/types'
import { VaultStore, type SecretCodec } from './vault/vaultStore'
import { MentorService } from './ai/mentorService'
import { captureScreenRegion } from './capture'
import { FloatingOverlayManager } from './overlayManager'

let mainWindow: BrowserWindow | null = null
let vault: VaultStore
let mentor: MentorService
let overlay: FloatingOverlayManager
let registeredShortcut: string | null = null
let registeredFloatShortcut: string | null = null

const electronSecretCodec: SecretCodec = {
  encrypt(plain: string): string {
    if (!plain) return ''
    if (plain.startsWith('enc:')) return plain
    try {
      if (safeStorage.isEncryptionAvailable()) {
        return 'enc:' + safeStorage.encryptString(plain).toString('base64')
      }
    } catch {
      // fallback
    }
    return plain
  },
  decrypt(stored: string): string {
    if (!stored) return ''
    if (!stored.startsWith('enc:')) return stored
    try {
      if (safeStorage.isEncryptionAvailable()) {
        return safeStorage.decryptString(Buffer.from(stored.slice(4), 'base64'))
      }
    } catch {
      return ''
    }
    return ''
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
    return ok
  } catch {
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
    return ok
  } catch {
    return false
  }
}

function createWindow(): void {
  mainWindow = new BrowserWindow({
    width: 1380,
    height: 880,
    minWidth: 960,
    minHeight: 640,
    title: 'CwK_Mentor',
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
  ipcMain.handle('cwk:trigger-capture', async () => {
    return captureScreenRegion(mainWindow)
  })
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

  // ---- 学习记录自动持久化 ----
  ipcMain.handle('cwk:list-records', (_e, subject?: SubjectId) => vault.listRecords(subject))
  ipcMain.handle('cwk:get-record', (_e, id: string) => vault.getRecord(id))
  ipcMain.handle('cwk:create-record', (_e, subject?: SubjectId, title?: string) => {
    return vault.createRecord(subject || 'circuits', title)
  })
  ipcMain.handle('cwk:save-record', (_e, record: StudyRecord) => {
    const saved = vault.saveRecord(record)
    return saved
  })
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
        void vault.indexRecordEmbedding(id).catch(() => {})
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
}

app.whenReady().then(() => {
  const vaultRoot = path.join(app.getPath('userData'), 'CwK_Mentor_Vault')
  vault = new VaultStore(vaultRoot, electronSecretCodec)
  mentor = new MentorService(vault)
  overlay = new FloatingOverlayManager(vault, () => mainWindow)

  // 当 ACP Agent 直接修改 vault/notes/*.md 时，自动同步并通知前端刷新
  vault.startNoteMirrorWatcher((recordId) => {
    if (mainWindow && !mainWindow.isDestroyed()) {
      mainWindow.webContents.send('cwk:record-external-updated', recordId)
    }
  })

  registerIpcHandlers()
  createWindow()

  const settings = vault.getSettings()
  registerCaptureShortcut(settings.canvas.captureShortcut)
  registerFloatBallShortcut(settings.canvas.floatBallShortcut || 'Alt+M')

  app.on('activate', () => {
    if (BrowserWindow.getAllWindows().length === 0) createWindow()
  })
})

app.on('will-quit', () => {
  globalShortcut.unregisterAll()
  overlay?.destroyAll()
  vault?.stopWatcher()
  void mentor?.disconnectAcp()
})

app.on('window-all-closed', () => {
  if (process.platform !== 'darwin') {
    app.quit()
  }
})
