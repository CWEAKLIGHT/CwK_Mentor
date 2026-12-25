import { afterEach, describe, expect, it } from 'vitest'
import {
  cancelActivePointerDrag,
  isPrimaryPointerReleased,
  startRobustPointerDrag
} from '../src/renderer/src/utils/pointerDrag'

type Listener = (ev: unknown) => void

function installMockWindow() {
  const listeners = new Map<string, Set<Listener>>()
  const mockWin = {
    addEventListener(type: string, fn: Listener) {
      if (!listeners.has(type)) listeners.set(type, new Set())
      listeners.get(type)!.add(fn)
    },
    removeEventListener(type: string, fn: Listener) {
      listeners.get(type)?.delete(fn)
    },
    dispatch(type: string, ev: Record<string, unknown> = {}) {
      for (const fn of Array.from(listeners.get(type) || [])) {
        fn(ev)
      }
    },
    listenerCount(type: string) {
      return listeners.get(type)?.size || 0
    }
  }
  ;(globalThis as Record<string, unknown>).window = mockWin
  return mockWin
}

afterEach(() => {
  cancelActivePointerDrag()
  delete (globalThis as Record<string, unknown>).window
})

describe('防粘死拖拽控制器 pointerDrag', () => {
  it('准确识别鼠标与数位板笔主按键物理抬起状态', () => {
    expect(isPrimaryPointerReleased({ pointerType: 'mouse', buttons: 1 })).toBe(false)
    expect(isPrimaryPointerReleased({ pointerType: 'mouse', buttons: 0 })).toBe(true)
    expect(isPrimaryPointerReleased({ pointerType: 'pen', buttons: 1, pressure: 0.4 })).toBe(false)
    expect(isPrimaryPointerReleased({ pointerType: 'pen', buttons: 0, pressure: 0.2 })).toBe(false)
    expect(isPrimaryPointerReleased({ pointerType: 'pen', buttons: 0, pressure: 0 })).toBe(true)
    expect(isPrimaryPointerReleased({ pointerType: 'touch', buttons: 0 })).toBe(false)
  })

  it('收到 pointercancel（如数位板手势接管）时立刻结束拖拽并解绑所有监听', () => {
    const win = installMockWindow()
    const moves: number[] = []
    const reasons: string[] = []

    startRobustPointerDrag({
      pointerId: 7,
      onMove: (ev) => moves.push(ev.clientX),
      onEnd: (reason) => reasons.push(reason)
    })

    win.dispatch('pointermove', { pointerId: 7, pointerType: 'pen', buttons: 1, pressure: 0.5, clientX: 120 })
    win.dispatch('pointercancel', { pointerId: 7 })
    win.dispatch('pointermove', { pointerId: 7, pointerType: 'pen', buttons: 1, pressure: 0.5, clientX: 240 })

    expect(moves).toEqual([120])
    expect(reasons).toEqual(['pointercancel'])
    expect(win.listenerCount('pointermove')).toBe(0)
  })

  it('即使浏览器漏发 pointerup，鼠标/笔尖物理松开（buttons=0）时下一帧自动释放，绝不吸附鼠标', () => {
    const win = installMockWindow()
    const moves: number[] = []
    const reasons: string[] = []

    startRobustPointerDrag({
      pointerId: 3,
      onMove: (ev) => moves.push(ev.clientX),
      onEnd: (reason) => reasons.push(reason)
    })

    win.dispatch('pointermove', { pointerId: 3, pointerType: 'mouse', buttons: 1, clientX: 100 })
    // 模拟丢失 pointerup，用户已松手并移动鼠标
    win.dispatch('pointermove', { pointerId: 3, pointerType: 'mouse', buttons: 0, clientX: 200 })
    win.dispatch('pointermove', { pointerId: 3, pointerType: 'mouse', buttons: 0, clientX: 300 })

    expect(moves).toEqual([100])
    expect(reasons).toEqual(['released'])
    expect(win.listenerCount('pointermove')).toBe(0)
  })

  it('重入启动新拖拽或窗口失焦/按 Esc 时自动清理旧会话，杜绝监听器叠加', () => {
    const win = installMockWindow()
    const reasons1: string[] = []
    const reasons2: string[] = []

    startRobustPointerDrag({
      pointerId: 1,
      onMove: () => {},
      onEnd: (r) => reasons1.push(r)
    })
    startRobustPointerDrag({
      pointerId: 2,
      onMove: () => {},
      onEnd: (r) => reasons2.push(r)
    })

    expect(reasons1).toEqual(['reenter'])
    expect(win.listenerCount('pointermove')).toBe(1)

    win.dispatch('keydown', { key: 'Escape' })
    expect(reasons2).toEqual(['escape'])
    expect(win.listenerCount('pointermove')).toBe(0)
  })
})
