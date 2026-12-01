import { BrowserWindow, desktopCapturer, ipcMain, screen } from 'electron'
import path from 'path'
import { logger } from './logger'

/**
 * 原生全局框选截屏：contextIsolation=true + nodeIntegration=false 安全隔离
 */
export async function captureScreenRegion(parentWindow: BrowserWindow | null): Promise<string | null> {
  const cursor = screen.getCursorScreenPoint()
  const display = screen.getDisplayNearestPoint(cursor)
  const scaleFactor = display.scaleFactor || 1
  const width = Math.round(display.bounds.width * scaleFactor)
  const height = Math.round(display.bounds.height * scaleFactor)

  const wasVisible = parentWindow?.isVisible() ?? false
  if (wasVisible && parentWindow && !parentWindow.isMinimized()) {
    parentWindow.setOpacity(0)
  }

  await new Promise((r) => setTimeout(r, 90))

  let screenshotDataUrl: string | null = null
  try {
    const sources = await desktopCapturer.getSources({
      types: ['screen'],
      thumbnailSize: { width, height }
    })
    const matched = sources.find((s) => s.display_id === String(display.id)) || sources[0]
    if (!matched) return null
    screenshotDataUrl = matched.thumbnail.toDataURL()
  } catch (err) {
    logger.error('capture', '抓取屏幕快照失败', err)
    return null
  } finally {
    if (wasVisible && parentWindow && !parentWindow.isDestroyed()) {
      parentWindow.setOpacity(1)
    }
  }

  if (!screenshotDataUrl) return null

  return new Promise<string | null>((resolve) => {
    const overlay = new BrowserWindow({
      x: display.bounds.x,
      y: display.bounds.y,
      width: display.bounds.width,
      height: display.bounds.height,
      frame: false,
      transparent: false,
      alwaysOnTop: true,
      skipTaskbar: true,
      resizable: false,
      movable: false,
      fullscreenable: false,
      enableLargerThanScreen: true,
      webPreferences: {
        preload: path.join(__dirname, '../preload/overlay.js'),
        nodeIntegration: false,
        contextIsolation: true,
        sandbox: false
      }
    })

    overlay.setAlwaysOnTop(true, 'screen-saver')

    let settled = false
    const finish = (result: string | null) => {
      if (settled) return
      settled = true
      ipcMain.removeListener('cwk:capture-done', onDone)
      if (!overlay.isDestroyed()) overlay.close()
      if (parentWindow && !parentWindow.isDestroyed()) {
        if (parentWindow.isMinimized()) parentWindow.restore()
        parentWindow.show()
        parentWindow.focus()
      }
      resolve(result)
    }

    const onDone = (_ev: Electron.IpcMainEvent, dataUrl: string | null) => finish(dataUrl)
    ipcMain.once('cwk:capture-done', onDone)
    overlay.on('closed', () => finish(null))

    const html = `<!doctype html>
<html>
<head>
<meta charset="utf-8" />
<style>
  html, body { margin:0; padding:0; width:100vw; height:100vh; overflow:hidden; cursor:crosshair; user-select:none; background:#000; }
  canvas { display:block; width:100vw; height:100vh; }
  .hint {
    position:fixed; top:16px; left:50%; transform:translateX(-50%);
    background:rgba(15,23,42,0.82); color:#f8fafc; font-family:"Segoe UI",sans-serif;
    font-size:13px; padding:7px 14px; border-radius:999px; pointer-events:none;
    border:1px solid rgba(255,255,255,0.18); backdrop-filter:blur(6px);
  }
</style>
</head>
<body>
  <canvas id="c"></canvas>
  <div class="hint">拖拽框选题目区域 · 松手即入画板 · Esc 或右键取消</div>
  <script>
    const bridge = window.cwkOverlay;
    const canvas = document.getElementById('c');
    const ctx = canvas.getContext('2d');
    const dpr = window.devicePixelRatio || 1;
    canvas.width = window.innerWidth * dpr;
    canvas.height = window.innerHeight * dpr;

    const img = new Image();
    let dragging = false, sx = 0, sy = 0, cx = 0, cy = 0;

    function render() {
      ctx.clearRect(0, 0, canvas.width, canvas.height);
      ctx.drawImage(img, 0, 0, canvas.width, canvas.height);
      ctx.fillStyle = 'rgba(15, 23, 42, 0.42)';
      ctx.fillRect(0, 0, canvas.width, canvas.height);
      if (dragging) {
        const x = Math.min(sx, cx) * dpr;
        const y = Math.min(sy, cy) * dpr;
        const w = Math.abs(cx - sx) * dpr;
        const h = Math.abs(cy - sy) * dpr;
        if (w > 2 && h > 2) {
          ctx.save();
          ctx.beginPath();
          ctx.rect(x, y, w, h);
          ctx.clip();
          ctx.drawImage(img, 0, 0, canvas.width, canvas.height);
          ctx.restore();
          ctx.strokeStyle = '#38bdf8';
          ctx.lineWidth = 2 * dpr;
          ctx.strokeRect(x, y, w, h);
        }
      }
    }

    bridge.onCaptureInit((src) => {
      img.onload = render;
      img.onerror = () => bridge.sendCaptureDone(null);
      img.src = src;
    });

    window.addEventListener('mousedown', (e) => {
      if (e.button === 2) { bridge.sendCaptureDone(null); return; }
      dragging = true;
      sx = cx = e.clientX;
      sy = cy = e.clientY;
      render();
    });
    window.addEventListener('mousemove', (e) => {
      if (!dragging) return;
      cx = e.clientX; cy = e.clientY;
      render();
    });
    window.addEventListener('mouseup', () => {
      if (!dragging) return;
      dragging = false;
      const x = Math.min(sx, cx) * dpr;
      const y = Math.min(sy, cy) * dpr;
      const w = Math.abs(cx - sx) * dpr;
      const h = Math.abs(cy - sy) * dpr;
      if (w < 12 || h < 12) {
        bridge.sendCaptureDone(null);
        return;
      }
      const scaleX = img.naturalWidth / canvas.width;
      const scaleY = img.naturalHeight / canvas.height;
      const out = document.createElement('canvas');
      out.width = Math.max(1, Math.round(w * scaleX));
      out.height = Math.max(1, Math.round(h * scaleY));
      out.getContext('2d').drawImage(
        img,
        x * scaleX, y * scaleY, w * scaleX, h * scaleY,
        0, 0, out.width, out.height
      );
      bridge.sendCaptureDone(out.toDataURL('image/png'));
    });
    window.addEventListener('keydown', (e) => {
      if (e.key === 'Escape') bridge.sendCaptureDone(null);
    });
    window.addEventListener('contextmenu', (e) => {
      e.preventDefault();
      bridge.sendCaptureDone(null);
    });
  </script>
</body>
</html>`

    overlay.webContents.once('did-finish-load', () => {
      overlay.webContents.send('cwk:capture-init', screenshotDataUrl)
    })
    void overlay.loadURL(`data:text/html;charset=utf-8,${encodeURIComponent(html)}`)
  })
}
