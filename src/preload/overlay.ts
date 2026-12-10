import { contextBridge, ipcRenderer } from 'electron'

/**
 * 仅供截屏选区、悬浮球与全屏透明画布使用的最小权限 Preload Bridge
 * 彻底关闭 nodeIntegration，开启 contextIsolation
 */
contextBridge.exposeInMainWorld('cwkOverlay', {
  // 截屏窗口
  onCaptureInit: (cb: (src: string) => void) => {
    const h = (_e: Electron.IpcRendererEvent, src: string) => cb(src)
    ipcRenderer.on('cwk:capture-init', h)
    return () => ipcRenderer.removeListener('cwk:capture-init', h)
  },
  sendCaptureDone: (dataUrl: string | null) => ipcRenderer.send('cwk:capture-done', dataUrl),

  // 悬浮球
  onBallState: (cb: (drawing: boolean) => void) => {
    const h = (_e: Electron.IpcRendererEvent, drawing: boolean) => cb(drawing)
    ipcRenderer.on('cwk:ball-state', h)
    return () => ipcRenderer.removeListener('cwk:ball-state', h)
  },
  onBallPenButtons: (cb: (bindings: { rightButton: string; eraserButton: string; middleButton: string }) => void) => {
    const h = (
      _e: Electron.IpcRendererEvent,
      bindings: { rightButton: string; eraserButton: string; middleButton: string }
    ) => cb(bindings)
    ipcRenderer.on('cwk:ball-pen-buttons', h)
    return () => ipcRenderer.removeListener('cwk:ball-pen-buttons', h)
  },
  ballMove: (dx: number, dy: number) => ipcRenderer.send('cwk:ball-move', dx, dy),
  ballDragStart: () => ipcRenderer.send('cwk:ball-drag-start'),
  ballDragEnd: () => ipcRenderer.send('cwk:ball-drag-end'),
  ballLeftClick: () => ipcRenderer.send('cwk:ball-left-click'),
  ballRightClick: () => ipcRenderer.send('cwk:ball-right-click'),
  ballMiddleClick: () => ipcRenderer.send('cwk:ball-middle-click'),

  // 全屏透明画布
  onOverlaySubject: (cb: (info: { subjectId: string; subjectName: string }) => void) => {
    const h = (_e: Electron.IpcRendererEvent, info: { subjectId: string; subjectName: string }) => cb(info)
    ipcRenderer.on('cwk:overlay-subject', h)
    return () => ipcRenderer.removeListener('cwk:overlay-subject', h)
  },
  onOverlayRequestExitSave: (cb: () => void) => {
    const h = () => cb()
    ipcRenderer.on('cwk:overlay-request-exit-save', h)
    return () => ipcRenderer.removeListener('cwk:overlay-request-exit-save', h)
  },
  onOverlayComposite: (
    cb: (data: { bgDataUrl: string; inkDataUrl: string; bgTintRgba: string; closeAfter: boolean }) => void
  ) => {
    const h = (_e: Electron.IpcRendererEvent, data: any) => cb(data)
    ipcRenderer.on('cwk:overlay-composite', h)
    return () => ipcRenderer.removeListener('cwk:overlay-composite', h)
  },
  onOverlayToast: (cb: (msg: string) => void) => {
    const h = (_e: Electron.IpcRendererEvent, msg: string) => cb(msg)
    ipcRenderer.on('cwk:overlay-saved-toast', h)
    return () => ipcRenderer.removeListener('cwk:overlay-saved-toast', h)
  },
  submitOverlaySave: (req: {
    inkDataUrl: string
    bgTintRgba: string
    hasStrokes: boolean
    closeAfter: boolean
    frozenBgDataUrl?: string | null
  }) => ipcRenderer.send('cwk:overlay-save-submit', req),
  requestFreezeFrame: () => ipcRenderer.invoke('cwk:overlay-freeze-frame') as Promise<string | null>,
  sendCompositeDone: (payload: { mergedDataUrl: string | null; closeAfter: boolean; error?: string }) =>
    ipcRenderer.send('cwk:overlay-composite-done', payload)
})
