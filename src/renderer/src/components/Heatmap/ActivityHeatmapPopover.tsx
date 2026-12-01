import React, { useMemo, useState } from 'react'
import { X, Flame } from 'lucide-react'
import { DEFAULT_SUBJECTS, type DailySubjectActivity, type SubjectId } from '../../../../shared/types'
import { useAppStore } from '../../store/useAppStore'

interface DayCell {
  dateKey: string
  month: number
  dayOfWeek: number // 0=Sun..6=Sat
  weekIndex: number
  entries: Array<{
    subjectId: SubjectId
    name: string
    short: string
    color: string
    data: DailySubjectActivity
  }>
  total: number
}

function toDateKey(d: Date): string {
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`
}

function intensityOpacity(total: number): number {
  if (total <= 0) return 0
  if (total === 1) return 0.38
  if (total <= 3) return 0.62
  if (total <= 6) return 0.82
  return 1
}

const MONTH_NAMES = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec']

export const ActivityHeatmapPopover: React.FC = () => {
  const heatmapOpen = useAppStore((s) => s.heatmapOpen)
  const setHeatmapOpen = useAppStore((s) => s.setHeatmapOpen)
  const settings = useAppStore((s) => s.settings)
  const activityCalendar = useAppStore((s) => s.activityCalendar)
  const records = useAppStore((s) => s.records)
  const openRecord = useAppStore((s) => s.openRecord)

  const currentYear = new Date().getFullYear()
  const [selectedYear, setSelectedYear] = useState<'rolling' | number>('rolling')
  const [filterSubject, setFilterSubject] = useState<SubjectId | null>(null)
  const [hovered, setHovered] = useState<{ cell: DayCell; x: number; y: number } | null>(null)
  const [pickedDateKey, setPickedDateKey] = useState<string | null>(null)

  const subjects = settings.subjects?.length ? settings.subjects : DEFAULT_SUBJECTS
  const isInk = settings.canvas.theme === 'ink'

  const availableYears = useMemo(() => {
    const years = new Set<number>([currentYear])
    for (const k of Object.keys(activityCalendar)) {
      const y = Number(k.slice(0, 4))
      if (Number.isFinite(y) && y >= 2020) years.add(y)
    }
    return Array.from(years).sort((a, b) => b - a)
  }, [activityCalendar, currentYear])

  const { cells, weekCount, monthLabels, totalCount, activeDays, streakDays } = useMemo(() => {
    let start: Date
    let end: Date
    if (selectedYear === 'rolling') {
      end = new Date()
      end.setHours(0, 0, 0, 0)
      start = new Date(end)
      start.setDate(start.getDate() - 364)
      // 向前回退到周日对齐列
      start.setDate(start.getDate() - start.getDay())
    } else {
      start = new Date(selectedYear, 0, 1)
      start.setDate(start.getDate() - start.getDay())
      end = new Date(selectedYear, 11, 31)
    }

    const subjectMap = new Map(subjects.map((s) => [s.id, s]))
    const list: DayCell[] = []
    const mLabels: Array<{ weekIndex: number; label: string }> = []
    let lastMonth = -1
    let total = 0
    let daysWithActivity = 0

    const cursor = new Date(start)
    let idx = 0
    while (cursor <= end) {
      const dateKey = toDateKey(cursor)
      const weekIndex = Math.floor(idx / 7)
      const dayOfWeek = cursor.getDay()
      const month = cursor.getMonth()

      if (dayOfWeek === 0 && month !== lastMonth) {
        mLabels.push({ weekIndex, label: MONTH_NAMES[month] })
        lastMonth = month
      }

      const rawDay = activityCalendar[dateKey] || {}
      const entries: DayCell['entries'] = []
      for (const [sid, data] of Object.entries(rawDay)) {
        if (!data || data.total <= 0) continue
        if (filterSubject && sid !== filterSubject) continue
        const info = subjectMap.get(sid) || {
          id: sid,
          name: sid,
          short: sid.slice(0, 2),
          color: '#64748b',
          pitfallHints: ''
        }
        entries.push({
          subjectId: sid,
          name: info.name,
          short: info.short,
          color: info.color,
          data
        })
      }
      entries.sort((a, b) => b.data.total - a.data.total)
      const dayTotal = entries.reduce((sum, e) => sum + e.data.total, 0)
      total += dayTotal
      if (dayTotal > 0) daysWithActivity++

      list.push({
        dateKey,
        month,
        dayOfWeek,
        weekIndex,
        entries,
        total: dayTotal
      })

      cursor.setDate(cursor.getDate() + 1)
      idx++
    }

    // 计算当前连续学习天数（从今天或昨天倒推）
    let streak = 0
    const probe = new Date()
    probe.setHours(0, 0, 0, 0)
    for (let step = 0; step < 400; step++) {
      const k = toDateKey(probe)
      const d = activityCalendar[k]
      const has = d && Object.values(d).some((v) => v && v.total > 0)
      if (has) {
        streak++
      } else if (step > 0) {
        break
      }
      probe.setDate(probe.getDate() - 1)
    }

    return {
      cells: list,
      weekCount: Math.ceil(list.length / 7),
      monthLabels: mLabels,
      totalCount: total,
      activeDays: daysWithActivity,
      streakDays: streak
    }
  }, [activityCalendar, subjects, selectedYear, filterSubject])

  const pickedDayRecords = useMemo(() => {
    if (!pickedDateKey) return []
    return records.filter((r) => toDateKey(new Date(r.updatedAt)) === pickedDateKey)
  }, [pickedDateKey, records])

  if (!heatmapOpen) return null

  const cellSize = 11
  const cellGap = 3
  const step = cellSize + cellGap
  const leftPad = 28
  const topPad = 18
  const svgW = leftPad + weekCount * step + 6
  const svgH = topPad + 7 * step + 4
  const emptyColor = isInk ? 'rgba(148,163,184,0.12)' : 'rgba(15,23,42,0.07)'

  return (
    <div
      className="fixed inset-0 z-40"
      onClick={() => setHeatmapOpen(false)}
    >
      <div
        className="fixed top-11 right-4 w-[min(860px,calc(100vw-32px))] rounded-2xl border shadow-2xl p-4 space-y-3 backdrop-blur-md"
        style={{
          backgroundColor: 'var(--bg-elevated)',
          borderColor: 'var(--border-subtle)',
          color: 'var(--text-primary)'
        }}
        onClick={(e) => e.stopPropagation()}
      >
        {/* 头部总览 + 年份切换 */}
        <div className="flex items-center justify-between gap-3 flex-wrap">
          <div className="flex items-center gap-3 text-xs">
            <span className="text-sm font-semibold">
              {selectedYear === 'rolling' ? '过去一年' : `${selectedYear} 年`} 共 {totalCount} 次学习活动
            </span>
            <span className="opacity-60">活跃 {activeDays} 天</span>
            {streakDays > 0 && (
              <span className="flex items-center gap-1 px-2 py-0.5 rounded-full bg-amber-500/15 text-amber-600 dark:text-amber-300 font-medium">
                <Flame className="w-3 h-3" /> 连续 {streakDays} 天
              </span>
            )}
          </div>

          <div className="flex items-center gap-1.5 text-xs">
            <button
              onClick={() => setSelectedYear('rolling')}
              className={`px-2.5 py-1 rounded-lg transition ${
                selectedYear === 'rolling'
                  ? 'bg-sky-600 text-white font-medium'
                  : 'hover:bg-slate-500/10 opacity-70'
              }`}
            >
              近一年
            </button>
            {availableYears.map((y) => (
              <button
                key={y}
                onClick={() => setSelectedYear(y)}
                className={`px-2.5 py-1 rounded-lg font-mono transition ${
                  selectedYear === y
                    ? 'bg-sky-600 text-white font-medium'
                    : 'hover:bg-slate-500/10 opacity-70'
                }`}
              >
                {y}
              </button>
            ))}
            <button
              onClick={() => setHeatmapOpen(false)}
              className="ml-1 p-1 rounded-lg hover:bg-slate-500/10 opacity-65 hover:opacity-100"
            >
              <X className="w-4 h-4" />
            </button>
          </div>
        </div>

        {/* SVG 分科斜线热力图网格 */}
        <div
          className="relative rounded-xl border p-3 overflow-x-auto"
          style={{ backgroundColor: 'var(--bg-canvas)', borderColor: 'var(--border-subtle)' }}
          onMouseLeave={() => setHovered(null)}
        >
          <svg width={svgW} height={svgH} className="block select-none">
            <defs>
              {cells.map((c) => {
                if (c.entries.length < 2) return null
                const x = leftPad + c.weekIndex * step
                const y = topPad + c.dayOfWeek * step
                return (
                  <clipPath key={`clip-${c.dateKey}`} id={`cwk-hm-${c.dateKey}`}>
                    <rect x={x} y={y} width={cellSize} height={cellSize} rx={2.5} ry={2.5} />
                  </clipPath>
                )
              })}
            </defs>

            {/* 月份坐标 */}
            {monthLabels.map((m, i) => (
              <text
                key={`${m.label}-${i}`}
                x={leftPad + m.weekIndex * step}
                y={11}
                fontSize={10}
                fill={isInk ? '#94a3b8' : '#64748b'}
              >
                {m.label}
              </text>
            ))}

            {/* 星期坐标 */}
            {[
              [1, 'Mon'],
              [3, 'Wed'],
              [5, 'Fri']
            ].map(([dow, label]) => (
              <text
                key={label}
                x={0}
                y={topPad + Number(dow) * step + 9}
                fontSize={10}
                fill={isInk ? '#94a3b8' : '#64748b'}
              >
                {label}
              </text>
            ))}

            {/* 每日格子 */}
            {cells.map((c) => {
              const x = leftPad + c.weekIndex * step
              const y = topPad + c.dayOfWeek * step
              const count = c.entries.length
              const isPicked = pickedDateKey === c.dateKey

              return (
                <g
                  key={c.dateKey}
                  className="cursor-pointer"
                  onMouseEnter={(e) => {
                    const rect = e.currentTarget.getBoundingClientRect()
                    setHovered({ cell: c, x: rect.left + rect.width / 2, y: rect.top })
                  }}
                  onClick={() => setPickedDateKey(c.total > 0 ? c.dateKey : null)}
                >
                  {count === 0 && (
                    <rect
                      x={x}
                      y={y}
                      width={cellSize}
                      height={cellSize}
                      rx={2.5}
                      ry={2.5}
                      fill={emptyColor}
                    />
                  )}

                  {count === 1 && (
                    <rect
                      x={x}
                      y={y}
                      width={cellSize}
                      height={cellSize}
                      rx={2.5}
                      ry={2.5}
                      fill={c.entries[0].color}
                      fillOpacity={intensityOpacity(c.entries[0].data.total)}
                    />
                  )}

                  {/* 双科：45° 对角斜线双色分割 */}
                  {count === 2 && (
                    <g clipPath={`url(#cwk-hm-${c.dateKey})`}>
                      <polygon
                        points={`${x},${y} ${x + cellSize},${y} ${x},${y + cellSize}`}
                        fill={c.entries[0].color}
                        fillOpacity={intensityOpacity(c.entries[0].data.total)}
                      />
                      <polygon
                        points={`${x + cellSize},${y} ${x + cellSize},${y + cellSize} ${x},${y + cellSize}`}
                        fill={c.entries[1].color}
                        fillOpacity={intensityOpacity(c.entries[1].data.total)}
                      />
                    </g>
                  )}

                  {/* 三科：优雅三斜带分割 */}
                  {count === 3 && (
                    <g clipPath={`url(#cwk-hm-${c.dateKey})`}>
                      <polygon
                        points={`${x},${y} ${x + cellSize * 0.72},${y} ${x},${y + cellSize * 0.72}`}
                        fill={c.entries[0].color}
                        fillOpacity={intensityOpacity(c.entries[0].data.total)}
                      />
                      <polygon
                        points={`${x + cellSize * 0.72},${y} ${x + cellSize},${y} ${x + cellSize},${y + cellSize * 0.28} ${x + cellSize * 0.28},${y + cellSize} ${x},${y + cellSize} ${x},${y + cellSize * 0.72}`}
                        fill={c.entries[1].color}
                        fillOpacity={intensityOpacity(c.entries[1].data.total)}
                      />
                      <polygon
                        points={`${x + cellSize},${y + cellSize * 0.28} ${x + cellSize},${y + cellSize} ${x + cellSize * 0.28},${y + cellSize}`}
                        fill={c.entries[2].color}
                        fillOpacity={intensityOpacity(c.entries[2].data.total)}
                      />
                    </g>
                  )}

                  {/* 4 科及以上：取前 2 科双色斜切 + 右下角微光圆点提示更多科目 */}
                  {count >= 4 && (
                    <g clipPath={`url(#cwk-hm-${c.dateKey})`}>
                      <polygon
                        points={`${x},${y} ${x + cellSize},${y} ${x},${y + cellSize}`}
                        fill={c.entries[0].color}
                        fillOpacity={intensityOpacity(c.entries[0].data.total)}
                      />
                      <polygon
                        points={`${x + cellSize},${y} ${x + cellSize},${y + cellSize} ${x},${y + cellSize}`}
                        fill={c.entries[1].color}
                        fillOpacity={intensityOpacity(c.entries[1].data.total)}
                      />
                      <circle cx={x + cellSize - 2.3} cy={y + cellSize - 2.3} r={1.6} fill="#ffffff" />
                    </g>
                  )}

                  {isPicked && (
                    <rect
                      x={x - 1}
                      y={y - 1}
                      width={cellSize + 2}
                      height={cellSize + 2}
                      rx={3}
                      fill="none"
                      stroke="#0ea5e9"
                      strokeWidth={1.4}
                    />
                  )}
                </g>
              )
            })}
          </svg>
        </div>

        {/* 底部科目图例（支持单科点击过滤） + 色阶说明 */}
        <div className="flex items-center justify-between gap-2 flex-wrap text-[11px]">
          <div className="flex items-center gap-1.5 flex-wrap">
            <button
              onClick={() => setFilterSubject(null)}
              className={`px-2 py-0.5 rounded-lg transition ${
                filterSubject === null ? 'bg-slate-500/18 font-medium' : 'opacity-65 hover:opacity-100'
              }`}
            >
              全部科目
            </button>
            {subjects.map((s) => {
              const active = filterSubject === s.id
              return (
                <button
                  key={s.id}
                  onClick={() => setFilterSubject(active ? null : s.id)}
                  className={`flex items-center gap-1.5 px-2 py-0.5 rounded-lg transition ${
                    active ? 'bg-slate-500/18 font-medium' : 'opacity-75 hover:opacity-100'
                  }`}
                >
                  <span className="w-2.5 h-2.5 rounded-sm shrink-0" style={{ backgroundColor: s.color }} />
                  <span>{s.name}</span>
                </button>
              )
            })}
          </div>

          <div className="flex items-center gap-1.5 opacity-65">
            <span>少</span>
            {[0.12, 0.38, 0.62, 0.82, 1].map((op, i) => (
              <span
                key={i}
                className="w-2.5 h-2.5 rounded-sm"
                style={{
                  backgroundColor: i === 0 ? emptyColor : filterSubject ? (subjects.find((s) => s.id === filterSubject)?.color || '#22c55e') : '#22c55e',
                  opacity: i === 0 ? 1 : op
                }}
              />
            ))}
            <span>多 · 多科斜线分割</span>
          </div>
        </div>

        {/* 点击有记录的格子时，底部展开当天记录快捷跳转 */}
        {pickedDateKey && (
          <div
            className="pt-2.5 border-t text-xs space-y-1.5"
            style={{ borderColor: 'var(--border-subtle)' }}
          >
            <div className="flex items-center justify-between opacity-70">
              <span>{pickedDateKey} 的演算记录</span>
              <button onClick={() => setPickedDateKey(null)} className="hover:opacity-100">
                收起
              </button>
            </div>
            {pickedDayRecords.length === 0 ? (
              <div className="opacity-55 text-[11px]">当天活动主要来自全屏批注存图或已删除草稿</div>
            ) : (
              <div className="flex flex-wrap gap-1.5">
                {pickedDayRecords.map((r) => (
                  <button
                    key={r.id}
                    onClick={() => {
                      void openRecord(r.id)
                      setHeatmapOpen(false)
                    }}
                    className="px-2.5 py-1 rounded-lg border hover:border-sky-500/50 hover:bg-sky-500/8 transition"
                    style={{ borderColor: 'var(--border-subtle)' }}
                  >
                    {r.title}
                  </button>
                ))}
              </div>
            )}
          </div>
        )}
      </div>

      {/* 鼠标悬停详情浮卡 */}
      {hovered && (
        <div
          className="fixed z-50 pointer-events-none w-64 rounded-xl border shadow-xl p-2.5 text-xs space-y-1.5"
          style={{
            left: Math.max(12, Math.min(window.innerWidth - 272, hovered.x - 128)),
            top: Math.max(12, hovered.y - 118),
            backgroundColor: 'var(--bg-elevated)',
            borderColor: 'var(--border-subtle)',
            color: 'var(--text-primary)'
          }}
        >
          <div className="flex items-center justify-between font-semibold">
            <span className="font-mono">{hovered.cell.dateKey}</span>
            <span className="text-[11px] opacity-70">
              {hovered.cell.total > 0 ? `共 ${hovered.cell.total} 次活动` : '暂无学习记录'}
            </span>
          </div>

          {hovered.cell.entries.map((ent) => (
            <div key={ent.subjectId} className="space-y-0.5 text-[11px]">
              <div className="flex items-center justify-between">
                <span className="flex items-center gap-1.5 font-medium">
                  <span className="w-2 h-2 rounded-full" style={{ backgroundColor: ent.color }} />
                  {ent.name}
                </span>
                <span className="opacity-70">
                  {[
                    ent.data.draftEdits ? `演草 ${ent.data.draftEdits}` : '',
                    ent.data.aiTurns ? `AI ${ent.data.aiTurns}` : '',
                    ent.data.overlaySaves ? `批注 ${ent.data.overlaySaves}` : ''
                  ]
                    .filter(Boolean)
                    .join(' · ')}
                </span>
              </div>
              {ent.data.titles.length > 0 && (
                <div className="pl-3.5 opacity-60 truncate">
                  {ent.data.titles.slice(0, 2).join(' / ')}
                  {ent.data.titles.length > 2 ? ` +${ent.data.titles.length - 2}` : ''}
                </div>
              )}
            </div>
          ))}
        </div>
      )}
    </div>
  )
}
