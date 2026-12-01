import React, { useEffect, useRef } from 'react'
import { Sparkles, X } from 'lucide-react'
import type { BuiltinStampKind } from '../../../../shared/types'
import { useAppStore, type StampRibbonMode } from '../../store/useAppStore'
import { CIRCUIT_SYMBOLS, MATH_SYMBOLS, drawCircuitSymbol } from './circuitSymbols'

/**
 * 微缩矢量图元图标（用离屏 Canvas 按相同路径实时绘出，所见即所得）
 */
const MiniStampIcon: React.FC<{ kind: BuiltinStampKind; dark: boolean }> = React.memo(({ kind, dark }) => {
  const ref = useRef<HTMLCanvasElement>(null)
  useEffect(() => {
    const c = ref.current
    if (!c) return
    const ctx = c.getContext('2d')
    if (!ctx) return
    ctx.clearRect(0, 0, c.width, c.height)
    ctx.save()
    ctx.translate(c.width / 2, c.height / 2)
    const isLarge =
      kind === 'coord_2d' || kind === 'coord_3d' || kind === 'polar_unit' || kind === 'number_line'
    const sc = isLarge ? 0.13 : kind === 'twoport' || kind === 'matrix_bracket' || kind === 'det_bars' ? 0.18 : 0.24
    ctx.scale(sc, sc)
    drawCircuitSymbol(ctx, kind, '', dark ? '#e2e8f0' : '#1e293b')
    ctx.restore()
  }, [kind, dark])

  return <canvas ref={ref} width={28} height={22} className="w-7 h-[22px] shrink-0" />
})

export const StampRibbon: React.FC = () => {
  const settings = useAppStore((s) => s.settings)
  const mode = useAppStore((s) => s.stampRibbonMode)
  const customStamps = useAppStore((s) => s.customStamps)
  const pendingStamp = useAppStore((s) => s.pendingStamp)
  const tool = useAppStore((s) => s.tool)

  const setStampRibbonMode = useAppStore((s) => s.setStampRibbonMode)
  const startStampPlacement = useAppStore((s) => s.startStampPlacement)
  const startCustomStampPlacement = useAppStore((s) => s.startCustomStampPlacement)
  const deleteCustomStamp = useAppStore((s) => s.deleteCustomStamp)
  const setActiveModal = useAppStore((s) => s.setActiveModal)

  const isInk = settings.canvas.theme === 'ink'
  const presets = mode === 'circuits' ? CIRCUIT_SYMBOLS : mode === 'math' ? MATH_SYMBOLS : []
  const userCustoms =
    mode === 'circuits' || mode === 'math'
      ? customStamps.filter((s) => s.category === mode)
      : []

  const tabs: Array<{ id: StampRibbonMode; label: string }> = [
    { id: 'blank', label: '空白' },
    { id: 'circuits', label: '电路' },
    { id: 'math', label: '数学' }
  ]

  return (
    <div
      className="h-9 px-3 border-b flex items-center gap-2 shrink-0 z-20 select-none"
      style={{
        backgroundColor: 'var(--bg-panel)',
        borderColor: 'var(--border-subtle)',
        color: 'var(--text-primary)'
      }}
    >
      {/* 左侧类型切换：默认空白 */}
      <div className="flex items-center gap-0.5 p-0.5 rounded-lg bg-slate-500/10 shrink-0 text-[11px]">
        {tabs.map((t) => {
          const active = mode === t.id
          return (
            <button
              key={t.id}
              onClick={() => setStampRibbonMode(t.id)}
              className={`px-2.5 py-1 rounded-md transition ${
                active
                  ? 'bg-white dark:bg-slate-800 shadow-sm font-semibold text-sky-600 dark:text-sky-300'
                  : 'opacity-65 hover:opacity-100'
              }`}
            >
              {t.label}
            </button>
          )
        })}
      </div>

      {/* 中间：类似 Word 插入形状的快捷预设图元栏（空白态完全留白零干扰） */}
      {mode !== 'blank' ? (
        <div className="flex-1 flex items-center gap-1 overflow-x-auto py-0.5 min-w-0">
          {presets.map((sym) => {
            const active = tool === 'stamp' && pendingStamp?.kind === sym.kind
            return (
              <button
                key={sym.kind}
                onClick={() => startStampPlacement(sym.kind, sym.defaultLabel)}
                className={`flex items-center gap-1 px-2 py-0.5 rounded-lg border text-[11px] shrink-0 transition ${
                  active
                    ? 'bg-sky-500/15 border-sky-500/50 text-sky-600 dark:text-sky-300 font-medium'
                    : 'border-transparent hover:bg-slate-500/10'
                }`}
                title={`${sym.name}（点选后在画布单击放置，R 旋转，[ / ] 缩放）`}
              >
                <MiniStampIcon kind={sym.kind} dark={isInk} />
                <span>{sym.shortName}</span>
              </button>
            )
          })}

          {userCustoms.length > 0 && <div className="w-px h-4 mx-1 bg-slate-400/30 shrink-0" />}

          {userCustoms.map((cst) => {
            const active = tool === 'stamp' && pendingStamp?.customStampId === cst.id
            return (
              <div
                key={cst.id}
                onClick={() => startCustomStampPlacement(cst)}
                className={`group flex items-center gap-1.5 pl-2 pr-1.5 py-0.5 rounded-lg border text-[11px] shrink-0 cursor-pointer transition ${
                  active
                    ? 'bg-violet-500/15 border-violet-500/50 text-violet-600 dark:text-violet-300 font-medium'
                    : 'border-transparent hover:bg-slate-500/10'
                }`}
                title={`AI 定制图元：${cst.name}`}
              >
                <span
                  className="w-5 h-5 flex items-center justify-center [&>svg]:w-5 [&>svg]:h-5 shrink-0"
                  dangerouslySetInnerHTML={{ __html: cst.svg }}
                />
                <span className="max-w-[76px] truncate">{cst.name}</span>
                <button
                  type="button"
                  onClick={(e) => {
                    e.stopPropagation()
                    void deleteCustomStamp(cst.id)
                  }}
                  className="p-0.5 rounded opacity-0 group-hover:opacity-80 hover:!opacity-100 hover:bg-rose-500/15 hover:text-rose-500 transition"
                  title="删除此自定义图元"
                >
                  <X className="w-3 h-3" />
                </button>
              </div>
            )
          })}
        </div>
      ) : (
        <div className="flex-1" />
      )}

      {/* 最右侧：+ 新建（打开 AI 图元工坊对话生成图元） */}
      <button
        onClick={() => setActiveModal('stamp_workshop')}
        className="flex items-center gap-1 px-2.5 py-1 rounded-lg bg-sky-500/12 text-sky-600 dark:text-sky-300 hover:bg-sky-500/20 text-[11px] font-medium shrink-0 transition"
        title="打开 AI 图元工坊：用自然语言让 AI 为你定制专属矢量图元"
      >
        <Sparkles className="w-3 h-3" />
        <span>新建</span>
      </button>
    </div>
  )
}
