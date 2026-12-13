import { BrowserWindow, desktopCapturer, ipcMain, screen } from 'electron'
import path from 'path'
import { DEFAULT_SUBJECTS, type GalleryItem, type MentorActionMode, type PenButtonBindings, type SubjectId } from '../shared/types'
import { resolvePenButtons } from '../shared/penButton'
import type { VaultStore } from './vault/vaultStore'
import type { MentorService } from './ai/mentorService'
import { logger } from './logger'

interface OverlaySaveRequest {
  inkDataUrl: string
  bgTintRgba: string
  hasStrokes: boolean
  closeAfter: boolean
  frozenBgDataUrl?: string | null
  targetSubjectId?: SubjectId
  targetSubjectName?: string
}

/**
 * 悬浮球 + 全屏透明压感绘画模式管理器（安全隔离 + 零竞态 Promise 保存）
 * - 全局快捷键或中键悬浮球：切换主窗口 / 悬浮球
 * - 左键悬浮球：打开全屏透明画布（拖拽则移动球位置）
 * - 右键悬浮球：退出全屏透明画布，若有笔迹则 await 真正保存完成后关闭；无笔迹不存空图
 */
export class FloatingOverlayManager {
  private vault: VaultStore
  private getMainWindow: () => BrowserWindow | null
  private mentor: MentorService | null
  private currentSubjectId: SubjectId = 'circuits'
  private currentSubjectName = '电路分析'
  private activeOverlayRequestId: string | null = null
  private activeOverlayRecordId: string | null = null

  private ballWin: BrowserWindow | null = null
  private canvasWin: BrowserWindow | null = null
  private isFloatingMode = false
  private isSaving = false
  private saveSafetyTimer: ReturnType<typeof setTimeout> | null = null
  private pendingExitResolve: (() => void) | null = null
  private ballDragTimer: ReturnType<typeof setInterval> | null = null

  constructor(vault: VaultStore, getMainWindow: () => BrowserWindow | null, mentor?: MentorService) {
    this.vault = vault
    this.getMainWindow = getMainWindow
    this.mentor = mentor ?? null
    this.registerIpc()
  }

  private getSubjectList(): Array<{ id: string; name: string; short: string; color: string }> {
    const list = this.vault.getSettings().subjects
    const src = list && list.length > 0 ? list : DEFAULT_SUBJECTS
    return src.map((s) => ({
      id: s.id,
      name: s.name,
      short: s.short || s.name.slice(0, 4),
      color: s.color || '#0ea5e9'
    }))
  }

  setCurrentSubject(subjectId: SubjectId, subjectName: string): void {
    this.currentSubjectId = subjectId
    this.currentSubjectName = subjectName
    if (this.canvasWin && !this.canvasWin.isDestroyed()) {
      this.canvasWin.webContents.send('cwk:overlay-subject', {
        subjectId,
        subjectName,
        subjects: this.getSubjectList()
      })
    }
  }

  updatePenButtons(bindings: PenButtonBindings): void {
    if (this.ballWin && !this.ballWin.isDestroyed()) {
      this.ballWin.webContents.send('cwk:ball-pen-buttons', bindings)
    }
  }

  private clearSaveLock(): void {
    this.isSaving = false
    if (this.saveSafetyTimer) {
      clearTimeout(this.saveSafetyTimer)
      this.saveSafetyTimer = null
    }
  }

  private settlePendingExit(): void {
    if (this.pendingExitResolve) {
      const fn = this.pendingExitResolve
      this.pendingExitResolve = null
      fn()
    }
  }

  private stopBallDragLoop(): void {
    if (this.ballDragTimer) {
      clearInterval(this.ballDragTimer)
      this.ballDragTimer = null
    }
  }

  private startBallDragLoop(): void {
    this.stopBallDragLoop()
    if (!this.ballWin || this.ballWin.isDestroyed()) return

    const startCursor = screen.getCursorScreenPoint()
    const startBounds = this.ballWin.getBounds()
    const offsetX = startCursor.x - startBounds.x
    const offsetY = startCursor.y - startBounds.y
    let lastX = startBounds.x
    let lastY = startBounds.y

    this.ballDragTimer = setInterval(() => {
      if (!this.ballWin || this.ballWin.isDestroyed()) {
        this.stopBallDragLoop()
        return
      }
      const cur = screen.getCursorScreenPoint()
      const nextX = Math.round(cur.x - offsetX)
      const nextY = Math.round(cur.y - offsetY)
      if (nextX !== lastX || nextY !== lastY) {
        lastX = nextX
        lastY = nextY
        this.ballWin.setBounds({
          x: nextX,
          y: nextY,
          width: startBounds.width,
          height: startBounds.height
        })
      }
    }, 8)
  }

  private registerIpc(): void {
    ipcMain.on('cwk:ball-move', (_ev, dx: number, dy: number) => {
      if (!this.ballWin || this.ballWin.isDestroyed()) return
      const b = this.ballWin.getBounds()
      this.ballWin.setBounds({
        x: Math.round(b.x + dx),
        y: Math.round(b.y + dy),
        width: b.width,
        height: b.height
      })
    })

    ipcMain.on('cwk:ball-drag-start', () => {
      this.startBallDragLoop()
    })

    ipcMain.on('cwk:ball-drag-end', () => {
      this.stopBallDragLoop()
    })

    ipcMain.on('cwk:ball-left-click', () => {
      this.openTransparentCanvas()
    })

    ipcMain.on('cwk:ball-middle-click', () => {
      void this.exitFloatingMode()
    })

    ipcMain.on('cwk:ball-right-click', () => {
      if (this.canvasWin && !this.canvasWin.isDestroyed()) {
        this.canvasWin.webContents.send('cwk:overlay-request-exit-save')
      }
    })

    ipcMain.on('cwk:overlay-save-submit', (_ev, req: OverlaySaveRequest) => {
      void this.handleSaveComposite(req)
    })

    ipcMain.handle('cwk:overlay-freeze-frame', async () => {
      return this.captureUnderlyingDisplay()
    })

    ipcMain.on('cwk:overlay-focus', () => {
      if (this.canvasWin && !this.canvasWin.isDestroyed()) {
        this.canvasWin.focus()
      }
      if (this.ballWin && !this.ballWin.isDestroyed()) {
        this.ballWin.setAlwaysOnTop(true, 'screen-saver')
      }
    })

    ipcMain.handle(
      'cwk:overlay-ask-mentor',
      async (
        _ev,
        req: {
          requestId: string
          mode: MentorActionMode
          userText: string
          imageDataUrl?: string | null
          subjectId?: SubjectId
          subjectName?: string
        }
      ) => {
        if (!this.mentor) {
          return { accepted: false, error: 'AI 导师服务未就绪' }
        }
        const subjId = (req.subjectId || this.currentSubjectId || 'circuits') as SubjectId
        const subjName =
          req.subjectName ||
          this.getSubjectList().find((s) => s.id === subjId)?.name ||
          this.currentSubjectName
        const existing = this.vault.listRecords(subjId)
        let targetRecId = existing[0]?.id
        if (!targetRecId) {
          const created = this.vault.createRecord(subjId, `${subjName} · 屏幕草稿伴学`)
          targetRecId = created.id
        }

        this.activeOverlayRequestId = req.requestId
        this.activeOverlayRecordId = targetRecId

        const imagesBase64 = req.imageDataUrl
          ? [{ dataUrl: req.imageDataUrl, label: '屏幕草稿截图' }]
          : undefined

        void this.mentor.sendMessage(
          {
            requestId: req.requestId,
            recordId: targetRecId,
            mode: req.mode || 'chat',
            userText: req.userText,
            imagesBase64
          },
          (streamEvent) => {
            if (this.canvasWin && !this.canvasWin.isDestroyed()) {
              this.canvasWin.webContents.send('cwk:overlay-ai-stream', streamEvent)
            }
            if (streamEvent.type === 'done' || streamEvent.type === 'error') {
              if (this.activeOverlayRequestId === req.requestId) {
                this.activeOverlayRequestId = null
              }
              const mainWin = this.getMainWindow()
              if (mainWin && !mainWin.isDestroyed()) {
                mainWin.webContents.send('cwk:record-external-updated', targetRecId)
              }
            }
          }
        )

        return { accepted: true, recordId: targetRecId }
      }
    )

    ipcMain.on('cwk:overlay-stop-mentor', (_ev, requestId: string) => {
      if (this.mentor && requestId) {
        this.mentor.stopRequest(requestId, this.activeOverlayRecordId || undefined)
        if (this.activeOverlayRequestId === requestId) {
          this.activeOverlayRequestId = null
        }
      }
    })

    ipcMain.handle('cwk:overlay-create-subject', async (_ev, rawName: string) => {
      const clean = String(rawName || '').trim().slice(0, 20)
      if (!clean) return { ok: false, error: '科目名称不能为空' }
      try {
        const settings = this.vault.getSettings()
        const existing = settings.subjects?.length ? [...settings.subjects] : [...DEFAULT_SUBJECTS]
        const dup = existing.find((s) => s.name === clean || s.short === clean)
        if (dup) {
          return { ok: true, subject: dup, subjects: this.getSubjectList() }
        }
        const palette = ['#8b5cf6', '#0891b2', '#db2777', '#ea580c', '#16a34a', '#4f46e5']
        const newSubj = {
          id: `subj_${Date.now().toString(36)}`,
          name: clean,
          short: clean.slice(0, 4),
          color: palette[existing.length % palette.length],
          pitfallHints: '重点核查：核心定义、推导步骤、单位量纲与边界条件。'
        }
        this.vault.saveSettings({ ...settings, subjects: [...existing, newSubj] })
        const updated = this.getSubjectList()
        const mainWin = this.getMainWindow()
        if (mainWin && !mainWin.isDestroyed()) {
          mainWin.webContents.send('cwk:gallery-updated', null)
        }
        return { ok: true, subject: newSubj, subjects: updated }
      } catch (err) {
        logger.error('overlayManager', '悬浮窗新建科目失败', err)
        return { ok: false, error: '创建科目失败' }
      }
    })

    ipcMain.on(
      'cwk:overlay-composite-done',
      (
        _ev,
        payload: {
          mergedDataUrl: string | null
          closeAfter: boolean
          targetSubjectId?: SubjectId
          targetSubjectName?: string
          error?: string
        }
      ) => {
        try {
          if (payload.mergedDataUrl) {
            const saveSubjId = payload.targetSubjectId || this.currentSubjectId
            const allSubjs = this.getSubjectList()
            const matchedSubj = allSubjs.find((s) => s.id === saveSubjId)
            const saveSubjName =
              payload.targetSubjectName || matchedSubj?.name || this.currentSubjectName
            const item: GalleryItem = this.vault.addGalleryItem(
              saveSubjId,
              payload.mergedDataUrl
            )
            const mainWin = this.getMainWindow()
            if (mainWin && !mainWin.isDestroyed()) {
              mainWin.webContents.send('cwk:gallery-updated', item)
            }
            if (this.canvasWin && !this.canvasWin.isDestroyed() && !payload.closeAfter) {
              this.canvasWin.webContents.send(
                'cwk:overlay-saved-toast',
                `已保存至「${saveSubjName}」图库`
              )
            }
          } else {
            logger.error('overlayManager', '合成图片失败', payload.error || 'empty dataUrl')
            if (this.canvasWin && !this.canvasWin.isDestroyed() && !payload.closeAfter) {
              this.canvasWin.webContents.send('cwk:overlay-saved-toast', '保存失败：图像合成异常，请重试')
            }
          }
        } catch (err) {
          logger.error('overlayManager', '写入图库失败', err)
          if (this.canvasWin && !this.canvasWin.isDestroyed() && !payload.closeAfter) {
            this.canvasWin.webContents.send('cwk:overlay-saved-toast', '保存失败：写入磁盘出错')
          }
        } finally {
          this.clearSaveLock()
          if (payload.closeAfter) {
            this.closeTransparentCanvas()
            this.settlePendingExit()
          } else {
            if (this.canvasWin && !this.canvasWin.isDestroyed()) {
              this.canvasWin.setOpacity(1)
            }
            if (this.ballWin && !this.ballWin.isDestroyed()) {
              this.ballWin.setOpacity(1)
              this.ballWin.setAlwaysOnTop(true, 'screen-saver')
            }
          }
        }
      }
    )
  }

