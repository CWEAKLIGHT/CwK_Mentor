import React, { useState } from 'react'
import { X, Grid3X3, Pin } from 'lucide-react'
import { analyzeMatrix, type MatrixAnalysisResult } from '../../../../shared/mathTools'
import { useAppStore } from '../../store/useAppStore'

function formatMatrixLatex(m: number[][]): string {
  const rows = m.map((r) => r.map((v) => Number(v.toFixed(3)).toString()).join(' & ')).join(' \\\\ ')
  return `\\begin{bmatrix} ${rows} \\end{bmatrix}`
}

export const MatrixToolModal: React.FC = () => {
  const activeModal = useAppStore((s) => s.activeModal)
  const setActiveModal = useAppStore((s) => s.setActiveModal)
  const pinCardToCanvas = useAppStore((s) => s.pinCardToCanvas)

  const [rows, setRows] = useState(3)
  const [cols, setCols] = useState(3)
  const [cells, setCells] = useState<string[][]>([
    ['1', '2', '-1'],
    ['2', '1', '1'],
    ['-1', '1', '2']
  ])
  const [analysis, setAnalysis] = useState<MatrixAnalysisResult | null>(null)
  const [error, setError] = useState<string | null>(null)

  if (activeModal !== 'matrix') return null

  const resize = (nr: number, nc: number) => {
    const r = Math.min(5, Math.max(1, nr))
    const c = Math.min(6, Math.max(1, nc))
    setRows(r)
    setCols(c)
    setCells((prev) =>
      Array.from({ length: r }, (_, i) => Array.from({ length: c }, (_, j) => prev[i]?.[j] ?? '0'))
    )
  }

  const compute = () => {
    try {
      const nums = cells.map((row) =>
        row.map((s) => {
          const v = Number(s.trim())
          if (!Number.isFinite(v)) throw new Error(`无效数字: "${s}"`)
          return v
        })
      )
      setAnalysis(analyzeMatrix(nums))
      setError(null)
    } catch (e) {
      setAnalysis(null)
      setError(e instanceof Error ? e.message : '矩阵计算失败')
    }
  }

  const renderGrid = (m: number[][]) => (
    <div className="inline-grid gap-1 font-mono text-[11px] px-2 py-1 rounded-lg border-l-2 border-r-2 border-slate-400/50"
      style={{ gridTemplateColumns: `repeat(${m[0]?.length || 1}, minmax(34px, auto))` }}
    >
      {m.flat().map((v, idx) => (
        <span key={idx} className="text-center px-1">
          {Number(v.toFixed(3))}
        </span>
      ))}
    </div>
  )

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/25 backdrop-blur-[2px]"
      onClick={() => setActiveModal('none')}
    >
      <div
        className="w-[650px] max-w-[94vw] max-h-[85vh] flex flex-col rounded-2xl border shadow-2xl overflow-hidden"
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
            <Grid3X3 className="w-4 h-4 text-violet-500" />
            <span>线代矩阵 & RREF 分步核对</span>
          </div>
          <button onClick={() => setActiveModal('none')} className="p-1 rounded-lg hover:bg-slate-500/10">
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="p-4 overflow-y-auto space-y-4">
          <div className="flex flex-wrap items-center gap-3 text-xs">
            <label className="flex items-center gap-1.5">
              <span className="opacity-70">行</span>
              <input
                type="number"
                min={1}
                max={5}
                value={rows}
                onChange={(e) => resize(Number(e.target.value), cols)}
                className="w-14 px-2 py-1 rounded-lg border bg-transparent text-center"
                style={{ borderColor: 'var(--border-subtle)' }}
              />
            </label>
            <label className="flex items-center gap-1.5">
              <span className="opacity-70">列</span>
              <input
                type="number"
                min={1}
                max={6}
                value={cols}
                onChange={(e) => resize(rows, Number(e.target.value))}
                className="w-14 px-2 py-1 rounded-lg border bg-transparent text-center"
                style={{ borderColor: 'var(--border-subtle)' }}
              />
            </label>
            <button
              onClick={compute}
              className="ml-auto px-4 py-1.5 rounded-xl bg-violet-600 text-white font-medium hover:bg-violet-500"
            >
              计算并展开初等行变换
            </button>
          </div>

          <div
            className="grid gap-1.5"
            style={{ gridTemplateColumns: `repeat(${cols}, minmax(0, 1fr))` }}
          >
            {cells.map((row, r) =>
              row.map((val, c) => (
                <input
                  key={`${r}-${c}`}
                  value={val}
                  onChange={(e) => {
                    const next = cells.map((rr) => [...rr])
                    next[r][c] = e.target.value
                    setCells(next)
                  }}
                  className="px-2 py-1.5 rounded-lg border bg-transparent text-center font-mono text-xs outline-none focus:border-violet-500"
                  style={{ borderColor: 'var(--border-subtle)' }}
                />
              ))
            )}
          </div>

          {error && <div className="text-xs text-rose-500">{error}</div>}

          {analysis && (
            <div className="space-y-3 text-xs">
              <div
                className="grid grid-cols-3 gap-2 p-3 rounded-xl border"
                style={{ backgroundColor: 'var(--bg-canvas)', borderColor: 'var(--border-subtle)' }}
              >
                <div>
                  <div className="opacity-60">秩 Rank(A)</div>
                  <div className="text-base font-semibold mt-0.5">{analysis.rank}</div>
                </div>
                <div>
                  <div className="opacity-60">行列式 det(A)</div>
                  <div className="text-base font-semibold mt-0.5">
                    {analysis.determinant !== undefined ? analysis.determinant : '非方阵'}
                  </div>
                </div>
                <div>
                  <div className="opacity-60">特征值 λ</div>
                  <div className="font-mono text-[11px] mt-1">
                    {analysis.eigenvalues?.length ? analysis.eigenvalues.join(', ') : '—'}
                  </div>
                </div>
              </div>

              {analysis.inverse && (
                <div className="space-y-1">
                  <div className="font-medium opacity-75">逆矩阵 A⁻¹</div>
                  {renderGrid(analysis.inverse)}
                </div>
              )}

              <div className="space-y-2">
                <div className="flex items-center justify-between">
                  <span className="font-medium opacity-75">
                    行最简形（RREF）逐步过程（共 {analysis.steps.length - 1} 步）
                  </span>
                  <button
                    onClick={() => {
                      const md = [
                        `**Rank** = ${analysis.rank}${analysis.determinant !== undefined ? `，**det** = ${analysis.determinant}` : ''}`,
                        `$$\\text{RREF} = ${formatMatrixLatex(analysis.rref)}$$`,
                        analysis.inverse ? `$$A^{-1} = ${formatMatrixLatex(analysis.inverse)}$$` : ''
                      ]
                        .filter(Boolean)
                        .join('\n\n')
                      pinCardToCanvas('矩阵验算结果', md)
                      setActiveModal('none')
                    }}
                    className="flex items-center gap-1 px-2.5 py-1 rounded-lg bg-violet-500/15 text-violet-600 dark:text-violet-300 hover:bg-violet-500/25 font-medium"
                  >
                    <Pin className="w-3 h-3" /> 钉结果到画布
                  </button>
                </div>

                <div className="space-y-2 max-h-56 overflow-y-auto pr-1">
                  {analysis.steps.map((st, idx) => (
                    <div
                      key={idx}
                      className="flex items-center justify-between gap-3 p-2.5 rounded-xl border"
                      style={{ backgroundColor: 'var(--bg-canvas)', borderColor: 'var(--border-subtle)' }}
                    >
                      <span className="text-[11px] opacity-80">
                        {idx === 0 ? '0.' : `${idx}.`} {st.description}
                      </span>
                      {renderGrid(st.matrix)}
                    </div>
                  ))}
                </div>
              </div>
            </div>
          )}
        </div>
      </div>
    </div>
  )
}
