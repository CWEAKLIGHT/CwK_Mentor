import React from 'react'

interface State {
  hasError: boolean
  message: string
}

export class ErrorBoundary extends React.Component<{ children: React.ReactNode }, State> {
  constructor(props: { children: React.ReactNode }) {
    super(props)
    this.state = { hasError: false, message: '' }
  }

  static getDerivedStateFromError(error: unknown): State {
    return {
      hasError: true,
      message: error instanceof Error ? error.message : String(error)
    }
  }

  override componentDidCatch(error: unknown): void {
    console.error('[CwK_Mentor ErrorBoundary]', error)
  }

  override render(): React.ReactNode {
    if (this.state.hasError) {
      return (
        <div className="w-full h-full flex items-center justify-center bg-[#f8f6f1] text-slate-800 p-8">
          <div className="max-w-md w-full rounded-2xl border border-slate-200 bg-white shadow-lg p-6 space-y-4">
            <div className="text-base font-semibold">界面遇到了意外异常</div>
            <p className="text-xs text-slate-600 leading-relaxed break-words">
              你的笔记数据已保存在本地记忆库中，不会丢失。错误信息：{this.state.message}
            </p>
            <div className="flex justify-end gap-2">
              <button
                onClick={() => window.location.reload()}
                className="px-4 py-2 rounded-xl bg-slate-900 text-white text-xs font-medium hover:opacity-90"
              >
                重新载入界面
              </button>
            </div>
          </div>
        </div>
      )
    }
    return this.props.children
  }
}
