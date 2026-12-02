import type { CanvasPreferences, PenButtonBindings, PenSideButtonAction } from './types'

export interface PointerButtonLike {
  pointerType?: string
  button: number
  buttons: number
}

export function resolvePenButtons(
  canvas?: Partial<Pick<CanvasPreferences, 'penButtons' | 'sideButtonAction'>>
): PenButtonBindings {
  if (canvas?.penButtons) {
    return {
      rightButton: canvas.penButtons.rightButton || 'eraser',
      eraserButton: canvas.penButtons.eraserButton || 'pan',
      middleButton: canvas.penButtons.middleButton || 'pan'
    }
  }
  return {
    rightButton: canvas?.sideButtonAction || 'eraser',
    eraserButton: 'pan',
    middleButton: 'pan'
  }
}

/**
 * 与 InkCanvas 保持完全一致的数位板三键映射解析：
 * - Windows Ink 橡皮键 (button === 5 || (buttons & 32) !== 0)
 * - 右键信号 (button === 2 || (pen && (buttons & 2) !== 0))
 * - 中键信号 (button === 1 || (pen && (buttons & 4) !== 0))
 */
export function getPenMappedAction(
  ev: PointerButtonLike,
  bindings: PenButtonBindings
): PenSideButtonAction | null {
  const isPen = ev.pointerType === 'pen'
  const isPenEraserBtn = isPen && (ev.button === 5 || (ev.buttons & 32) !== 0)
  const isRightBtn = ev.button === 2 || (isPen && (ev.buttons & 2) !== 0)
  const isMiddleBtn = ev.button === 1 || (isPen && (ev.buttons & 4) !== 0)

  if (isPenEraserBtn) return bindings.eraserButton
  if (isRightBtn) return bindings.rightButton
  if (isMiddleBtn) return bindings.middleButton
  return null
}

/**
 * 右侧 AI 导师面板快捷切悬浮球判定：
 * - 数位板笔（pointerType === 'pen'）：按当前绑定为「移动画布 (pan)」的按键即触发
 * - 鼠标 / 其他指针：按下鼠标中键（button === 1）即触发
 */
export function shouldToggleFloatBallFromSidebar(
  ev: PointerButtonLike,
  bindings: PenButtonBindings
): boolean {
  if (ev.pointerType === 'pen') {
    return getPenMappedAction(ev, bindings) === 'pan'
  }
  return ev.button === 1
}
