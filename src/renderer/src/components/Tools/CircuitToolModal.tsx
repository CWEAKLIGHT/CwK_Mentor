import React, { useState } from 'react'
import { X, Zap, Pin } from 'lucide-react'
import { evaluatePhasorExpression, type PhasorResult } from '../../../../shared/mathTools'
import { useAppStore } from '../../store/useAppStore'
import { CIRCUIT_SYMBOLS } from '../Canvas/circuitSymbols'

export const CircuitToolModal: React.FC = () => {
  const activeModal = useAppStore((s) => s.activeModal)
  const setActiveModal = useAppStore((s) => s.setActiveModal)
  const startStampPlacement = useAppStore((s) => s.startStampPlacement)
  const pinCardToCanvas = useAppStore((s) => s.pinCardToCanvas)

  const [tab, setTab] = useState<'stamps' | 'phasor'>('stamps')
  const [customLabel, setCustomLabel] = useState('')
  const [expr, setExpr] = useState('(10∠30°) / ((5+j10) // (20-j15))')
  const [result, setResult] = useState<PhasorResult | null>(() => {
    try {
      return evaluatePhasorExpression('(10∠30°) / ((5+j10) // (20-j15))')
    } catch {
      return null
    }
  })
  const [err, setErr] = useState<string | null>(null)

  if (activeModal !== 'circuits') return null

  const runCalc = (input: string) => {
    setExpr(input)
    try {
      const r = evaluatePhasorExpression(input)
      setResult(r)
      setErr(null)
    } catch (e) {
      setResult(null)
      setErr(e instanceof Error ? e.message : '计算失败')
    }
  }

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/25 backdrop-blur-[2px]"
      onClick={() => setActiveModal('none')}
    >
      <div
        className="w-[560px] max-w-[92vw] rounded-2xl border shadow-2xl overflow-hidden"
        style={{
          backgroundColor: 'var(--bg-elevated)',
          borderColor: 'var(--border-subtle)',
          color: 'var(--text-primary)'
        }}
        onClick={(e) => e.stopPropagation()}
      >
        <div
          className="flex items-center justify-between px-4 py-3 border-b"
          style={{ borderColor: 'var(--border-subtle)' }}
        >
          <div className="flex items-center gap-2 text-sm font-semibold">
            <Zap className="w-4 h-4 text-amber-500" />
            <span>电路工具箱</span>
          </div>
          <div className="flex items-center gap-1 text-xs">
            <button
              onClick={() => setTab('stamps')}
              className={`px-2.5 py-1 rounded-lg ${tab === 'stamps' ? 'bg-amber-500/15 text-amber-600 dark:text-amber-300 font-medium' : 'opacity-65 hover:opacity-100'}`}
            >
              元件印章
            </button>
            <button
              onClick={() => setTab('phasor')}
              className={`px-2.5 py-1 rounded-lg ${tab === 'phasor' ? 'bg-amber-500/15 text-amber-600 dark:text-amber-300 font-medium' : 'opacity-65 hover:opacity-100'}`}
            >
              复数/相量计算
            </button>
            <button onClick={() => setActiveModal('none')} className="ml-2 p-1 rounded-lg hover:bg-slate-500/10">
              <X className="w-4 h-4" />
            </button>
          </div>
        </div>

        {tab === 'stamps' ? (
          <div className="p-4 space-y-3">
            <div className="flex items-center gap-2 text-xs">
              <span className="opacity-70 shrink-0">元件标注（可选）：</span>
              <input
                value={customLabel}
                onChange={(e) => setCustomLabel(e.target.value)}
                placeholder="例如 R1、jωL、10∠0°（留空用默认标注）"
                className="flex-1 px-2.5 py-1.5 rounded-xl border bg-transparent outline-none"
                style={{ borderColor: 'var(--border-subtle)' }}
              />
            </div>

            <div className="grid grid-cols-3 gap-2">
              {CIRCUIT_SYMBOLS.map((sym) => (
                <button
                  key={sym.kind}
                  onClick={() => startStampPlacement(sym.kind, customLabel.trim() || sym.defaultLabel)}
                  className="px-3 py-2.5 rounded-xl border text-left hover:border-amber-500/50 hover:bg-amber-500/8 transition"
                  style={{ borderColor: 'var(--border-subtle)' }}
                >
                  <div className="text-xs font-medium">{sym.name}</div>
                  <div className="text-[11px] opacity-55 mt-0.5">点选后落笔 · R 旋转</div>
                </button>
              ))}
            </div>
          </div>
        ) : (
          <div className="p-4 space-y-3">
            <div className="text-[11px] opacity-65">
              支持直角坐标 <code className="px-1 rounded bg-slate-500/15">5+j10</code>、极坐标{' '}
              <code className="px-1 rounded bg-slate-500/15">10∠30°</code>（或 <code className="px-1 rounded bg-slate-500/15">10&lt;30</code>）、并联运算符{' '}
              <code className="px-1 rounded bg-slate-500/15">//</code> 与括号。
            </div>

            <div className="flex gap-2">
              <input
                value={expr}
                onChange={(e) => runCalc(e.target.value)}
                placeholder="例如 (5+j10) // (20-j15)"
                className="flex-1 px-3 py-2 rounded-xl border bg-transparent font-mono text-xs outline-none"
                style={{ borderColor: 'var(--border-subtle)' }}
              />
              <button
                onClick={() => runCalc(expr + '∠')}
                className="px-2.5 py-1.5 rounded-xl border text-xs hover:bg-slate-500/10"
                style={{ borderColor: 'var(--border-subtle)' }}
              >
                ∠
              </button>
              <button
                onClick={() => runCalc(expr + ' // ')}
                className="px-2.5 py-1.5 rounded-xl border text-xs hover:bg-slate-500/10"
                style={{ borderColor: 'var(--border-subtle)' }}
              >
                //
              </button>
            </div>

            {err && <div className="text-xs text-rose-500">{err}</div>}

            {result && (
              <div
                className="rounded-xl border p-3.5 space-y-2 text-xs"
                style={{ backgroundColor: 'var(--bg-canvas)', borderColor: 'var(--border-subtle)' }}
              >
                <div className="flex justify-between items-center">
                  <span className="opacity-65">直角坐标 (a + jb)</span>
                  <span className="font-mono text-sm font-semibold">{result.rectangular}</span>
                </div>
                <div className="flex justify-between items-center">
                  <span className="opacity-65">极坐标相量 (r ∠ θ°)</span>
                  <span className="font-mono text-sm font-semibold text-amber-600 dark:text-amber-300">
                    {result.polar}
                  </span>
                </div>
                <div className="pt-2 border-t flex justify-end" style={{ borderColor: 'var(--border-subtle)' }}>
                  <button
                    onClick={() => {
                      pinCardToCanvas(
                        '相量验算',
                        `表达式：\`${expr}\`\n\n- 直角坐标：$${result.rectangular}$\n- 极坐标：$${result.magnitude.toFixed(4)} \\angle ${result.angleDeg.toFixed(2)}^\\circ$`
                      )
                      setActiveModal('none')
                    }}
                    className="flex items-center gap-1 px-2.5 py-1 rounded-lg bg-amber-500/15 text-amber-700 dark:text-amber-300 hover:bg-amber-500/25 font-medium"
                  >
                    <Pin className="w-3 h-3" /> 钉结果到画布
                  </button>
                </div>
              </div>
            )}
          </div>
        )}
      </div>
    </div>
  )
}