  toggleFloatingMode(): void {
    if (this.isFloatingMode) {
      void this.exitFloatingMode()
    } else {
      this.enterFloatingMode()
    }
  }

  enterFloatingMode(): void {
    const mainWin = this.getMainWindow()
    if (mainWin && !mainWin.isDestroyed()) {
      mainWin.hide()
    }
    this.isFloatingMode = true
    this.ensureBallWindow()
  }

  /**
   * 退出悬浮球模式：若全屏画布正在打开，真正等待保存 Promise 完成（3.5 秒超时兜底），不再硬编码 320ms
   */
  async exitFloatingMode(): Promise<void> {
    if (this.canvasWin && !this.canvasWin.isDestroyed()) {
      await new Promise<void>((resolve) => {
        const timeout = setTimeout(() => {
          logger.warn('overlayManager', '退出保存等待超时，强制收尾关闭画布')
          this.pendingExitResolve = null
          this.clearSaveLock()
          resolve()
        }, 3500)

        this.pendingExitResolve = () => {
          clearTimeout(timeout)
          resolve()
        }
        try {
          this.canvasWin?.webContents.send('cwk:overlay-request-exit-save')
        } catch {
          clearTimeout(timeout)
          this.pendingExitResolve = null
          resolve()
        }
      })
      this.closeTransparentCanvas()
    }

    this.isFloatingMode = false
    if (this.ballWin && !this.ballWin.isDestroyed()) {
      this.ballWin.close()
    }
    this.ballWin = null

    const mainWin = this.getMainWindow()
    if (mainWin && !mainWin.isDestroyed()) {
      if (mainWin.isMinimized()) mainWin.restore()
      mainWin.show()
      mainWin.focus()
    }
  }

  destroyAll(): void {
    this.stopBallDragLoop()
    this.clearSaveLock()
    this.settlePendingExit()
    this.closeTransparentCanvas()
    if (this.ballWin && !this.ballWin.isDestroyed()) {
      this.ballWin.close()
    }
    this.ballWin = null
    this.isFloatingMode = false
  }

  private ensureBallWindow(): void {
    if (this.ballWin && !this.ballWin.isDestroyed()) {
      this.ballWin.show()
      this.ballWin.setAlwaysOnTop(true, 'screen-saver')
      return
    }

    const display = screen.getDisplayNearestPoint(screen.getCursorScreenPoint())
    const ballSize = 68
    const initX = display.workArea.x + display.workArea.width - ballSize - 28
    const initY = display.workArea.y + Math.round(display.workArea.height * 0.42)

    const win = new BrowserWindow({
      x: initX,
      y: initY,
      width: ballSize,
      height: ballSize,
      type: 'toolbar',
      frame: false,
      transparent: true,
      backgroundColor: '#00000000',
      alwaysOnTop: true,
      skipTaskbar: true,
      resizable: false,
      maximizable: false,
      minimizable: false,
      hasShadow: false,
      focusable: false,
      webPreferences: {
        preload: path.join(__dirname, '../preload/overlay.js'),
        nodeIntegration: false,
        contextIsolation: true,
        sandbox: false,
        backgroundThrottling: false
      }
    })

    win.setAlwaysOnTop(true, 'screen-saver')
    win.on('closed', () => {
      this.stopBallDragLoop()
      if (this.ballWin === win) this.ballWin = null
    })

    const initPenButtons = JSON.stringify(resolvePenButtons(this.vault.getSettings().canvas))

    const html = `<!doctype html>
<html>
<head>
<meta charset="utf-8" />
<style>
  html, body {
    margin: 0; padding: 0; width: 100vw; height: 100vh;
    overflow: hidden; background: transparent; user-select: none; touch-action: none;
    display: flex; align-items: center; justify-content: center;
  }
  #ball {
    width: 52px; height: 52px; border-radius: 999px; touch-action: none;
    background: linear-gradient(145deg, rgba(15, 23, 42, 0.92), rgba(30, 41, 59, 0.92));
    border: 1.5px solid rgba(56, 189, 248, 0.55);
    box-shadow: 0 6px 18px rgba(0, 0, 0, 0.32), inset 0 1px 0 rgba(255,255,255,0.18);
    display: flex; align-items: center; justify-content: center;
    cursor: pointer; transition: transform 120ms ease, border-color 150ms ease, box-shadow 150ms ease;
  }
  #ball:hover { transform: scale(1.06); border-color: rgba(56, 189, 248, 0.95); }
  #ball.dragging { transition: none !important; transform: scale(1.02) !important; cursor: grabbing; }
  #ball.drawing {
    border-color: #38bdf8;
    box-shadow: 0 0 0 4px rgba(56, 189, 248, 0.28), 0 6px 18px rgba(0, 0, 0, 0.35);
  }
  svg { width: 22px; height: 22px; color: #e0f2fe; pointer-events: none; }
</style>
</head>
<body>
  <div id="ball" title="左键：打开全屏透明画布 | 右键：退出绘画并自动保存 | 中键/笔移动键：回到主界面 | 拖拽：移动">
    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">
      <path d="M12 19l7-7 3 3-7 7-3-3z"/>
      <path d="M18 13l-1.5-7.5L2 2l3.5 14.5L13 18l5-5z"/>
      <path d="M2 2l7.586 7.586"/>
      <circle cx="11" cy="11" r="2"/>
    </svg>
  </div>
  <script>
    const bridge = window.cwkOverlay;
    const ball = document.getElementById('ball');
    let penButtons = ${initPenButtons};
    let isDrawing = false;
    let down = false, moved = false, activePointerId = -1, lastX = 0, lastY = 0;

    bridge.onBallState((drawing) => {
      isDrawing = Boolean(drawing);
      ball.classList.toggle('drawing', isDrawing);
    });

    if (typeof bridge.onBallPenButtons === 'function') {
      bridge.onBallPenButtons((b) => {
        if (b) penButtons = b;
      });
    }

    ball.addEventListener('pointerdown', (e) => {
      if (e.pointerType === 'pen') {
        const isEraser = e.button === 5 || (e.buttons & 32) !== 0;
        const isRight = e.button === 2 || (e.buttons & 2) !== 0;
        const isMiddle = e.button === 1 || (e.buttons & 4) !== 0;
        let mapped = null;
        if (isEraser) mapped = penButtons.eraserButton;
        else if (isRight) mapped = penButtons.rightButton;
        else if (isMiddle) mapped = penButtons.middleButton;

        if (mapped === 'pan') {
          e.preventDefault();
          if (isDrawing && !isEraser && isRight) {
            bridge.ballRightClick();
          } else {
            bridge.ballMiddleClick();
          }
          return;
        }
        if (isRight) {
          e.preventDefault();
          bridge.ballRightClick();
          return;
        }
      } else {
        if (e.button === 1) {
          e.preventDefault();
          bridge.ballMiddleClick();
          return;
        }
        if (e.button === 2) {
          e.preventDefault();
          bridge.ballRightClick();
          return;
        }
      }

      if (e.button === 0) {
        down = true;
        moved = false;
        activePointerId = e.pointerId;
        lastX = e.screenX;
        lastY = e.screenY;
        try { ball.setPointerCapture(e.pointerId); } catch {}
      }
    });

    ball.addEventListener('pointermove', (e) => {
      if (!down || e.pointerId !== activePointerId) return;
      if (!moved) {
        const dx = e.screenX - lastX;
        const dy = e.screenY - lastY;
        if (Math.abs(dx) > 3 || Math.abs(dy) > 3) {
          moved = true;
          ball.classList.add('dragging');
          if (typeof bridge.ballDragStart === 'function') {
            bridge.ballDragStart();
          }
        }
      }
    });

    const endDrag = (e) => {
      if (!down || e.pointerId !== activePointerId) return;
      down = false;
      activePointerId = -1;
      ball.classList.remove('dragging');
      try { ball.releasePointerCapture(e.pointerId); } catch {}
      if (moved) {
        if (typeof bridge.ballDragEnd === 'function') {
          bridge.ballDragEnd();
        }
      } else if (e.button === 0) {
        bridge.ballLeftClick();
      }
    };

    ball.addEventListener('pointerup', endDrag);
    ball.addEventListener('pointercancel', endDrag);
    window.addEventListener('blur', () => {
      if (down && moved && typeof bridge.ballDragEnd === 'function') {
        bridge.ballDragEnd();
      }
      down = false;
      moved = false;
      activePointerId = -1;
      ball.classList.remove('dragging');
    });

    window.addEventListener('contextmenu', (e) => e.preventDefault());
    window.addEventListener('auxclick', (e) => { if (e.button === 1) e.preventDefault(); });
  </script>
</body>
</html>`

    void win.loadURL(`data:text/html;charset=utf-8,${encodeURIComponent(html)}`)
    this.ballWin = win
  }

