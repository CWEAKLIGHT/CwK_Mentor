/**
 * 统一的防粘死指针拖拽控制器：
 * - 自动为拖拽源启用 pointer capture，避免鼠标/数位板笔移出窗口后丢失 pointerup
 * - 同时监听 capture 阶段的 pointerup / pointercancel / mouseup / lostpointercapture / blur / Esc
 * - 在每次 pointermove 中检查左键 / 笔尖是否已物理抬起（buttons === 0），彻底杜绝卡片吸附鼠标甩不掉
 * - 全局单活会话：若发生重入，自动先清理前一次拖拽监听，防止叠加多个 pointermove
 */

export interface PointerButtonLike {
  pointerType?: string
  buttons?: number
  pressure?: number
}

/**
 * 判断主按键（鼠标左键或数位板笔尖）是否已经物理释放。
 * 即使浏览器因窗口失焦、手势接管或事件拦截漏发了 pointerup，也能在下一帧立刻结束拖拽。
 */
export function isPrimaryPointerReleased(ev: PointerButtonLike): boolean {
  const buttons = typeof ev.buttons === 'number' ? ev.buttons : 1
  if (ev.pointerType === 'pen') {
    const pressure = typeof ev.pressure === 'number' ? ev.pressure : 0
    return (buttons & 1) === 0 && pressure <= 0
  }
  if (ev.pointerType === 'touch') {
    return false
  }
  // mouse 或未知 pointerType：主按键 bit0 为 0 即已松手
  return (buttons & 1) === 0
}

export interface RobustPointerDragOptions {
  /** 触发拖拽的原始 PointerEvent（来自 React.PointerEvent 或原生 PointerEvent） */
  pointerId: number
  /** 触发拖拽的 DOM 元素，用于 setPointerCapture / releasePointerCapture */
  captureTarget?: Element | null
  /** 拖拽移动回调 */
  onMove: (ev: PointerEvent) => void
  /** 拖拽结束回调（无论正常松手、pointercancel、失焦还是按 Esc 都会且仅会调用一次） */
  onEnd?: (reason: 'pointerup' | 'pointercancel' | 'released' | 'blur' | 'escape' | 'reenter' | 'manual') => void
}

let activeGlobalDragCleanup: ((reason: 'reenter' | 'manual') => void) | null = null

export function cancelActivePointerDrag(): void {
  if (activeGlobalDragCleanup) {
    activeGlobalDragCleanup('manual')
  }
}

export function startRobustPointerDrag(options: RobustPointerDragOptions): () => void {
  if (activeGlobalDragCleanup) {
    activeGlobalDragCleanup('reenter')
  }

  const { pointerId, captureTarget, onMove, onEnd } = options
  let finished = false

  const cleanup = (
    reason: 'pointerup' | 'pointercancel' | 'released' | 'blur' | 'escape' | 'reenter' | 'manual'
  ) => {
    if (finished) return
    finished = true
    if (activeGlobalDragCleanup === forceCleanup) {
      activeGlobalDragCleanup = null
    }
    window.removeEventListener('pointermove', handleMove, true)
    window.removeEventListener('pointerup', handleUp, true)
    window.removeEventListener('pointercancel', handleCancel, true)
    window.removeEventListener('pointerdown', handleNextPointerDown, true)
    window.removeEventListener('mouseup', handleMouseUp, true)
    window.removeEventListener('blur', handleBlur)
    window.removeEventListener('keydown', handleKeyDown, true)
    if (captureTarget) {
      captureTarget.removeEventListener('lostpointercapture', handleLostCapture)
      try {
        if (
          typeof (captureTarget as HTMLElement).hasPointerCapture === 'function' &&
          (captureTarget as HTMLElement).hasPointerCapture(pointerId)
        ) {
          ;(captureTarget as HTMLElement).releasePointerCapture(pointerId)
        }
      } catch {
        // ignore release error if element already detached
      }
    }
    onEnd?.(reason)
  }

  const forceCleanup = (reason: 'reenter' | 'manual') => cleanup(reason)
  activeGlobalDragCleanup = forceCleanup

  const handleMove = (ev: PointerEvent) => {
    if (finished) return
    if (ev.pointerId !== pointerId) return
    if (isPrimaryPointerReleased(ev)) {
      cleanup('released')
      return
    }
    onMove(ev)
  }

  const handleUp = (ev: PointerEvent) => {
    if (ev.pointerId !== pointerId) return
    cleanup('pointerup')
  }

  const handleCancel = (ev: PointerEvent) => {
    if (ev.pointerId !== pointerId) return
    cleanup('pointercancel')
  }

  const handleNextPointerDown = () => {
    // 捕获到后续新的按下事件说明前一次拖拽已中断，立即释放防止粘滞
    cleanup('reenter')
  }

  const handleMouseUp = (ev: MouseEvent) => {
    if (ev.button === 0 || (ev.buttons & 1) === 0) {
      cleanup('pointerup')
    }
  }

  const handleBlur = () => {
    cleanup('blur')
  }

  const handleLostCapture = (ev: Event) => {
    const pe = ev as PointerEvent
    if (typeof pe.pointerId === 'number' && pe.pointerId !== pointerId) return
    cleanup('pointercancel')
  }

  const handleKeyDown = (ev: KeyboardEvent) => {
    if (ev.key === 'Escape') {
      cleanup('escape')
    }
  }

  if (captureTarget && typeof (captureTarget as HTMLElement).setPointerCapture === 'function') {
    let captured = false
    try {
      ;(captureTarget as HTMLElement).setPointerCapture(pointerId)
      captured = true
    } catch {
      // ignore if browser declines capture for synthetic events
    }
    if (captured) {
      captureTarget.addEventListener('lostpointercapture', handleLostCapture)
    }
  }

  window.addEventListener('pointermove', handleMove, true)
  window.addEventListener('pointerup', handleUp, true)
  window.addEventListener('pointercancel', handleCancel, true)
  window.addEventListener('pointerdown', handleNextPointerDown, true)
  window.addEventListener('mouseup', handleMouseUp, true)
  window.addEventListener('blur', handleBlur)
  window.addEventListener('keydown', handleKeyDown, true)

  return () => cleanup('manual')
}
