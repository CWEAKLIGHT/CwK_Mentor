import { BrowserWindow, desktopCapturer, ipcMain, screen } from 'electron'
import type { GalleryItem, SubjectId } from '../shared/types'
import type { VaultStore } from './vault/vaultStore'

interface OverlaySaveRequest {
  inkDataUrl: string
  bgTintRgba: string
  hasStrokes: boolean
  closeAfter: boolean
}

/**
 * 悬浮球 + 全屏透明压感绘画模式管理器
 * 严格交互约定：
 * - 全局快捷键（默认 Alt+M）或中键悬浮球：切换主窗口 / 悬浮球
 * - 左键悬浮球：打开全屏透明画布（拖拽则移动球位置）
 * - 右键悬浮球：退出全屏透明画布，若有笔迹则自动合成保存至当前科目图库；若无笔迹则不存空图
 */
export class FloatingOverlayManager {
  private vault: VaultStore
  private getMainWindow: () => BrowserWindow | null
  private currentSubjectId: SubjectId = 'circuits'
  private currentSubjectName = '电路分析'

  private ballWin: BrowserWindow | null = null
  private canvasWin: BrowserWindow | null = null
  private isFloatingMode = false
  private isSaving = false

  constructor(vault: VaultStore, getMainWindow: () => BrowserWindow | null) {
    this.vault = vault
    this.getMainWindow = getMainWindow
    this.registerIpc()
  }

  setCurrentSubject(subjectId: SubjectId, subjectName: string): void {
    this.currentSubjectId = subjectId
    this.currentSubjectName = subjectName
    if (this.canvasWin && !this.canvasWin.isDestroyed()) {
      this.canvasWin.webContents.send('cwk:overlay-subject', {
        subjectId,
        subjectName
      })
    }
  }