  private openTransparentCanvas(): void {
    if (this.canvasWin && !this.canvasWin.isDestroyed()) {
      this.canvasWin.showInactive()
      if (this.ballWin && !this.ballWin.isDestroyed()) {
        this.ballWin.setAlwaysOnTop(true, 'screen-saver')
      }
      return
    }

    const refPoint =
      this.ballWin && !this.ballWin.isDestroyed()
        ? { x: this.ballWin.getBounds().x, y: this.ballWin.getBounds().y }
        : screen.getCursorScreenPoint()
    const display = screen.getDisplayNearestPoint(refPoint)
    const settings = this.vault.getSettings()

    // 关键修复：
    // 1. type: 'toolbar' (WS_EX_TOOLWINDOW) 让 Chrome/Edge 的 NativeWindowOcclusionTrackerWin 跳过遮挡判定，不再把底层 B 站视频判为 OCCLUDED 停帧黑屏
    // 2. 高度比显示器少 2px，彻底避免触发 Windows DWM 独占全屏 MPO 切换导致硬件视频层黑屏
    // 3. show: false + showInactive() 避免突然抢夺视频播放器焦点
    const win = new BrowserWindow({
      x: display.bounds.x,
      y: display.bounds.y,
      width: display.bounds.width,
      height: Math.max(200, display.bounds.height - 2),
      type: 'toolbar',
      frame: false,
      transparent: true,
      backgroundColor: '#00000000',
      show: false,
      alwaysOnTop: true,
      skipTaskbar: true,
      resizable: false,
      movable: false,
      fullscreenable: false,
      enableLargerThanScreen: false,
      hasShadow: false,
      webPreferences: {
        preload: path.join(__dirname, '../preload/overlay.js'),
        nodeIntegration: false,
        contextIsolation: true,
        sandbox: false,
        backgroundThrottling: false
      }
    })

    win.setAlwaysOnTop(true, 'floating')
    win.once('ready-to-show', () => {
      if (!win.isDestroyed()) {
        win.showInactive()
      }
      if (this.ballWin && !this.ballWin.isDestroyed()) {
        this.ballWin.setAlwaysOnTop(true, 'screen-saver')
        this.ballWin.moveTop()
      }
    })
    win.on('closed', () => {
      if (this.canvasWin === win) this.canvasWin = null
      this.clearSaveLock()
      this.settlePendingExit()
      if (this.ballWin && !this.ballWin.isDestroyed()) {
        this.ballWin.webContents.send('cwk:ball-state', false)
      }
    })

    const initCfg = JSON.stringify({
      subjectId: this.currentSubjectId,
      subjectName: this.currentSubjectName,
      subjects: this.getSubjectList(),
      cursorPreset: settings.canvas.cursorPreset || 'dot',
      cursorSize: settings.canvas.cursorSize ?? 8,
      pressureSensitivity: settings.canvas.pressureSensitivity ?? 0.9,
      smoothing: settings.canvas.smoothing ?? 0.45
    })

    const html = `<!doctype html>
<html>
<head>
<meta charset="utf-8" />
<style>
  * { box-sizing: border-box; user-select: none; }
  html, body {
    margin: 0; padding: 0; width: 100vw; height: 100vh;
    overflow: hidden; background: transparent;
    font-family: "Segoe UI Variable", "PingFang SC", "Microsoft YaHei UI", sans-serif;
  }
  #freeze-bg { position: fixed; inset: 0; width: 100vw; height: 100vh; object-fit: cover; object-position: top left; pointer-events: none; display: none; }
  #tint { position: fixed; inset: 0; pointer-events: none; background: rgba(255, 255, 255, 0); }
  canvas { position: fixed; inset: 0; width: 100vw; height: 100vh; touch-action: none; cursor: none !important; }
  #cursor-dot { position: fixed; top: 0; left: 0; pointer-events: none; z-index: 50; will-change: transform; opacity: 0; transition: opacity 60ms ease; }
  #bar {
    position: fixed; top: 18px; left: 50%; transform: translateX(-50%);
    z-index: 40; display: flex; align-items: center; gap: 6px;
    padding: 6px 10px; border-radius: 16px;
    background: rgba(15, 23, 42, 0.92); color: #f8fafc;
    border: 1px solid rgba(255, 255, 255, 0.16);
    box-shadow: 0 10px 28px rgba(0, 0, 0, 0.32);
    font-size: 12px;
  }
  .drag-grip { cursor: move; opacity: 0.55; padding: 2px 4px; font-weight: 700; letter-spacing: 1px; }
  .btn {
    border: none; background: transparent; color: #e2e8f0;
    padding: 5px 8px; border-radius: 10px; cursor: pointer;
    font-size: 12px; display: inline-flex; align-items: center; gap: 4px;
    transition: background 120ms ease;
  }
  .btn:hover { background: rgba(255,255,255,0.12); }
  .btn.active { background: rgba(56, 189, 248, 0.28); color: #7dd3fc; font-weight: 600; }
  .btn.save { background: #0284c7; color: #fff; font-weight: 600; padding: 5px 12px; }
  .btn.save:hover { background: #0ea5e9; }
  .btn.ask { background: linear-gradient(135deg, #7c3aed, #2563eb); color: #fff; font-weight: 600; padding: 5px 11px; }
  .btn.ask:hover { filter: brightness(1.12); }
  #ask-panel {
    position: fixed; top: 76px; right: 24px; width: 430px; height: 530px;
    min-width: 320px; min-height: 320px; max-width: calc(100vw - 32px); max-height: calc(100vh - 96px);
    z-index: 45; display: none; flex-direction: column; resize: both; overflow: hidden;
    border-radius: 16px; background: rgba(17, 22, 31, 0.94); color: #e2e8f0;
    border: 1px solid rgba(148, 163, 184, 0.24);
    box-shadow: 0 18px 46px rgba(0, 0, 0, 0.52);
  }
  #ask-panel.open { display: flex; }
  #ask-header {
    height: 40px; padding: 0 12px; display: flex; align-items: center; gap: 6px;
    background: rgba(30, 41, 59, 0.85); border-bottom: 1px solid rgba(255,255,255,0.09);
    cursor: move; flex-shrink: 0; font-size: 12px; font-weight: 600;
  }
  #ask-title { flex: 1; min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
  #ask-messages {
    flex: 1; overflow-y: auto; padding: 12px; display: flex; flex-direction: column; gap: 10px;
    font-size: 13px; line-height: 1.65; user-select: text;
  }
  .ask-msg {
    padding: 9px 12px; border-radius: 12px; max-width: 96%; word-break: break-word;
    border: 1px solid rgba(255,255,255,0.08);
  }
  .ask-msg.user {
    align-self: flex-end; background: rgba(14, 165, 233, 0.16); border-color: rgba(56, 189, 248, 0.28);
  }
  .ask-msg.assistant {
    align-self: flex-start; background: rgba(30, 41, 59, 0.82); width: 100%;
  }
  .ask-msg img.thumb {
    display: block; max-width: 100%; max-height: 130px; border-radius: 8px;
    margin-bottom: 6px; border: 1px solid rgba(255,255,255,0.14);
  }
  .ask-think {
    font-size: 11px; color: #94a3b8; margin-bottom: 6px;
    border-left: 2px solid rgba(56, 189, 248, 0.4); padding-left: 8px;
  }
  .ask-think summary { cursor: pointer; user-select: none; margin-bottom: 4px; }
  .ask-think pre { margin: 0; white-space: pre-wrap; font-family: inherit; max-height: 130px; overflow-y: auto; }
  .ask-md p { margin: 0.35em 0; }
  .ask-md h1, .ask-md h2, .ask-md h3 { margin: 0.6em 0 0.3em; font-weight: 600; color: #f8fafc; font-size: 1.05em; }
  .ask-md ul, .ask-md ol { margin: 0.35em 0; padding-left: 1.3em; }
  .ask-md code { background: rgba(148,163,184,0.18); padding: 1px 4px; border-radius: 4px; font-family: Consolas, monospace; font-size: 0.9em; color: #bae6fd; }
  .ask-md pre { background: rgba(2, 6, 23, 0.65); padding: 8px 10px; border-radius: 8px; overflow-x: auto; margin: 0.45em 0; }
  .ask-md pre code { background: transparent; padding: 0; color: #e2e8f0; }
  .ask-md table { width: 100%; border-collapse: collapse; margin: 0.5em 0; font-size: 12px; }
  .ask-md th, .ask-md td { border: 1px solid rgba(148,163,184,0.22); padding: 4px 7px; text-align: left; }
  .ask-md th { background: rgba(148,163,184,0.14); font-weight: 600; }
  .ask-md .math-inline { color: #fde68a; font-family: Cambria Math, Consolas, serif; padding: 0 2px; }
  .ask-md .math-block { display: block; color: #fde68a; background: rgba(250,204,21,0.08); border-left: 2px solid rgba(250,204,21,0.45); padding: 6px 10px; border-radius: 6px; margin: 0.45em 0; overflow-x: auto; font-family: Cambria Math, Consolas, serif; }
  #ask-composer {
    padding: 8px 10px 10px; border-top: 1px solid rgba(255,255,255,0.1);
    background: rgba(15, 23, 42, 0.85); display: flex; flex-direction: column; gap: 6px; flex-shrink: 0;
  }
  #ask-preview-row {
    display: none; align-items: center; gap: 8px; padding: 5px 8px;
    border-radius: 9px; background: rgba(30, 41, 59, 0.9); border: 1px solid rgba(56, 189, 248, 0.3);
    font-size: 11px;
  }
  #ask-preview-row.has-img { display: flex; }
  #ask-preview-img { width: 58px; height: 34px; object-fit: cover; border-radius: 5px; border: 1px solid rgba(255,255,255,0.18); }
  #ask-modes { display: flex; align-items: center; gap: 5px; }
  .mode-chip {
    border: 1px solid rgba(255,255,255,0.14); background: transparent; color: #cbd5e1;
    border-radius: 8px; padding: 2px 8px; font-size: 11px; cursor: pointer;
  }
  .mode-chip.active { background: rgba(56, 189, 248, 0.24); border-color: rgba(56, 189, 248, 0.6); color: #7dd3fc; font-weight: 600; }
  #ask-input-wrap { display: flex; gap: 6px; align-items: flex-end; }
  #ask-input {
    flex: 1; min-height: 54px; max-height: 110px; resize: none;
    border-radius: 10px; border: 1px solid rgba(148,163,184,0.28);
    background: rgba(30, 41, 59, 0.92); color: #f8fafc;
    padding: 7px 10px; font-size: 12px; line-height: 1.5; outline: none;
    font-family: inherit; user-select: text;
  }
  #ask-input:focus { border-color: rgba(56, 189, 248, 0.75); }
  #btn-ask-send { height: 34px; padding: 0 12px; }
  .subj-select {
    background: rgba(30, 41, 59, 0.95); color: #e2e8f0;
    border: 1px solid rgba(255, 255, 255, 0.22); border-radius: 9px;
    padding: 4px 8px; font-size: 12px; outline: none; cursor: pointer; max-width: 120px;
  }
  .subj-select option { background: #0f172a; color: #f8fafc; }
  #new-subj-box {
    display: none; align-items: center; gap: 4px;
    background: rgba(30, 41, 59, 0.96); border: 1px solid rgba(56, 189, 248, 0.55);
    border-radius: 9px; padding: 2px 6px;
  }
  #new-subj-input {
    width: 96px; border: none; outline: none; background: transparent;
    color: #f8fafc; font-size: 12px; user-select: text;
  }
  .swatch { width: 16px; height: 16px; border-radius: 999px; border: 2px solid transparent; cursor: pointer; transition: transform 100ms ease; }
  .swatch.active { border-color: #fff; transform: scale(1.14); }
  .sep { width: 1px; height: 18px; background: rgba(255,255,255,0.16); margin: 0 2px; }
  .opacity-wrap { display: inline-flex; align-items: center; gap: 6px; font-size: 11px; color: #cbd5e1; }
  input[type=range] { width: 78px; accent-color: #38bdf8; cursor: pointer; }
  #toast {
    position: fixed; top: 72px; left: 50%; transform: translateX(-50%);
    z-index: 60; padding: 7px 14px; border-radius: 999px;
    background: rgba(15, 23, 42, 0.92); color: #f8fafc; font-size: 12px;
    border: 1px solid rgba(56, 189, 248, 0.45); pointer-events: none;
    opacity: 0; transition: opacity 160ms ease;
  }
</style>
</head>
<body>
  <img id="freeze-bg" alt="" />
  <div id="tint"></div>
  <canvas id="c"></canvas>
  <div id="cursor-dot"></div>

  <div id="bar">
    <span class="drag-grip" id="grip" title="拖动控制条">⋮⋮</span>
    <span class="swatch active" data-color="#ef4444" style="background:#ef4444" title="红笔"></span>
    <span class="swatch" data-color="#38bdf8" style="background:#38bdf8" title="天蓝笔"></span>
    <span class="swatch" data-color="#facc15" style="background:#facc15" title="亮黄笔"></span>
    <span class="swatch" data-color="#0f172a" style="background:#0f172a; box-shadow:inset 0 0 0 1px rgba(255,255,255,0.4)" title="墨黑笔"></span>
    <span class="swatch" data-color="#ffffff" style="background:#ffffff" title="纯白笔"></span>

    <div class="sep"></div>
    <button class="btn" id="btn-eraser">橡皮</button>
    <button class="btn" id="btn-undo">撤回</button>
    <button class="btn" id="btn-clear">清空</button>

    <div class="sep"></div>
    <div class="opacity-wrap" title="调节全屏画布底色不透明度（0% 全透明透视底层）">
      <span>底色</span>
      <button class="btn" id="btn-tint-tone" style="padding:3px 6px;font-size:11px">白底</button>
      <input type="range" id="opacity-slider" min="0" max="95" value="0" />
      <span id="opacity-val" style="min-width:28px">0%</span>
    </div>

    <div class="sep"></div>
    <button class="btn" id="btn-freeze" title="若遇特殊受保护播放器变黑，可一键定格当前屏幕画面作底图继续批注">定格画面</button>
    <div class="sep"></div>
    <select class="subj-select" id="subject-select" title="选择保存目标科目（可保存到其他科目或新建科目）"></select>
    <div id="new-subj-box">
      <input id="new-subj-input" type="text" placeholder="输入科目名..." maxlength="18" />
      <button class="btn active" id="btn-new-subj-ok" style="padding:2px 6px;font-size:11px">确定</button>
      <button class="btn" id="btn-new-subj-cancel" style="padding:2px 5px;font-size:11px">×</button>
    </div>
    <button class="btn save" id="btn-save">保存到图库</button>
    <button class="btn ask" id="btn-ask-ai" title="截取当前屏幕画面 + 你的透明草稿圈画，不切换主软件直接弹出悬浮框自定义提示词问 AI">✨ 截图问AI</button>
  </div>

  <!-- 悬浮屏幕草稿问答抽屉（不切回主软件、不遮挡网课核心区，可拖动与拉伸） -->
  <div id="ask-panel">
    <div id="ask-header">
      <span style="opacity:0.55">⋮⋮</span>
      <span id="ask-title">✨ 屏幕草稿伴学</span>
      <button class="btn" id="btn-ask-recap" style="padding:3px 7px;font-size:11px" title="重新截取当前屏幕 + 新画的草稿">重截画面</button>
      <button class="btn" id="btn-ask-clear" style="padding:3px 7px;font-size:11px" title="清空当前悬浮对话显示">清屏</button>
      <button class="btn" id="btn-ask-close" style="padding:3px 7px;font-size:13px" title="收起悬浮问答窗">×</button>
    </div>
    <div id="ask-messages">
      <div style="font-size:12px;opacity:0.65;text-align:center;padding:18px 8px">
        在屏幕上随手圈出不懂的公式或电路，自定义提示词按 Enter 即可直接提问；<br/>问答会自动同步保存到 CwK_Mentor 记忆库～
      </div>
    </div>
    <div id="ask-composer">
      <div id="ask-preview-row">
        <img id="ask-preview-img" alt="屏幕草稿预览" />
        <span style="flex:1;opacity:0.85">已截取当前屏幕 + 批注笔迹</span>
        <button class="btn" id="btn-ask-drop-img" style="padding:2px 6px;font-size:11px" title="移除附图，仅发送纯文字">×</button>
      </div>
      <div id="ask-modes">
        <button class="mode-chip active" data-mode="explain">讲解</button>
        <button class="mode-chip" data-mode="check_careless">查马虎</button>
        <button class="mode-chip" data-mode="hint">给提示</button>
        <button class="mode-chip" data-mode="chat">自由问答</button>
        <span style="margin-left:auto;font-size:10px;opacity:0.5">Enter 发送</span>
      </div>
      <div id="ask-input-wrap">
        <textarea id="ask-input" placeholder="输入自定义提示词（例如：只讲红圈里的节点电压方程怎么列）..."></textarea>
        <button class="btn ask" id="btn-ask-send">发送</button>
      </div>
    </div>
  </div>

  <div id="toast"></div>

  <script>
    const bridge = window.cwkOverlay;
    const cfg = ${initCfg};
    const canvas = document.getElementById('c');
    const ctx = canvas.getContext('2d');
    const tintEl = document.getElementById('tint');
    const freezeBgEl = document.getElementById('freeze-bg');
    const freezeBtn = document.getElementById('btn-freeze');
    const cursorDot = document.getElementById('cursor-dot');
    const toastEl = document.getElementById('toast');
    const saveBtn = document.getElementById('btn-save');
    const subjSelect = document.getElementById('subject-select');
    const newSubjBox = document.getElementById('new-subj-box');
    const newSubjInput = document.getElementById('new-subj-input');
    const newSubjOk = document.getElementById('btn-new-subj-ok');
    const newSubjCancel = document.getElementById('btn-new-subj-cancel');
    const dpr = window.devicePixelRatio || 1;
    let frozenBgDataUrl = null;
    let subjectsList = Array.isArray(cfg.subjects) && cfg.subjects.length ? cfg.subjects : [{ id: cfg.subjectId, name: cfg.subjectName, short: cfg.subjectName }];
    let selectedSubjectId = cfg.subjectId;
    let selectedSubjectName = cfg.subjectName;
    let userPickedSubject = false;

    freezeBtn.addEventListener('click', async () => {
      if (frozenBgDataUrl) {
        frozenBgDataUrl = null;
        freezeBgEl.style.display = 'none';
        freezeBgEl.src = '';
        freezeBtn.classList.remove('active');
        freezeBtn.textContent = '定格画面';
        return;
      }
      freezeBtn.textContent = '截取中...';
      try {
        const snap = await bridge.requestFreezeFrame();
        if (snap) {
          frozenBgDataUrl = snap;
          freezeBgEl.src = snap;
          freezeBgEl.style.display = 'block';
          freezeBtn.classList.add('active');
          freezeBtn.textContent = '解除定格';
        } else {
          freezeBtn.textContent = '定格画面';
        }
      } catch {
        freezeBtn.textContent = '定格画面';
      }
    });

    function updateSaveLabel(name) { saveBtn.textContent = '存至「' + name + '」'; }
    function renderSubjectOptions() {
      subjSelect.innerHTML = '';
      for (const s of subjectsList) {
        const opt = document.createElement('option');
        opt.value = s.id;
        opt.textContent = s.name;
        subjSelect.appendChild(opt);
      }
      const addOpt = document.createElement('option');
      addOpt.value = '__new__';
      addOpt.textContent = '+ 新建其他科目…';
      subjSelect.appendChild(addOpt);

      const exists = subjectsList.some((s) => s.id === selectedSubjectId);
      if (!exists && subjectsList.length > 0) {
        selectedSubjectId = subjectsList[0].id;
        selectedSubjectName = subjectsList[0].name;
      }
      subjSelect.value = selectedSubjectId;
      updateSaveLabel(selectedSubjectName);
    }
    renderSubjectOptions();

    function closeNewSubjBox() {
      newSubjBox.style.display = 'none';
      subjSelect.style.display = 'inline-block';
      subjSelect.value = selectedSubjectId;
      newSubjInput.value = '';
    }
    async function confirmNewSubject() {
      const name = (newSubjInput.value || '').trim();
      if (!name) { closeNewSubjBox(); return; }
      try {
        const res = await bridge.createOverlaySubject(name);
        if (res && res.ok && res.subject) {
          if (Array.isArray(res.subjects) && res.subjects.length) subjectsList = res.subjects;
          selectedSubjectId = res.subject.id;
          selectedSubjectName = res.subject.name;
          userPickedSubject = true;
          renderSubjectOptions();
        }
      } catch {}
      closeNewSubjBox();
    }
    subjSelect.addEventListener('change', () => {
      if (subjSelect.value === '__new__') {
        subjSelect.style.display = 'none';
        newSubjBox.style.display = 'inline-flex';
        setTimeout(() => newSubjInput.focus(), 20);
        return;
      }
      const found = subjectsList.find((s) => s.id === subjSelect.value);
      if (found) {
        selectedSubjectId = found.id;
        selectedSubjectName = found.name;
        userPickedSubject = true;
        updateSaveLabel(selectedSubjectName);
      }
    });
    newSubjOk.addEventListener('click', () => void confirmNewSubject());
    newSubjCancel.addEventListener('click', closeNewSubjBox);
    newSubjInput.addEventListener('keydown', (e) => {
      e.stopPropagation();
      if (e.key === 'Enter') void confirmNewSubject();
      if (e.key === 'Escape') closeNewSubjBox();
    });

    let W = window.innerWidth, H = window.innerHeight;
    canvas.width = Math.round(W * dpr);
    canvas.height = Math.round(H * dpr);

    // 离屏双缓冲：已完成笔迹缓存到 staticCanvas，书写时只增量画当前笔
    const staticCanvas = document.createElement('canvas');
    staticCanvas.width = canvas.width;
    staticCanvas.height = canvas.height;
    const staticCtx = staticCanvas.getContext('2d');

    let strokes = [];
    let activeStroke = null;
    let penColor = '#ef4444';
    let penWidth = 3;
    let mode = 'pen';
    let tintTone = 'white';
    let tintOpacity = 0;
    let rafPending = false;

    function getTintRgba() {
      const a = Number((tintOpacity / 100).toFixed(2));
      return tintTone === 'white' ? 'rgba(255,255,255,' + a + ')' : 'rgba(15,23,42,' + a + ')';
    }
    function applyTint() { tintEl.style.background = getTintRgba(); }

    function renderCursorStyle() {
      const sz = Math.max(4, Math.min(24, cfg.cursorSize || 8));
      if (mode === 'eraser') {
        const d = Math.max(16, sz * 2);
        cursorDot.innerHTML = '<div style="transform:translate(-50%,-50%);width:' + d + 'px;height:' + d + 'px;border-radius:999px;border:2px dashed rgba(255,255,255,0.9);background:rgba(15,23,42,0.18);"></div>';
        return;
      }
      const p = cfg.cursorPreset || 'dot';
      if (p === 'ring') {
        cursorDot.innerHTML = '<div style="transform:translate(-50%,-50%);width:' + (sz+4) + 'px;height:' + (sz+4) + 'px;border-radius:999px;border:2px solid ' + penColor + ';box-shadow:0 0 0 1px rgba(0,0,0,0.45);"></div>';
      } else if (p === 'crossdot') {
        const box = sz + 14;
        const inner = Math.max(3, Math.round(sz * 0.55));
        cursorDot.innerHTML = '<div style="transform:translate(-50%,-50%);position:relative;width:' + box + 'px;height:' + box + 'px;display:flex;align-items:center;justify-content:center;"><span style="position:absolute;width:100%;height:1.4px;background:' + penColor + ';opacity:0.75"></span><span style="position:absolute;height:100%;width:1.4px;background:' + penColor + ';opacity:0.75"></span><span style="width:' + inner + 'px;height:' + inner + 'px;border-radius:999px;background:' + penColor + '"></span></div>';
      } else if (p === 'glow') {
        cursorDot.innerHTML = '<div style="transform:translate(-50%,-50%);width:' + sz + 'px;height:' + sz + 'px;border-radius:999px;background:' + penColor + ';box-shadow:0 0 0 4px rgba(56,189,248,0.32),0 0 10px ' + penColor + ';"></div>';
      } else {
        cursorDot.innerHTML = '<div style="transform:translate(-50%,-50%);width:' + sz + 'px;height:' + sz + 'px;border-radius:999px;background:' + penColor + ';box-shadow:0 0 0 1.5px rgba(255,255,255,0.92);"></div>';
      }
    }
    renderCursorStyle();

    function drawStroke(c, s) {
      const pts = s.points;
      if (!pts.length) return;
      c.save();
      c.lineCap = 'round';
      c.lineJoin = 'round';
      c.strokeStyle = s.color;
      c.fillStyle = s.color;
      if (s.straight && pts.length >= 2) {
        c.lineWidth = s.width;
        c.beginPath();
        c.moveTo(pts[0].x, pts[0].y);
        c.lineTo(pts[pts.length - 1].x, pts[pts.length - 1].y);
        c.stroke();
        c.restore();
        return;
      }
      if (pts.length === 1) {
        c.beginPath();
        c.arc(pts[0].x, pts[0].y, Math.max(1, s.width * 0.5), 0, Math.PI * 2);
        c.fill();
        c.restore();
        return;
      }
      for (let i = 1; i < pts.length; i++) {
        const p0 = pts[i - 1], p1 = pts[i];
        const mx0 = i === 1 ? p0.x : (pts[i - 2].x + p0.x) / 2;
        const my0 = i === 1 ? p0.y : (pts[i - 2].y + p0.y) / 2;
        const mx1 = (p0.x + p1.x) / 2;
        const my1 = (p0.y + p1.y) / 2;
        const avgP = (p0.p + p1.p) / 2;
        c.lineWidth = Math.max(1, s.width * (0.45 + avgP * (cfg.pressureSensitivity || 0.9) * 0.95));
        c.beginPath();
        c.moveTo(mx0, my0);
        c.quadraticCurveTo(p0.x, p0.y, mx1, my1);
        c.stroke();
      }
      c.restore();
    }

    function rebuildStatic() {
      staticCtx.save();
      staticCtx.setTransform(dpr, 0, 0, dpr, 0, 0);
      staticCtx.clearRect(0, 0, W, H);
      for (const s of strokes) drawStroke(staticCtx, s);
      staticCtx.restore();
      presentFrame();
    }

    function presentFrame() {
      rafPending = false;
      ctx.save();
      ctx.setTransform(1, 0, 0, 1, 0, 0);
      ctx.clearRect(0, 0, canvas.width, canvas.height);
      ctx.drawImage(staticCanvas, 0, 0);
      if (activeStroke) {
        ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
        drawStroke(ctx, activeStroke);
      }
      ctx.restore();
    }

    function scheduleFrame() {
      if (!rafPending) {
        rafPending = true;
        requestAnimationFrame(presentFrame);
      }
    }

    function eraseNear(x, y) {
      const rSq = 18 * 18;
      const before = strokes.length;
      strokes = strokes.filter((s) => !s.points.some((p) => (p.x - x) ** 2 + (p.y - y) ** 2 <= rSq));
      if (strokes.length !== before) rebuildStatic();
    }

    let pointerDown = false;
    canvas.addEventListener('pointerenter', (e) => {
      cursorDot.style.transform = 'translate3d(' + e.clientX + 'px,' + e.clientY + 'px,0)';
      cursorDot.style.opacity = '1';
    });
    canvas.addEventListener('pointerleave', () => { cursorDot.style.opacity = '0'; });

    canvas.addEventListener('pointerdown', (e) => {
      canvas.setPointerCapture(e.pointerId);
      const isPenEraser = e.pointerType === 'pen' && (e.button === 5 || (e.buttons & 32) !== 0);
      const isRight = e.button === 2;
      pointerDown = true;
      if (mode === 'eraser' || isPenEraser || isRight) {
        eraseNear(e.clientX, e.clientY);
        activeStroke = null;
        return;
      }
      const p = e.pointerType === 'pen' ? Math.max(0.1, e.pressure || 0.5) : 0.5;
      activeStroke = {
        color: penColor,
        width: penWidth,
        straight: e.shiftKey,
        points: [{ x: e.clientX, y: e.clientY, p }]
      };
      scheduleFrame();
    });

    canvas.addEventListener('pointermove', (e) => {
      cursorDot.style.transform = 'translate3d(' + e.clientX + 'px,' + e.clientY + 'px,0)';
      cursorDot.style.opacity = '1';
      if (!pointerDown) return;
      const isPenEraser = e.pointerType === 'pen' && ((e.buttons & 32) !== 0);
      if (mode === 'eraser' || isPenEraser || !activeStroke) {
        eraseNear(e.clientX, e.clientY);
        return;
      }
      const events = typeof e.getCoalescedEvents === 'function' ? e.getCoalescedEvents() : [e];
      const smooth = cfg.smoothing || 0.45;
      for (const ev of events) {
        const pts = activeStroke.points;
        const last = pts[pts.length - 1];
        const p = ev.pointerType === 'pen' ? Math.max(0.08, ev.pressure || 0.5) : 0.5;
        const nx = last.x + (ev.clientX - last.x) * (1 - smooth * 0.55);
        const ny = last.y + (ev.clientY - last.y) * (1 - smooth * 0.55);
        if (Math.hypot(nx - last.x, ny - last.y) < 1.2) continue;
        if (activeStroke.straight) {
          activeStroke.points = [pts[0], { x: ev.clientX, y: ev.clientY, p }];
        } else {
          pts.push({ x: nx, y: ny, p });
        }
      }
      scheduleFrame();
    });

    function finishStroke() {
      pointerDown = false;
      if (activeStroke) {
        strokes.push(activeStroke);
        staticCtx.save();
        staticCtx.setTransform(dpr, 0, 0, dpr, 0, 0);
        drawStroke(staticCtx, activeStroke);
        staticCtx.restore();
        activeStroke = null;
        presentFrame();
      }
    }
    canvas.addEventListener('pointerup', finishStroke);
    canvas.addEventListener('pointercancel', finishStroke);
    window.addEventListener('contextmenu', (e) => e.preventDefault());

    document.querySelectorAll('.swatch').forEach((el) => {
      el.addEventListener('click', () => {
        document.querySelectorAll('.swatch').forEach((s) => s.classList.remove('active'));
        el.classList.add('active');
        penColor = el.dataset.color;
        mode = 'pen';
        document.getElementById('btn-eraser').classList.remove('active');
        renderCursorStyle();
      });
    });

    document.getElementById('btn-eraser').addEventListener('click', (e) => {
      mode = mode === 'eraser' ? 'pen' : 'eraser';
      e.currentTarget.classList.toggle('active', mode === 'eraser');
      renderCursorStyle();
    });
    document.getElementById('btn-undo').addEventListener('click', () => { strokes.pop(); rebuildStatic(); });
    document.getElementById('btn-clear').addEventListener('click', () => { strokes = []; rebuildStatic(); });
    document.getElementById('btn-tint-tone').addEventListener('click', (e) => {
      tintTone = tintTone === 'white' ? 'dark' : 'white';
      e.currentTarget.textContent = tintTone === 'white' ? '白底' : '暗底';
      applyTint();
    });

    const slider = document.getElementById('opacity-slider');
    const opVal = document.getElementById('opacity-val');
    slider.addEventListener('input', () => {
      tintOpacity = Number(slider.value);
      opVal.textContent = tintOpacity + '%';
      applyTint();
    });

    const bar = document.getElementById('bar');
    const grip = document.getElementById('grip');
    let draggingBar = false, bx = 0, by = 0, barL = 0, barT = 0;
    grip.addEventListener('mousedown', (e) => {
      draggingBar = true;
      const r = bar.getBoundingClientRect();
      bar.style.transform = 'none';
      bar.style.left = r.left + 'px';
      bar.style.top = r.top + 'px';
      barL = r.left; barT = r.top;
      bx = e.clientX; by = e.clientY;
    });
    window.addEventListener('mousemove', (e) => {
      if (!draggingBar) return;
      bar.style.left = (barL + e.clientX - bx) + 'px';
      bar.style.top = (barT + e.clientY - by) + 'px';
    });
    window.addEventListener('mouseup', () => { draggingBar = false; });

    function submitSave(closeAfter) {
      bridge.submitOverlaySave({
        inkDataUrl: canvas.toDataURL('image/png'),
        bgTintRgba: getTintRgba(),
        hasStrokes: strokes.length > 0,
        closeAfter,
        frozenBgDataUrl,
        targetSubjectId: selectedSubjectId,
        targetSubjectName: selectedSubjectName
      });
    }

    saveBtn.addEventListener('click', () => submitSave(false));

    window.addEventListener('keydown', (e) => {
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'z') {
        e.preventDefault();
        strokes.pop();
        rebuildStatic();
      }
    });

    bridge.onOverlaySubject((info) => {
      if (Array.isArray(info.subjects) && info.subjects.length) {
        subjectsList = info.subjects;
      }
      if (!userPickedSubject) {
        selectedSubjectId = info.subjectId;
        selectedSubjectName = info.subjectName;
      }
      renderSubjectOptions();
    });
    bridge.onOverlayRequestExitSave(() => submitSave(true));

    bridge.onOverlayComposite((data) => {
      const bgImg = new Image();
      const inkImg = new Image();
      let loaded = 0;
      let failed = false;
      function fail(reason) {
        if (failed) return;
        failed = true;
        bridge.sendCompositeDone({
          mergedDataUrl: null,
          closeAfter: data.closeAfter,
          targetSubjectId: data.targetSubjectId,
          targetSubjectName: data.targetSubjectName,
          error: reason
        });
      }
      function tryMerge() {
        if (failed) return;
        loaded++;
        if (loaded < 2) return;
        try {
          const out = document.createElement('canvas');
          out.width = bgImg.naturalWidth || canvas.width;
          out.height = bgImg.naturalHeight || canvas.height;
          const octx = out.getContext('2d');
          octx.drawImage(bgImg, 0, 0, out.width, out.height);
          if (data.bgTintRgba) {
            octx.fillStyle = data.bgTintRgba;
            octx.fillRect(0, 0, out.width, out.height);
          }
          // 保持 1:1 顶部对齐（透明画布高度比物理屏小 2px，不拉伸错位）
          const drawInkH = inkImg.naturalHeight ? Math.min(out.height, inkImg.naturalHeight) : out.height;
          octx.drawImage(inkImg, 0, 0, out.width, drawInkH);
          bridge.sendCompositeDone({
            mergedDataUrl: out.toDataURL('image/png'),
            closeAfter: data.closeAfter,
            targetSubjectId: data.targetSubjectId,
            targetSubjectName: data.targetSubjectName
          });
        } catch (err) {
          fail(err && err.message ? err.message : 'canvas_export_failed');
        }
      }
      bgImg.onload = tryMerge;
      inkImg.onload = tryMerge;
      bgImg.onerror = () => fail('bg_image_decode_failed');
      inkImg.onerror = () => fail('ink_image_decode_failed');
      bgImg.src = data.bgDataUrl;
      inkImg.src = data.inkDataUrl;
    });

    let tTimer = null;
    function showLocalToast(msg) {
      toastEl.textContent = msg;
      toastEl.style.opacity = '1';
      if (tTimer) clearTimeout(tTimer);
      tTimer = setTimeout(() => { toastEl.style.opacity = '0'; }, 2200);
    }
    bridge.onOverlayToast((msg) => showLocalToast(msg));

    // ==================== 悬浮窗内「截图问AI」完整交互 ====================
    const askPanel = document.getElementById('ask-panel');
    const askHeader = document.getElementById('ask-header');
    const askTitleEl = document.getElementById('ask-title');
    const askMessagesEl = document.getElementById('ask-messages');
    const askPreviewRow = document.getElementById('ask-preview-row');
    const askPreviewImg = document.getElementById('ask-preview-img');
    const askInput = document.getElementById('ask-input');
    const askSendBtn = document.getElementById('btn-ask-send');
    const askAiBtn = document.getElementById('btn-ask-ai');

    let askPendingImage = null;
    let askMode = 'explain';
    let askActiveReqId = null;
    let askStreamingBubble = null;
    let askStreamText = '';
    let askStreamThinking = '';
    let askHasUserMsg = false;

    const askModeDefaults = {
      explain: '请结合画面中我圈出/标注的内容，清晰讲解解题思路与关键步骤。',
      check_careless: '请仔细核对画面中我写的过程，指出最先出现的符号、计算或思路马虎点。',
      hint: '我在这里卡住了，请只给我下一步切入思路提示，先别直接剧透完整答案。',
      chat: '请结合画面回答我的问题：'
    };

    function escapeHtml(s) {
      return String(s || '')
        .replace(/&/g, '&amp;')
        .replace(/</g, '&lt;')
        .replace(/>/g, '&gt;');
    }

    function renderSimpleMarkdown(md) {
      const src = String(md || '');
      const fenceRe = new RegExp('(\\\\x60\\\\x60\\\\x60[\\\\s\\\\S]*?\\\\x60\\\\x60\\\\x60)', 'g');
      const blocks = src.split(fenceRe);
      return blocks.map((blk, i) => {
        if (i % 2 === 1) {
          const code = blk
            .replace(new RegExp('^\\\\x60\\\\x60\\\\x60[^\\\\n]*\\\\n?'), '')
            .replace(new RegExp('\\\\x60\\\\x60\\\\x60$'), '');
          return '<pre><code>' + escapeHtml(code) + '</code></pre>';
        }
        let html = escapeHtml(blk);
        html = html.replace(/\\$\\$([\\s\\S]*?)\\$\\$/g, '<div class="math-block">$1</div>');
        html = html.replace(/\\\\\\[([\\s\\S]*?)\\\\\\]/g, '<div class="math-block">$1</div>');
        html = html.replace(/\\$([^$\\n]+?)\\$/g, '<span class="math-inline">$1</span>');
        html = html.replace(/\\\\\\(([^)\\n]+?)\\\\\\)/g, '<span class="math-inline">$1</span>');
        html = html.replace(/((?:^\\|.+\\|\\s*$\\n?){2,})/gm, (tbl) => {
          const rows = tbl.trim().split('\\n').map((r) => r.trim()).filter(Boolean);
          if (rows.length < 2 || !/^\\|[\\s:|\\-]+\\|$/.test(rows[1])) return tbl;
          const parseRow = (r) => r.replace(/^\\||\\|$/g, '').split('|').map((c) => c.trim());
          const head = parseRow(rows[0]).map((c) => '<th>' + c + '</th>').join('');
          const body = rows.slice(2).map((r) => '<tr>' + parseRow(r).map((c) => '<td>' + c + '</td>').join('') + '</tr>').join('');
          return '<table><thead><tr>' + head + '</tr></thead><tbody>' + body + '</tbody></table>';
        });
        html = html.replace(/^###\\s+(.+)$/gm, '<h3>$1</h3>');
        html = html.replace(/^##\\s+(.+)$/gm, '<h2>$1</h2>');
        html = html.replace(/^#\\s+(.+)$/gm, '<h1>$1</h1>');
        html = html.replace(/\\*\\*([^*]+)\\*\\*/g, '<strong>$1</strong>');
        html = html.replace(new RegExp('\\\\x60([^\\\\x60\\\\n]+)\\\\x60', 'g'), '<code>$1</code>');
        html = html.replace(/^\\s*[-*]\\s+(.+)$/gm, '<li>$1</li>');
        html = html.replace(/(<li>[\\s\\S]*?<\\/li>)/g, '<ul>$1</ul>');
        html = html.replace(/<\\/ul>\\s*<ul>/g, '');
        html = html.replace(/\\n/g, '<br/>');
        return html;
      }).join('');
    }

    function setAskPreview(dataUrl) {
      askPendingImage = dataUrl || null;
      if (askPendingImage) {
        askPreviewImg.src = askPendingImage;
        askPreviewRow.classList.add('has-img');
      } else {
        askPreviewImg.src = '';
        askPreviewRow.classList.remove('has-img');
      }
    }

    async function captureScreenWithInk() {
      const bgDataUrl = frozenBgDataUrl || (await bridge.requestFreezeFrame());
      const inkDataUrl = canvas.toDataURL('image/png');
      if (!bgDataUrl) return inkDataUrl;
      return new Promise((resolve) => {
        const bgImg = new Image();
        const inkImg = new Image();
        let loaded = 0;
        const done = () => {
          loaded++;
          if (loaded < 2) return;
          try {
            const out = document.createElement('canvas');
            out.width = bgImg.naturalWidth || canvas.width;
            out.height = bgImg.naturalHeight || canvas.height;
            const octx = out.getContext('2d');
            octx.drawImage(bgImg, 0, 0, out.width, out.height);
            const tint = getTintRgba();
            if (tint) { octx.fillStyle = tint; octx.fillRect(0, 0, out.width, out.height); }
            const drawInkH = inkImg.naturalHeight ? Math.min(out.height, inkImg.naturalHeight) : out.height;
            octx.drawImage(inkImg, 0, 0, out.width, drawInkH);
            resolve(out.toDataURL('image/png'));
          } catch {
            resolve(bgDataUrl);
          }
        };
        bgImg.onload = done;
        inkImg.onload = done;
        bgImg.onerror = () => resolve(inkDataUrl);
        inkImg.onerror = () => resolve(bgDataUrl);
        bgImg.src = bgDataUrl;
        inkImg.src = inkDataUrl;
      });
    }

    async function openAskPanelWithCapture(prefillDefault) {
      const prevPanelVisible = askPanel.classList.contains('open');
      if (prevPanelVisible) askPanel.style.opacity = '0';
      askAiBtn.textContent = '截取中...';
      try {
        const snap = await captureScreenWithInk();
        setAskPreview(snap);
      } finally {
        askAiBtn.textContent = '✨ 截图问AI';
        askPanel.style.opacity = '1';
      }
      askTitleEl.textContent = '✨ 屏幕草稿伴学 · ' + selectedSubjectName;
      askPanel.classList.add('open');
      bridge.focusOverlayCanvas();
      if (prefillDefault && !askInput.value.trim()) {
        askInput.value = askModeDefaults[askMode] || askModeDefaults.explain;
      }
      setTimeout(() => {
        askInput.focus();
        if (prefillDefault) askInput.select();
      }, 30);
    }

    askAiBtn.addEventListener('click', () => void openAskPanelWithCapture(true));
    document.getElementById('btn-ask-recap').addEventListener('click', () => void openAskPanelWithCapture(false));
    document.getElementById('btn-ask-drop-img').addEventListener('click', () => setAskPreview(null));
    document.getElementById('btn-ask-close').addEventListener('click', () => askPanel.classList.remove('open'));
    document.getElementById('btn-ask-clear').addEventListener('click', () => {
      askMessagesEl.innerHTML = '<div style="font-size:12px;opacity:0.65;text-align:center;padding:18px 8px">已清屏，随时重截画面或继续追问～</div>';
      askHasUserMsg = false;
    });

    document.querySelectorAll('.mode-chip').forEach((chip) => {
      chip.addEventListener('click', () => {
        document.querySelectorAll('.mode-chip').forEach((c) => c.classList.remove('active'));
        chip.classList.add('active');
        const prevDefault = askModeDefaults[askMode];
        askMode = chip.dataset.mode || 'explain';
        if (!askInput.value.trim() || askInput.value.trim() === prevDefault) {
          askInput.value = askModeDefaults[askMode] || '';
          askInput.focus();
          askInput.select();
        }
      });
    });

    // 拖动悬浮问答窗
    let draggingAsk = false, ax = 0, ay = 0, aL = 0, aT = 0;
    askHeader.addEventListener('mousedown', (e) => {
      if (e.target.closest('button')) return;
      draggingAsk = true;
      const r = askPanel.getBoundingClientRect();
      askPanel.style.right = 'auto';
      askPanel.style.left = r.left + 'px';
      askPanel.style.top = r.top + 'px';
      aL = r.left; aT = r.top; ax = e.clientX; ay = e.clientY;
    });
    window.addEventListener('mousemove', (e) => {
      if (!draggingAsk) return;
      askPanel.style.left = Math.max(8, Math.min(window.innerWidth - 120, aL + e.clientX - ax)) + 'px';
      askPanel.style.top = Math.max(8, Math.min(window.innerHeight - 80, aT + e.clientY - ay)) + 'px';
    });
    window.addEventListener('mouseup', () => { draggingAsk = false; });

    function renderStreamingBubble() {
      if (!askStreamingBubble) return;
      let html = '';
      if (askStreamThinking) {
        html += '<details class="ask-think"><summary>思考过程（点击展开）</summary><pre>' + escapeHtml(askStreamThinking) + '</pre></details>';
      }
      if (askStreamText) {
        html += '<div class="ask-md">' + renderSimpleMarkdown(askStreamText) + '</div>';
      } else {
        html += '<div style="opacity:0.7;font-size:12px">导师正在思考与解答中...</div>';
      }
      askStreamingBubble.innerHTML = html;
      askMessagesEl.scrollTop = askMessagesEl.scrollHeight;
    }

    async function sendAskMessage() {
      if (askActiveReqId) {
        bridge.stopOverlayMentor(askActiveReqId);
        askActiveReqId = null;
        askSendBtn.textContent = '发送';
        return;
      }
      const txt = (askInput.value || '').trim() || (askPendingImage ? askModeDefaults[askMode] : '');
      if (!txt) return;

      if (!askHasUserMsg) {
        askMessagesEl.innerHTML = '';
        askHasUserMsg = true;
      }

      const imgToSend = askPendingImage;
      const userDiv = document.createElement('div');
      userDiv.className = 'ask-msg user';
      userDiv.innerHTML = (imgToSend ? '<img class="thumb" src="' + imgToSend + '" />' : '') + '<div>' + escapeHtml(txt).replace(/\\n/g, '<br/>') + '</div>';
      askMessagesEl.appendChild(userDiv);

      const aiDiv = document.createElement('div');
      aiDiv.className = 'ask-msg assistant';
      aiDiv.innerHTML = '<div style="opacity:0.7;font-size:12px">导师正在分析画面并思考中...</div>';
      askMessagesEl.appendChild(aiDiv);
      askMessagesEl.scrollTop = askMessagesEl.scrollHeight;

      askInput.value = '';
      setAskPreview(null);

      const reqId = 'ov_' + Date.now().toString(36);
      askActiveReqId = reqId;
      askStreamingBubble = aiDiv;
      askStreamText = '';
      askStreamThinking = '';
      askSendBtn.textContent = '停止';

      const res = await bridge.askOverlayMentor({
        requestId: reqId,
        mode: askMode,
        userText: txt,
        imageDataUrl: imgToSend,
        subjectId: selectedSubjectId,
        subjectName: selectedSubjectName
      });
      if (!res || !res.accepted) {
        askActiveReqId = null;
        askSendBtn.textContent = '发送';
        aiDiv.innerHTML = '<div style="color:#fda4af">发送失败：' + escapeHtml((res && res.error) || '未知错误') + '</div>';
      }
    }

    askSendBtn.addEventListener('click', () => void sendAskMessage());
    askInput.addEventListener('keydown', (e) => {
      e.stopPropagation();
      if (e.key === 'Enter' && !e.shiftKey) {
        e.preventDefault();
        void sendAskMessage();
      }
    });

    bridge.onOverlayAiStream((ev) => {
      if (!ev || ev.requestId !== askActiveReqId) return;
      if (ev.type === 'thinking' && ev.text) {
        askStreamThinking += ev.text;
        renderStreamingBubble();
      } else if (ev.type === 'delta' && ev.text) {
        askStreamText += ev.text;
        renderStreamingBubble();
      } else if (ev.type === 'error') {
        askStreamText += '\\n\\n**报错**：' + (ev.error || '请求失败');
        renderStreamingBubble();
        askActiveReqId = null;
        askSendBtn.textContent = '发送';
      } else if (ev.type === 'done') {
        if (!askStreamText.trim()) {
          askStreamText = '（已完成回复，可在主窗口查看完整记录）';
        }
        renderStreamingBubble();
        askActiveReqId = null;
        askSendBtn.textContent = '发送';
      }
    });
  </script>
</body>
</html>`

    void win.loadURL(`data:text/html;charset=utf-8,${encodeURIComponent(html)}`)
    this.canvasWin = win

    if (this.ballWin && !this.ballWin.isDestroyed()) {
      this.ballWin.webContents.send('cwk:ball-state', true)
      setTimeout(() => {
        if (this.ballWin && !this.ballWin.isDestroyed()) {
          this.ballWin.setAlwaysOnTop(true, 'screen-saver')
          this.ballWin.moveTop()
        }
      }, 120)
    }
  }

