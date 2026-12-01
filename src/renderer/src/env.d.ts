import type { CwkApiBridge } from '../../preload/index'

declare global {
  interface Window {
    cwk: CwkApiBridge
  }
}

export {}
