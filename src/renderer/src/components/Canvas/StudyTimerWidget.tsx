import React, { useEffect, useState } from 'react'
import { Play, Pause, RotateCcw, Timer } from 'lucide-react'
import { useAppStore } from '../../store/useAppStore'

type TimerMode = 'stopwatch' | 'countdown'

function formatClock(sec: number): string {
  const s = Math.max(0, Math.floor(sec))
  const h = Math.floor(s / 3600)
  const m = Math.floor((s % 3600) / 60)
  const r = s % 60
  if (h > 0) {
    return `${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}:${String(r).padStart(2, '0')}`
  }
  return `${String(m).padStart(2, '0')}:${String(r).padStart(2, '0')}`
}

export const StudyTimerWidget: React.FC = () => {
  const showToast = useAppStore((s) => s.showToast)

  const [mode, setMode] = useState<TimerMode>('stopwatch')
  const [countdownInit, setCountdownInit] = useState(25 * 60)
  const [seconds, setSeconds] = useState(0)
  const [running, setRunning] = useState(false)
  const [menuOpen, setMenuOpen] = useState(false)

  useEffect(() => {
    if (!running) return
    const id = setInterval(() => {
      setSeconds((prev) => {
        if (mode === 'stopwatch') return prev + 1
        if (prev <= 1) {
          setRunning(false)
          showToast('倒计时结束！辛苦啦，记得活动一下眼睛和手腕～')
          return 0
        }
        return prev - 1
      })
    }, 1000)
    return () => clearInterval(id)
  }, [running, mode, showToast])

  const switchMode = (nextMode: TimerMode, presetMinutes?: number) => {
    setRunning(false)
    setMode(nextMode)
    if (nextMode === 'countdown') {
      const target = (presetMinutes ?? 25) * 60
      setCountdownInit(target)
      setSeconds(target)
    } else {
      setSeconds(0)
    }
    setMenuOpen(false)
  }

  const reset = () => {
    setRunning(false)
    setSeconds(mode === 'countdown' ? countdownInit : 0)
  }

  return (
    <div className="absolute bottom-4 left-4 z-20 select-none">
      {menuOpen && (
        <div
          className="mb-2 w-48 p-2.5 rounded-xl border shadow-lg backdrop-blur-md text-xs space-y-2"
          style={{
            backgroundColor: 'var(--bg-elevated)',
            borderColor: 'var(--border-subtle)',
            color: 'var(--text-primary)'
          }}
        >
          <div className="flex items-center justify-between text-[11px] opacity-65">
            <span>计时模式</span>
            <button onClick={() => setMenuOpen(false)} className="hover:opacity-100">
              收起
            </button>
          </div>
          <button
            onClick={() => switchMode('stopwatch')}
            className={`w-full text-left px-2.5 py-1.5 rounded-lg ${
              mode === 'stopwatch' ? 'bg-sky-500/15 text-sky-600 dark:text-sky-300 font-medium' : 'hover:bg-slate-500/10'
            }`}
          >
            正计时（单题 / 刷卷）
          </button>
          <div className="space-y-1">
            <div className="text-[11px] opacity-60 px-1">限时倒计时</div>
            <div className="grid grid-cols-3 gap-1">
              {[15, 25, 45].map((min) => (
                <button
                  key={min}
                  onClick={() => switchMode('countdown', min)}
                  className={`py-1 rounded-lg border text-[11px] ${
                    mode === 'countdown' && countdownInit === min * 60
                      ? 'bg-sky-500/15 border-sky-500/45 text-sky-600 dark:text-sky-300 font-medium'
                      : 'hover:bg-slate-500/10'
                  }`}
                  style={
                    !(mode === 'countdown' && countdownInit === min * 60)
                      ? { borderColor: 'var(--border-subtle)' }
                      : undefined
                  }
                >
                  {min}m
                </button>
              ))}
            </div>
          </div>
        </div>
      )}

      <div
        className="flex items-center gap-1 px-2 py-1 rounded-xl border shadow-sm backdrop-blur-md text-xs transition opacity-80 hover:opacity-100"
        style={{
          backgroundColor: 'var(--bg-surface)',
          borderColor: 'var(--border-subtle)',
          color: 'var(--text-primary)'
        }}
      >
        <button
          onClick={() => setMenuOpen((o) => !o)}
          className="flex items-center gap-1.5 px-1 py-0.5 rounded-lg hover:bg-slate-500/10 font-mono text-[12px]"
          title="点击切换正计时 / 限时倒计时"
        >
          <Timer className={`w-3.5 h-3.5 ${running ? 'text-sky-500' : 'opacity-65'}`} />
          <span className={running ? 'font-semibold' : ''}>{formatClock(seconds)}</span>
        </button>

        <button
          onClick={() => {
            if (mode === 'countdown' && seconds === 0) setSeconds(countdownInit)
            setRunning((r) => !r)
          }}
          className="p-1 rounded-lg hover:bg-slate-500/10"
          title={running ? '暂停计时' : '开始计时'}
        >
          {running ? <Pause className="w-3 h-3 text-amber-500" /> : <Play className="w-3 h-3 text-emerald-500" />}
        </button>

        <button
          onClick={reset}
          className="p-1 rounded-lg hover:bg-slate-500/10 opacity-65 hover:opacity-100"
          title="重置计时"
        >
          <RotateCcw className="w-3 h-3" />
        </button>
      </div>
    </div>
  )
}