  private closeTransparentCanvas(): void {
    if (this.canvasWin && !this.canvasWin.isDestroyed()) {
      this.canvasWin.close()
    }
    this.canvasWin = null
    if (this.ballWin && !this.ballWin.isDestroyed()) {
      this.ballWin.webContents.send('cwk:ball-state', false)
    }
  }

  private async captureUnderlyingDisplay(): Promise<string | null> {
    if (!this.canvasWin || this.canvasWin.isDestroyed()) return null
    const bounds = this.canvasWin.getBounds()
    const display = screen.getDisplayNearestPoint({ x: bounds.x + 20, y: bounds.y + 20 })
    const scaleFactor = display.scaleFactor || 1
    const width = Math.round(display.bounds.width * scaleFactor)
    const height = Math.round(display.bounds.height * scaleFactor)

    this.canvasWin.setOpacity(0)
    if (this.ballWin && !this.ballWin.isDestroyed()) {
      this.ballWin.setOpacity(0)
    }
    await new Promise((r) => setTimeout(r, 85))

    try {
      const sources = await desktopCapturer.getSources({
        types: ['screen'],
        thumbnailSize: { width, height }
      })
      const matched = sources.find((s) => s.display_id === String(display.id)) || sources[0]
      return matched ? matched.thumbnail.toDataURL() : null
    } catch (err) {
      logger.error('overlayManager', '截取定格画面失败', err)
      return null
    } finally {
      if (this.canvasWin && !this.canvasWin.isDestroyed()) {
        this.canvasWin.setOpacity(1)
      }
      if (this.ballWin && !this.ballWin.isDestroyed()) {
        this.ballWin.setOpacity(1)
        this.ballWin.setAlwaysOnTop(true, 'screen-saver')
      }
    }
  }

