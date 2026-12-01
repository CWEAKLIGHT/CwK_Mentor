import React, { useEffect, useRef, useState } from 'react'
import { X, TrendingUp, Pin, ImagePlus } from 'lucide-react'
import {
  runCalculusOperation,
  sampleFunction2D,
  type CalculusResult
} from '../../../../shared/calculusTools'
import { useAppStore } from '../../store/useAppStore'
import { MarkdownMath } from '../Canvas/MarkdownMath'

export const CalculusToolModal: React.FC = () => {
  const activeModal = useAppStore((s) => s.activeModal)
  const setActiveModal = useAppStore((s) => s.setActiveModal)
  const pinCardToCanvas = useAppStore((s) => s.pinCardToCanvas)
  const addCanvasImage = useAppStore((s) => s.addCanvasImage)

  const [tab, setTab] = useState<'calc' | 'plot'>('calc')
  const [op, setOp] = useState<CalculusResult['operation']>('diff')
  const [expr, setExpr] = useState('x^2 * sin(x)')
  const [variable, setVariable] = useState('x')
  const [lower, setLower] = useState('0')
  const [upper, setUpper] = useState('pi')
  const [calcRes, setCalcRes] = useState<CalculusResult | null>(null)
  const [calcErr, setCalcErr] = useState<string | null>(null)

  const [plotExprs, setPlotExprs] = useState('sin(x)\nx^2 / 4 - 1')
  const [xMin, setXMin] = useState(-6)
  const [xMax, setXMax] = useState(6)
  const plotCanvasRef = useRef<HTMLCanvasElement>(null)

  const drawPlot = () => {
    const canvas = plotCanvasRef.current
    if (!canvas) return
    const ctx = canvas.getContext('2d')
    if (!ctx) return

    const w = canvas.width
    const h = canvas.height
    ctx.fillStyle = '#ffffff'
    ctx.fillRect(0, 0, w, h)

    const lines = plotExprs
      .split('\n')
      .map((s) => s.trim())
      .filter(Boolean)

    const allSeries = lines.map((line) => sampleFunction2D(line, xMin, xMax, 400))
    const ys = allSeries.flat().map((p) => p.y).filter((y): y is number => y !== null)
    let yMin = ys.length ? Math.min(...ys, -1) : -5
    let yMax = ys.length ? Math.max(...ys, 1) : 5
    const ySpan = Math.max(2, yMax - yMin)
    yMin = Math.max(-50, yMin - ySpan * 0.12)
    yMax = Math.min(50, yMax + ySpan * 0.12)

    const mapX = (x: number) => ((x - xMin) / Math.max(1e-6, xMax - xMin)) * w
    const mapY = (y: number) => h - ((y - yMin) / Math.max(1e-6, yMax - yMin)) * h

    // 网格
    ctx.strokeStyle = '#e2e8f0'
    ctx.lineWidth = 1
    for (let gx = Math.ceil(xMin); gx <= Math.floor(xMax); gx++) {
      const px = mapX(gx)
      ctx.beginPath()
      ctx.moveTo(px, 0)
      ctx.lineTo(px, h)
      ctx.stroke()
    }
    const yStep = Math.max(1, Math.round((yMax - yMin) / 8))
    for (let gy = Math.ceil(yMin / yStep) * yStep; gy <= yMax; gy += yStep) {
      const py = mapY(gy)
      ctx.beginPath()
      ctx.moveTo(0, py)
      ctx.lineTo(w, py)
      ctx.stroke()
    }

    // 坐标轴
    ctx.strokeStyle = '#475569'
    ctx.lineWidth = 1.5
    if (xMin <= 0 && xMax >= 0) {
      const ox = mapX(0)
      ctx.beginPath()
      ctx.moveTo(ox, 0)
      ctx.lineTo(ox, h)
      ctx.stroke()
    }
    if (yMin <= 0 && yMax >= 0) {
      const oy = mapY(0)
      ctx.beginPath()
      ctx.moveTo(0, oy)
      ctx.lineTo(w, oy)
      ctx.stroke()
    }

    const palette = ['#2563eb', '#dc2626', '#059669', '#7c3aed']
    allSeries.forEach((pts, sIdx) => {
      ctx.strokeStyle = palette[sIdx % palette.length]
      ctx.lineWidth = 2.2
      ctx.beginPath()
      let started = false
      let prevY: number | null = null
      for (const p of pts) {
        if (p.y === null || (prevY !== null && Math.abs(p.y - prevY) > (yMax - yMin) * 1.5)) {
          started = false
          prevY = p.y
          continue
        }
        const px = mapX(p.x)
        const py = mapY(p.y)
        if (!started) {
          ctx.moveTo(px, py)
          started = true
        } else {
          ctx.lineTo(px, py)
        }
        prevY = p.y
      }
      ctx.stroke()
    })

    // 图例
    ctx.font = '12px Consolas, monospace'
    lines.forEach((line, idx) => {
      ctx.fillStyle = palette[idx % palette.length]
      ctx.fillText(`y = ${line}`, 12, 20 + idx * 18)
    })
  }

  useEffect(() => {
    if (activeModal === 'calculus' && tab === 'plot') {
      drawPlot()
    }
  }, [activeModal, tab, plotExprs, xMin, xMax])

  if (activeModal !== 'calculus') return null

  const executeCalc = async () => {
    try {
      const res = await runCalculusOperation(op, expr, variable, lower, upper)
      setCalcRes(res)
      setCalcErr(null)
    } catch (e) {
      setCalcRes(null)
      setCalcErr(e instanceof Error ? e.message : '计算失败')
    }
  }

  const pastePlotToCanvas = async () => {
    if (!plotCanvasRef.current) return
    const dataUrl = plotCanvasRef.current.toDataURL('image/png')
    await addCanvasImage(dataUrl, plotExprs.split('\n')[0])
    setActiveModal('none')
  }

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/25 backdrop-blur-[2px]"
      onClick={() => setActiveModal('none')}
    >
      <div
        className="w-[620px] max-w-[94vw] rounded-2xl border shadow-2xl overflow-hidden"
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
            <TrendingUp className="w-4 h-4 text-sky-500" />
            <span>高数验算 & 2D 函数绘图</span>
          </div>
          <div className="flex items-center gap-1 text-xs">
            <button
              onClick={() => setTab('calc')}
              className={`px-2.5 py-1 rounded-lg ${tab === 'calc' ? 'bg-sky-500/15 text-sky-600 dark:text-sky-300 font-medium' : 'opacity-65 hover:opacity-100'}`}
            >
              微积分/方程验算
            </button>
            <button
              onClick={() => setTab('plot')}
              className={`px-2.5 py-1 rounded-lg ${tab === 'plot' ? 'bg-sky-500/15 text-sky-600 dark:text-sky-300 font-medium' : 'opacity-65 hover:opacity-100'}`}
            >
              函数图像
            </button>
            <button onClick={() => setActiveModal('none')} className="ml-2 p-1 rounded-lg hover:bg-slate-500/10">
              <X className="w-4 h-4" />
            </button>
          </div>
        </div>

        {tab === 'calc' ? (
          <div className="p-4 space-y-3 text-xs">
            <div className="flex flex-wrap gap-1.5">
              {(
                [
                  ['diff', '求导'],
                  ['integrate', '不定积分'],
                  ['definite', '定积分'],
                  ['solve', '解方程'],
                  ['simplify', '化简']
                ] as const
              ).map(([k, label]) => (
                <button
                  key={k}
                  onClick={() => setOp(k)}
                  className={`px-2.5 py-1 rounded-lg border ${
                    op === k ? 'bg-sky-500/15 border-sky-500/40 text-sky-600 dark:text-sky-300 font-medium' : ''
                  }`}
                  style={op !== k ? { borderColor: 'var(--border-subtle)' } : undefined}
                >
                  {label}
                </button>
              ))}
            </div>

            <div className="flex gap-2">
              <input
                value={expr}
                onChange={(e) => setExpr(e.target.value)}
                onKeyDown={(e) => e.key === 'Enter' && void executeCalc()}
                placeholder="例如 x^2 * sin(x) 或 x^2 - 5*x + 6 = 0"
                className="flex-1 px-3 py-2 rounded-xl border bg-transparent font-mono outline-none"
                style={{ borderColor: 'var(--border-subtle)' }}
              />
              <input
                value={variable}
                onChange={(e) => setVariable(e.target.value)}
                className="w-12 px-2 py-2 rounded-xl border bg-transparent text-center font-mono outline-none"
                style={{ borderColor: 'var(--border-subtle)' }}
                title="变量"
              />
              <button
                onClick={() => void executeCalc()}
                className="px-4 py-2 rounded-xl bg-sky-600 text-white font-medium hover:bg-sky-500"
              >
                验算
              </button>
            </div>

            {op === 'definite' && (
              <div className="flex items-center gap-2">
                <span className="opacity-70">下限</span>
                <input
                  value={lower}
                  onChange={(e) => setLower(e.target.value)}
                  className="w-24 px-2 py-1 rounded-lg border bg-transparent font-mono"
                  style={{ borderColor: 'var(--border-subtle)' }}
                />
                <span className="opacity-70">上限</span>
                <input
                  value={upper}
                  onChange={(e) => setUpper(e.target.value)}
                  className="w-24 px-2 py-1 rounded-lg border bg-transparent font-mono"
                  style={{ borderColor: 'var(--border-subtle)' }}
                />
              </div>
            )}

            {calcErr && <div className="text-rose-500">{calcErr}</div>}

            {calcRes && (
              <div
                className="p-3.5 rounded-xl border space-y-2"
                style={{ backgroundColor: 'var(--bg-canvas)', borderColor: 'var(--border-subtle)' }}
              >
                <MarkdownMath content={`$$${calcRes.resultLatex}$$`} />
                <div className="font-mono text-[11px] opacity-70">文本形式：{calcRes.resultText}</div>
                {calcRes.numericValue !== undefined && (
                  <div className="font-mono text-[11px] text-sky-600 dark:text-sky-300">
                    数值近似 ≈ {calcRes.numericValue}
                  </div>
                )}
                <div className="flex justify-end pt-1">
                  <button
                    onClick={() => {
                      pinCardToCanvas(
                        '微积分验算',
                        `表达式：\`${calcRes.expression}\`\n\n$$${calcRes.resultLatex}$$`
                      )
                      setActiveModal('none')
                    }}
                    className="flex items-center gap-1 px-2.5 py-1 rounded-lg bg-sky-500/15 text-sky-600 dark:text-sky-300 hover:bg-sky-500/25 font-medium"
                  >
                    <Pin className="w-3 h-3" /> 钉结果到画布
                  </button>
                </div>
              </div>
            )}
          </div>
        ) : (
          <div className="p-4 space-y-3 text-xs">
            <div className="flex gap-2 items-start">
              <textarea
                rows={2}
                value={plotExprs}
                onChange={(e) => setPlotExprs(e.target.value)}
                placeholder="每行一个函数，如 sin(x)"
                className="flex-1 px-3 py-2 rounded-xl border bg-transparent font-mono outline-none resize-none"
                style={{ borderColor: 'var(--border-subtle)' }}
              />
              <div className="flex flex-col gap-1.5">
                <div className="flex items-center gap-1">
                  <span className="opacity-65">x∈</span>
                  <input
                    type="number"
                    value={xMin}
                    onChange={(e) => setXMin(Number(e.target.value))}
                    className="w-14 px-1.5 py-1 rounded border bg-transparent text-center"
                    style={{ borderColor: 'var(--border-subtle)' }}
                  />
                  <span>~</span>
                  <input
                    type="number"
                    value={xMax}
                    onChange={(e) => setXMax(Number(e.target.value))}
                    className="w-14 px-1.5 py-1 rounded border bg-transparent text-center"
                    style={{ borderColor: 'var(--border-subtle)' }}
                  />
                </div>
                <button
                  onClick={() => void pastePlotToCanvas()}
                  className="flex items-center justify-center gap-1 px-3 py-1.5 rounded-xl bg-sky-600 text-white font-medium hover:bg-sky-500"
                >
                  <ImagePlus className="w-3.5 h-3.5" /> 贴图到画板
                </button>
              </div>
            </div>

            <canvas
              ref={plotCanvasRef}
              width={560}
              height={280}
              className="w-full rounded-xl border"
              style={{ borderColor: 'var(--border-subtle)' }}
            />
          </div>
        )}
      </div>
    </div>
  )
}