  private registerIpc(): void {
    ipcMain.on('cwk:ball-move', (_ev, dx: number, dy: number) => {
      if (!this.ballWin || this.ballWin.isDestroyed()) return
      const [bx, by] = this.ballWin.getPosition()
      this.ballWin.setPosition(Math.round(bx + dx), Math.round(by + dy))
    })

    ipcMain.on('cwk:ball-left-click', () => {
      this.openTransparentCanvas()
    })

    ipcMain.on('cwk:ball-middle-click', () => {
      void this.exitFloatingMode()
    })

    ipcMain.on('cwk:ball-right-click', () => {
      // 仅在全屏绘画模式打开时，右键关闭画布并按规则自动保存
      if (this.canvasWin && !this.canvasWin.isDestroyed()) {
        this.canvasWin.webContents.send('cwk:overlay-request-exit-save')
      }
    })

    ipcMain.on('cwk:overlay-save-submit', (_ev, req: OverlaySaveRequest) => {
      void this.handleSaveComposite(req)
    })

    ipcMain.on('cwk:overlay-composite-done', (_ev, payload: { mergedDataUrl: string; closeAfter: boolean }) => {
      try {
        const item: GalleryItem = this.vault.addGalleryItem(
          this.currentSubjectId,
          payload.mergedDataUrl
        )
        const mainWin = this.getMainWindow()
        if (mainWin && !mainWin.isDestroyed()) {
          mainWin.webContents.send('cwk:gallery-updated', item)
        }
        if (this.canvasWin && !this.canvasWin.isDestroyed() && !payload.closeAfter) {
          this.canvasWin.webContents.send('cwk:overlay-saved-toast', `已保存至「${this.currentSubjectName}」图库`)
        }
      } finally {
        this.isSaving = false
        if (payload.closeAfter) {
          this.closeTransparentCanvas()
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
    })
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

  async exitFloatingMode(): Promise<void> {
    // 若全屏画布正在打开，先关闭（若有笔迹也会触发自动保存）
    if (this.canvasWin && !this.canvasWin.isDestroyed()) {
      this.canvasWin.webContents.send('cwk:overlay-request-exit-save')
      await new Promise((r) => setTimeout(r, 320))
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
      frame: false,
      transparent: true,
      alwaysOnTop: true,
      skipTaskbar: true,
      resizable: false,
      maximizable: false,
      minimizable: false,
      hasShadow: false,
      focusable: false,
      webPreferences: {
        nodeIntegration: true,
        contextIsolation: false
      }
    })

    win.setAlwaysOnTop(true, 'screen-saver')
    win.on('closed', () => {
      if (this.ballWin === win) this.ballWin = null
    })

    const html = `<!doctype html>
<html>
<head>
<meta charset="utf-8" />
<style>
  html, body {
    margin: 0; padding: 0; width: 100vw; height: 100vh;
    overflow: hidden; background: transparent; user-select: none;
    display: flex; align-items: center; justify-content: center;
  }
  #ball {
    width: 52px; height: 52px; border-radius: 999px;
    background: linear-gradient(145deg, rgba(15, 23, 42, 0.92), rgba(30, 41, 59, 0.92));
    border: 1.5px solid rgba(56, 189, 248, 0.55);
    box-shadow: 0 6px 18px rgba(0, 0, 0, 0.32), inset 0 1px 0 rgba(255,255,255,0.18);
    display: flex; align-items: center; justify-content: center;
    cursor: pointer; transition: transform 120ms ease, border-color 150ms ease, box-shadow 150ms ease;
  }
  #ball:hover { transform: scale(1.06); border-color: rgba(56, 189, 248, 0.95); }
  #ball.drawing {
    border-color: #38bdf8;
    box-shadow: 0 0 0 4px rgba(56, 189, 248, 0.28), 0 6px 18px rgba(0, 0, 0, 0.35);
  }
  svg { width: 22px; height: 22px; color: #e0f2fe; pointer-events: none; }
</style>
</head>
<body>
  <div id="ball" title="左键：打开全屏透明画布 | 右键：退出绘画并自动保存 | 中键：回到主界面 | 拖拽：移动">
    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">
      <path d="M12 19l7-7 3 3-7 7-3-3z"/>
      <path d="M18 13l-1.5-7.5L2 2l3.5 14.5L13 18l5-5z"/>
      <path d="M2 2l7.586 7.586"/>
      <circle cx="11" cy="11" r="2"/>
    </svg>
  </div>
  <script>
    const { ipcRenderer } = require('electron');
    const ball = document.getElementById('ball');
    let down = false, moved = false, lastX = 0, lastY = 0;

    ipcRenderer.on('cwk:ball-state', (_e, drawing) => {
      ball.classList.toggle('drawing', Boolean(drawing));
    });

    ball.addEventListener('mousedown', (e) => {
      if (e.button === 1) {
        e.preventDefault();
        ipcRenderer.send('cwk:ball-middle-click');
        return;
      }
      if (e.button === 2) {
        e.preventDefault();
        ipcRenderer.send('cwk:ball-right-click');
        return;
      }
      if (e.button === 0) {
        down = true;
        moved = false;
        lastX = e.screenX;
        lastY = e.screenY;
      }
    });

    window.addEventListener('mousemove', (e) => {
      if (!down) return;
      const dx = e.screenX - lastX;
      const dy = e.screenY - lastY;
      if (Math.abs(dx) > 2 || Math.abs(dy) > 2) moved = true;
      if (moved) {
        ipcRenderer.send('cwk:ball-move', dx, dy);
        lastX = e.screenX;
        lastY = e.screenY;
      }
    });

    window.addEventListener('mouseup', (e) => {
      if (!down) return;
      down = false;
      if (!moved && e.button === 0) {
        ipcRenderer.send('cwk:ball-left-click');
      }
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
      this.canvasWin.show()
      this.canvasWin.focus()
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

    const win = new BrowserWindow({
      x: display.bounds.x,
      y: display.bounds.y,
      width: display.bounds.width,
      height: display.bounds.height,
      frame: false,
      transparent: true,
      alwaysOnTop: true,
      skipTaskbar: true,
      resizable: false,
      movable: false,
      fullscreenable: false,
      enableLargerThanScreen: true,
      hasShadow: false,
      webPreferences: {
        nodeIntegration: true,
        contextIsolation: false
      }
    })

    // 画布层级低于悬浮球，保证悬浮球永远浮在最上方可右键收工
    win.setAlwaysOnTop(true, 'floating')
    win.on('closed', () => {
      if (this.canvasWin === win) this.canvasWin = null
      if (this.ballWin && !this.ballWin.isDestroyed()) {
        this.ballWin.webContents.send('cwk:ball-state', false)
      }
    })

    const initCfg = JSON.stringify({
      subjectId: this.currentSubjectId,
      subjectName: this.currentSubjectName,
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
  #tint {
    position: fixed; inset: 0; pointer-events: none;
    background: rgba(255, 255, 255, 0);
  }
  canvas {
    position: fixed; inset: 0; width: 100vw; height: 100vh;
    touch-action: none; cursor: none !important;
  }
  #cursor-dot {
    position: fixed; top: 0; left: 0; pointer-events: none; z-index: 50;
    will-change: transform; opacity: 0; transition: opacity 60ms ease;
  }
  #bar {
    position: fixed; top: 18px; left: 50%; transform: translateX(-50%);
    z-index: 40; display: flex; align-items: center; gap: 6px;
    padding: 6px 10px; border-radius: 16px;
    background: rgba(15, 23, 42, 0.88); color: #f8fafc;
    border: 1px solid rgba(255, 255, 255, 0.14);
    box-shadow: 0 10px 28px rgba(0, 0, 0, 0.32);
    backdrop-filter: blur(10px); font-size: 12px;
  }
  .drag-grip {
    cursor: move; opacity: 0.55; padding: 2px 4px; font-weight: 700; letter-spacing: 1px;
  }
  .btn {
    border: none; background: transparent; color: #e2e8f0;
    padding: 5px 8px; border-radius: 10px; cursor: pointer;
    font-size: 12px; display: inline-flex; align-items: center; gap: 4px;
    transition: background 120ms ease;
  }
  .btn:hover { background: rgba(255,255,255,0.12); }
  .btn.active { background: rgba(56, 189, 248, 0.28); color: #7dd3fc; font-weight: 600; }
  .btn.save {
    background: #0284c7; color: #fff; font-weight: 600; padding: 5px 12px;
  }
  .btn.save:hover { background: #0ea5e9; }
  .swatch {
    width: 16px; height: 16px; border-radius: 999px; border: 2px solid transparent;
    cursor: pointer; transition: transform 100ms ease;
  }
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
    <button class="btn save" id="btn-save">保存到图库</button>
  </div>

  <div id="toast"></div>

  <script>
    const { ipcRenderer } = require('electron');
    const cfg = ${initCfg};
    const canvas = document.getElementById('c');
    const ctx = canvas.getContext('2d');
    const tintEl = document.getElementById('tint');
    const cursorDot = document.getElementById('cursor-dot');
    const toastEl = document.getElementById('toast');
    const saveBtn = document.getElementById('btn-save');
    const dpr = window.devicePixelRatio || 1;

    function updateSaveLabel(name) {
      saveBtn.textContent = '存至「' + name + '」';
    }
    updateSaveLabel(cfg.subjectName);

    let W = window.innerWidth, H = window.innerHeight;
    canvas.width = Math.round(W * dpr);
    canvas.height = Math.round(H * dpr);

    let strokes = [];
    let activeStroke = null;
    let penColor = '#ef4444';
    let penWidth = 3;
    let mode = 'pen'; // 'pen' | 'eraser'
    let tintTone = 'white'; // 'white' | 'dark'
    let tintOpacity = 0;

    function getTintRgba() {
      const a = Number((tintOpacity / 100).toFixed(2));
      return tintTone === 'white' ? 'rgba(255,255,255,' + a + ')' : 'rgba(15,23,42,' + a + ')';
    }

    function applyTint() {
      tintEl.style.background = getTintRgba();
    }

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

    function redraw() {
      ctx.save();
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      ctx.clearRect(0, 0, W, H);
      for (const s of strokes) drawStroke(ctx, s);
      if (activeStroke) drawStroke(ctx, activeStroke);
      ctx.restore();
    }

    function eraseNear(x, y) {
      const rSq = 18 * 18;
      strokes = strokes.filter((s) => !s.points.some((p) => (p.x - x) ** 2 + (p.y - y) ** 2 <= rSq));
      redraw();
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
      redraw();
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
      const pts = activeStroke.points;
      const last = pts[pts.length - 1];
      const p = e.pointerType === 'pen' ? Math.max(0.08, e.pressure || 0.5) : 0.5;
      const smooth = cfg.smoothing || 0.45;
      const nx = last.x + (e.clientX - last.x) * (1 - smooth * 0.55);
      const ny = last.y + (e.clientY - last.y) * (1 - smooth * 0.55);
      if (Math.hypot(nx - last.x, ny - last.y) < 0.7) return;
      if (activeStroke.straight) {
        activeStroke.points = [pts[0], { x: e.clientX, y: e.clientY, p }];
      } else {
        pts.push({ x: nx, y: ny, p });
      }
      redraw();
    });

    function finishStroke() {
      pointerDown = false;
      if (activeStroke) {
        strokes.push(activeStroke);
        activeStroke = null;
        redraw();
      }
    }
    canvas.addEventListener('pointerup', finishStroke);
    canvas.addEventListener('pointercancel', finishStroke);
    window.addEventListener('contextmenu', (e) => e.preventDefault());

    // 控制条按钮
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

    document.getElementById('btn-undo').addEventListener('click', () => {
      strokes.pop();
      redraw();
    });

    document.getElementById('btn-clear').addEventListener('click', () => {
      strokes = [];
      redraw();
    });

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

    // 拖动顶部控制条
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
      ipcRenderer.send('cwk:overlay-save-submit', {
        inkDataUrl: canvas.toDataURL('image/png'),
        bgTintRgba: getTintRgba(),
        hasStrokes: strokes.length > 0,
        closeAfter
      });
    }

    saveBtn.addEventListener('click', () => submitSave(false));

    window.addEventListener('keydown', (e) => {
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'z') {
        e.preventDefault();
        strokes.pop();
        redraw();
      }
    });

    ipcRenderer.on('cwk:overlay-subject', (_e, info) => {
      updateSaveLabel(info.subjectName);
    });

    ipcRenderer.on('cwk:overlay-request-exit-save', () => {
      submitSave(true);
    });

    // 主进程抓到干净底层屏幕后发回，在此 1:1 叠合底层画面 + 透明底色 + 手绘笔迹
    ipcRenderer.on('cwk:overlay-composite', (_e, data) => {
      const bgImg = new Image();
      const inkImg = new Image();
      let loaded = 0;
      function tryMerge() {
        loaded++;
        if (loaded < 2) return;
        const out = document.createElement('canvas');
        out.width = bgImg.naturalWidth || canvas.width;
        out.height = bgImg.naturalHeight || canvas.height;
        const octx = out.getContext('2d');
        octx.drawImage(bgImg, 0, 0, out.width, out.height);
        if (data.bgTintRgba) {
          octx.fillStyle = data.bgTintRgba;
          octx.fillRect(0, 0, out.width, out.height);
        }
        octx.drawImage(inkImg, 0, 0, out.width, out.height);
        ipcRenderer.send('cwk:overlay-composite-done', {
          mergedDataUrl: out.toDataURL('image/png'),
          closeAfter: data.closeAfter
        });
      }
      bgImg.onload = tryMerge;
      inkImg.onload = tryMerge;
      bgImg.src = data.bgDataUrl;
      inkImg.src = data.inkDataUrl;
    });

    let tTimer = null;
    ipcRenderer.on('cwk:overlay-saved-toast', (_e, msg) => {
      toastEl.textContent = msg;
      toastEl.style.opacity = '1';
      if (tTimer) clearTimeout(tTimer);
      tTimer = setTimeout(() => { toastEl.style.opacity = '0'; }, 2200);
    });
  </script>
</body>
</html>`

    void win.loadURL(`data:text/html;charset=utf-8,${encodeURIComponent(html)}`)
    this.canvasWin = win

    if (this.ballWin && !this.ballWin.isDestroyed()) {
      this.ballWin.webContents.send('cwk:ball-state', true)
      // 确保悬浮球保持在全屏画布上方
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

  private async handleSaveComposite(req: OverlaySaveRequest): Promise<void> {
    // 严格遵守：若一笔未画就右键退出，则不存空图
    if (req.closeAfter && !req.hasStrokes) {
      this.closeTransparentCanvas()
      return
    }
    if (this.isSaving) return
    this.isSaving = true

    if (!this.canvasWin || this.canvasWin.isDestroyed()) {
      this.isSaving = false
      return
    }

    const bounds = this.canvasWin.getBounds()
    const display = screen.getDisplayNearestPoint({ x: bounds.x + 20, y: bounds.y + 20 })
    const scaleFactor = display.scaleFactor || 1
    const width = Math.round(display.bounds.width * scaleFactor)
    const height = Math.round(display.bounds.height * scaleFactor)

    // 瞬间隐去透明画布与悬浮球，抓干净的底层屏幕背景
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
      if (!matched) {
        this.isSaving = false
        if (req.closeAfter) this.closeTransparentCanvas()
        else {
          this.canvasWin?.setOpacity(1)
          this.ballWin?.setOpacity(1)
        }
        return
      }
      const bgDataUrl = matched.thumbnail.toDataURL()
      if (this.canvasWin && !this.canvasWin.isDestroyed()) {
        this.canvasWin.webContents.send('cwk:overlay-composite', {
          bgDataUrl,
          inkDataUrl: req.inkDataUrl,
          bgTintRgba: req.bgTintRgba,
          closeAfter: req.closeAfter
        })
      } else {
        this.isSaving = false
      }
    } catch {
      this.isSaving = false
      if (req.closeAfter) this.closeTransparentCanvas()
      else {
        this.canvasWin?.setOpacity(1)
        this.ballWin?.setOpacity(1)
      }
    }
  }
}