  private async handleSaveComposite(req: OverlaySaveRequest): Promise<void> {
    // 若一笔未画就右键退出，则不存空图，立刻 resolve exit Promise
    if (req.closeAfter && !req.hasStrokes) {
      this.closeTransparentCanvas()
      this.settlePendingExit()
      return
    }
    if (this.isSaving) {
      if (this.canvasWin && !this.canvasWin.isDestroyed() && !req.closeAfter) {
        this.canvasWin.webContents.send('cwk:overlay-saved-toast', '正在保存中，请稍候…')
      }
      return
    }

    if (!this.canvasWin || this.canvasWin.isDestroyed()) {
      this.settlePendingExit()
      return
    }

    this.isSaving = true
    // 4 秒安全看门狗：无论发生什么异常绝不永久锁死 isSaving
    this.saveSafetyTimer = setTimeout(() => {
      logger.error('overlayManager', '保存合成超时（4s），已强制释放 isSaving 锁')
      this.clearSaveLock()
      if (req.closeAfter) {
        this.closeTransparentCanvas()
        this.settlePendingExit()
      } else {
        if (this.canvasWin && !this.canvasWin.isDestroyed()) {
          this.canvasWin.setOpacity(1)
          this.canvasWin.webContents.send('cwk:overlay-saved-toast', '保存超时，请重试')
        }
        if (this.ballWin && !this.ballWin.isDestroyed()) {
          this.ballWin.setOpacity(1)
        }
      }
    }, 4000)

    try {
      let bgDataUrl = req.frozenBgDataUrl || null
      if (!bgDataUrl) {
        const bounds = this.canvasWin.getBounds()
        const display = screen.getDisplayNearestPoint({ x: bounds.x + 20, y: bounds.y + 20 })
        const scaleFactor = display.scaleFactor || 1
        const width = Math.round(display.bounds.width * scaleFactor)
        const height = Math.round(display.bounds.height * scaleFactor)

        this.canvasWin.setOpacity(0)
        if (this.ballWin && !this.ballWin.isDestroyed()) {
          this.ballWin.setOpacity(0)
        }
        await new Promise((r) => setTimeout(r, 85))

        const sources = await desktopCapturer.getSources({
          types: ['screen'],
          thumbnailSize: { width, height }
        })
        const matched = sources.find((s) => s.display_id === String(display.id)) || sources[0]
        if (!matched) {
          throw new Error('desktopCapturer 未返回匹配显示器画面')
        }
        bgDataUrl = matched.thumbnail.toDataURL()
      }
      if (this.canvasWin && !this.canvasWin.isDestroyed()) {
        this.canvasWin.webContents.send('cwk:overlay-composite', {
          bgDataUrl,
          inkDataUrl: req.inkDataUrl,
          bgTintRgba: req.bgTintRgba,
          closeAfter: req.closeAfter,
          targetSubjectId: req.targetSubjectId,
          targetSubjectName: req.targetSubjectName
        })
      } else {
        this.clearSaveLock()
        this.settlePendingExit()
      }
    } catch (err) {
      logger.error('overlayManager', '抓底层屏幕失败', err)
      this.clearSaveLock()
      if (req.closeAfter) {
        this.closeTransparentCanvas()
        this.settlePendingExit()
      } else {
        if (this.canvasWin && !this.canvasWin.isDestroyed()) {
          this.canvasWin.setOpacity(1)
          this.canvasWin.webContents.send('cwk:overlay-saved-toast', '抓取底层画面失败，请重试')
        }
        if (this.ballWin && !this.ballWin.isDestroyed()) {
          this.ballWin.setOpacity(1)
        }
      }
    }
  }
}
