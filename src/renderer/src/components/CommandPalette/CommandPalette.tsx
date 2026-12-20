import React, { useEffect, useState } from 'react'
import {
  Zap,
  Grid3X3,
  TrendingUp,
  BookMarked,
  BookOpen,
  SlidersHorizontal,
  Camera,
  FilePlus2,
  Sun,
  Moon,
  Grid2X2,
  CircleDot,
  Images,
  X,
  ArrowRight
} from 'lucide-react'
import { useAppStore } from '../../store/useAppStore'

interface ToolCardItem {
  id: string
  category: '理工外挂' | '学习与记忆' | '屏幕与画布'
  title: string
  badge: string
  shortDesc: string
  detailTitle: string
  detailBody: string
  highlights: string[]
  shortcutHint?: string
  accent: string
  icon: React.ReactNode
  action: () => void
}

export const CommandPalette: React.FC = () => {
  const activeModal = useAppStore((s) => s.activeModal)
  const setActiveModal = useAppStore((s) => s.setActiveModal)
  const settings = useAppStore((s) => s.settings)
  const updateSettings = useAppStore((s) => s.updateSettings)
  const createNewRecord = useAppStore((s) => s.createNewRecord)
  const addProblemImage = useAppStore((s) => s.addProblemImage)
  const setDocReaderOpen = useAppStore((s) => s.setDocReaderOpen)

  const [selectedId, setSelectedId] = useState<string>('circuits')

  useEffect(() => {
    if (activeModal === 'command') {
      setSelectedId('circuits')
    }
  }, [activeModal])

  if (activeModal !== 'command') return null

  const items: ToolCardItem[] = [
    {
      id: 'circuits',
      category: '理工外挂',
      title: '电路工具箱',
      badge: '印章 + 相量',
      shortDesc: '标准电路元件落笔 & 复数相量速算',
      detailTitle: '电路分析专属工具箱',
      detailBody:
        '专为电路分析、模电课程打造。手画等效电路时不用费劲画歪歪扭扭的锯齿电阻和受控源，直接选用矢量元件一键落笔；算正弦稳态复阻抗时，直接输入极坐标与并联式即可秒出结果。',
      highlights: [
        '内置 12 种矢量电路符号（电阻/电容/电感/交直流源/受控源/理想运放/接地等），放置时按 R 旋转 90°',
        '支持 10∠30° // (5+j10) 混合四则与并联运算，同时输出直角坐标与极坐标',
        '验算结果可一键钉在画布角落对照演算'
      ],
      accent: '#d97706',
      icon: <Zap className="w-4 h-4 text-amber-500" />,
      action: () => setActiveModal('circuits')
    },
    {
      id: 'matrix',
      category: '理工外挂',
      title: '线代矩阵核对',
      badge: 'RREF 分步',
      shortDesc: '逐步初等行变换、行列式、逆矩阵与特征值',
      detailTitle: '线性代数矩阵验算 & RREF 分步核对器',
      detailBody:
        '专门治线性代数算到一半怀疑某一步初等行变换算错数。输入任意维度矩阵即可一步步展示高斯-约旦消元过程，帮你迅速定位哪一行系数的加减乘除算马虎了。',
      highlights: [
        '完整展开每一步行变换中文描述（如 R2 ← R2 - 2·R1），与手算步骤一一对照',
        '同步给出秩 Rank(A)、行列式 det(A)、逆矩阵 A⁻¹ 及特征值 λ',
        '纯本地离线瞬算，结果支持一键钉到画布'
      ],
      accent: '#7c3aed',
      icon: <Grid3X3 className="w-4 h-4 text-violet-500" />,
      action: () => setActiveModal('matrix')
    },
    {
      id: 'calculus',
      category: '理工外挂',
      title: '高数微积分 & 绘图',
      badge: '符号 + 2D 曲线',
      shortDesc: '离线求导、不定/定积分、解方程与函数贴图',
      detailTitle: '高等数学符号验算与 2D 函数图像贴图',
      detailBody:
        '做高数导数、积分或含参曲线题时，不用切去网页也能立刻验证手算结果，并把多条函数曲线直接画出来贴进当前草稿纸里辅助直觉理解。',
      highlights: [
        '支持离线符号求导、不定积分（自动补 +C）、定积分数值近似、方程求解与化简',
        '支持多条函数同屏 2D 曲线绘制与自定义 x 区间',
        '函数图像可一键贴入当前手写画板，方便标注交点与极值'
      ],
      accent: '#0284c7',
      icon: <TrendingUp className="w-4 h-4 text-sky-500" />,
      action: () => setActiveModal('calculus')
    },
    {
      id: 'float_ball',
      category: '屏幕与画布',
      title: '悬浮球 · 全屏透明批注',
      badge: settings.canvas.floatBallShortcut || 'Alt+M',
      shortDesc: '缩成桌面悬浮球，随时在网课/PDF 上透明圈画并存图库',
      detailTitle: '悬浮球 & 全屏透明压感批注模式',
      detailBody:
        '刷 B 站网课、看电子教材或 PPT 时，一键把主软件缩成桌边悬浮球。需要圈画批注时左键点球，直接在当前屏幕画面上落笔推导；画完右键点球即自动把底层画面与手绘合成保存到当前科目的专属图库。',
      highlights: [
        `按 ${settings.canvas.floatBallShortcut || 'Alt+M'} 或鼠标中键点击悬浮球，随时切换主窗口与悬浮球`,
        '左键悬浮球进入全屏透明画布（支持底色 0%~95% 透明度滑块与白/暗纸切换）',
        '右键悬浮球退出绘画并自动合成保存（未落笔时不存空图），回到主界面点输入框旁「图库」直接发 AI'
      ],
      shortcutHint: settings.canvas.floatBallShortcut || 'Alt+M',
      accent: '#0ea5e9',
      icon: <CircleDot className="w-4 h-4 text-sky-500" />,
      action: () => {
        setActiveModal('none')
        void window.cwk.toggleFloatBall()
      }
    },
    {
      id: 'gallery',
      category: '学习与记忆',
      title: '当前科目图库',
      badge: '按日期分科隔离',
      shortDesc: '查看全屏批注保存的合成图，一键带入 AI 提问',
      detailTitle: '按科目严格隔离的日期图库',
      detailBody:
        '统一收纳你在全屏透明画布中保存下来的「底层画面 + 手绘批注」合成图。不同科目的图库彼此独立不串库，左侧按日期目录自动归类，方便考前复盘或勾选多图直接发给 AI 导师讲解查错。',
      highlights: [
        '严格分科隔离：当前在什么科目就只展示该科目的图库',
        '左侧日期目录自动归档，右侧支持大图预览、设为题干或勾选多图发 AI',
        '在主界面右下角文字输入框旁边也有快捷「图库」按钮一键直达'
      ],
      accent: '#ec4899',
      icon: <Images className="w-4 h-4 text-pink-500" />,
      action: () => setActiveModal('gallery')
    },
    {
      id: 'history',
      category: '学习与记忆',
      title: '历史向量记忆库',
      badge: '语义检索 + 重做',
      shortDesc: '管理自动保存的错题笔记、向量语义搜索与到期复习',
      detailTitle: '自动历史档案、向量检索与 SM-2 错题重做',
      detailBody:
        '所有演算记录与 AI 对话都会自动落盘保存并建立向量索引。AI 导师不仅能主动检索你过去犯过的同类马虎，还可以直接修改并保存这里的精炼笔记与易错标签。',
      highlights: [
        '支持自然语言向量语义搜索历史相似题与过往错因',
        '内置 SM-2 间隔重复算法自动筛出「到期重做」错题',
        '点「重做」自动隐藏红笔批注并新建干净草稿重新推算'
      ],
      accent: '#10b981',
      icon: <BookMarked className="w-4 h-4 text-emerald-500" />,
      action: () => setActiveModal('history')
    },
    {
      id: 'markdown_reader',
      category: '学习与记忆',
      title: 'Markdown 文档阅读器',
      badge: 'Ctrl+O / 拖入',
      shortDesc: '像 Obsidian 一样阅读本地 .md 笔记、大纲、流程图与公式',
      detailTitle: 'Obsidian 风格本地 Markdown 复习阅读器',
      detailBody:
        '无需切换外部阅读软件，直接打开本地 .md 提纲或整个笔记文件夹。支持左侧自动大纲跳转、Mermaid 流程图、彩色 Callout 提示框与 LaTeX 公式；并排模式下可以边看复习提纲、边在画布默写，还能划选段落直接问 AI 导师或钉成画布卡片。',
      highlights: [
        '按 Ctrl+O 选文件，或直接把 .md 文件拖进 CwK_Mentor 窗口自动渲染',
        '支持打开整个文件夹浏览所有 .md 文档，并记住最近打开历史',
        '支持一键切换「并排对照」与「宽屏沉浸」两种阅读模式'
      ],
      shortcutHint: 'Ctrl+O',
      accent: '#0ea5e9',
      icon: <BookOpen className="w-4 h-4 text-sky-500" />,
      action: () => {
        setActiveModal('none')
        setDocReaderOpen(true)
      }
    },
    {
      id: 'capture',
      category: '屏幕与画布',
      title: '区域截屏入题干',
      badge: settings.canvas.captureShortcut || 'Alt+S',
      shortDesc: '框选网课或 PDF 中的一道题，自动吸到画布顶部',
      detailTitle: '全局框选截屏入题干区',
      detailBody:
        '不用先切软件、也不用手动复制粘贴。按下全局快捷键即可框选任意屏幕区域，题目图片会自动进入当前演算页顶部的可折叠题干区，支持同题叠加多张截图一起发给 AI。',
      highlights: [
        `全局快捷键 ${settings.canvas.captureShortcut || 'Alt+S'} 随时呼出框选`,
        '也支持在画布中直接按 Ctrl+V 粘贴剪贴板截图',
        '题干区可折叠缩放，不占用下方演算面积'
      ],
      shortcutHint: settings.canvas.captureShortcut || 'Alt+S',
      accent: '#6366f1',
      icon: <Camera className="w-4 h-4 text-indigo-500" />,
      action: () => {
        setActiveModal('none')
        void window.cwk.triggerCapture().then((d) => {
          if (d) void addProblemImage(d)
        })
      }
    },
    {
      id: 'canvas_prefs',
      category: '屏幕与画布',
      title: '新建页 / 底纹 / 主题',
      badge: '画布快捷动作',
      shortDesc: '快速切换点阵/坐标网底纹、护眼主题或新建演算页',
      detailTitle: '画布快捷切换与新开演算页',
      detailBody:
        '按需调整手写纸张底纹与护眼明暗主题：做高数画图像可切坐标网格，日常推导推荐温润点阵纸，夜间学习可一键切换柔墨暗色模式。',
      highlights: [
        `当前主题：${settings.canvas.theme === 'paper' ? '温润纸白' : '柔墨暗色'} · 当前底纹：${settings.canvas.grid === 'dot' ? '点阵纸' : settings.canvas.grid === 'coord' ? '坐标网格' : '纯白无格'}`,
        '点击右下角「使用」将立即新建一张干净演算页',
        '你也可以在下方直接一键切换底纹或主题'
      ],
      accent: '#64748b',
      icon: <FilePlus2 className="w-4 h-4 text-slate-500" />,
      action: () => {
        setActiveModal('none')
        void createNewRecord()
      }
    },
    {
      id: 'settings',
      category: '屏幕与画布',
      title: '设置中心',
      badge: 'API / ACP / 笔尖',
      shortDesc: '配置接口、本地代理、向量模型、自定义科目与笔尖点',
      detailTitle: 'CwK_Mentor 配置中心',
      detailBody:
        '集中管理 Direct API 与本地代理开关、ACP 协议连接、Embedding 向量模型、自定义科目名称与颜色、全局文字大小以及 OneNote 风格悬板笔尖点样式。',
      highlights: [
        '支持 HTTP / HTTPS / SOCKS5 本地代理与一键测通',
        '自由重命名或新增任意自定义科目与防坑重点',
        '实时调节全局字号、悬板笔尖点预设与大小'
      ],
      accent: '#475569',
      icon: <SlidersHorizontal className="w-4 h-4 text-slate-500" />,
      action: () => setActiveModal('settings', 'api')
    }
  ]

  const current = items.find((i) => i.id === selectedId) || items[0]

  const cycleGrid = () => {
    const order: Array<'dot' | 'coord' | 'blank'> = ['dot', 'coord', 'blank']
    const nextGrid = order[(order.indexOf(settings.canvas.grid) + 1) % order.length]
    void updateSettings({ ...settings, canvas: { ...settings.canvas, grid: nextGrid } })
  }

  const toggleTheme = () => {
    const nextTheme = settings.canvas.theme === 'paper' ? 'ink' : 'paper'
    void updateSettings({ ...settings, canvas: { ...settings.canvas, theme: nextTheme } })
  }

  const categories: Array<ToolCardItem['category']> = ['理工外挂', '学习与记忆', '屏幕与画布']

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/30 backdrop-blur-[3px]"
      onClick={() => setActiveModal('none')}
    >
      <div
        className="w-[780px] max-w-[94vw] h-[560px] max-h-[84vh] flex rounded-2xl border shadow-2xl overflow-hidden"
        style={{
          backgroundColor: 'var(--bg-elevated)',
          borderColor: 'var(--border-subtle)',
          color: 'var(--text-primary)'
        }}
        onClick={(e) => e.stopPropagation()}
      >
        {/* 左侧工具列表 */}
        <div
          className="w-[290px] shrink-0 border-r flex flex-col"
          style={{ backgroundColor: 'var(--bg-panel)', borderColor: 'var(--border-subtle)' }}
        >
          <div
            className="px-4 py-3.5 border-b flex items-center justify-between"
            style={{ borderColor: 'var(--border-subtle)' }}
          >
            <span className="text-sm font-semibold">工具箱</span>
            <span className="text-[11px] opacity-55">点选查看说明</span>
          </div>

          <div className="flex-1 overflow-y-auto p-2.5 space-y-3">
            {categories.map((cat) => (
              <div key={cat} className="space-y-1">
                <div className="px-2 text-[11px] font-medium opacity-50">{cat}</div>
                {items
                  .filter((i) => i.category === cat)
                  .map((item) => {
                    const active = item.id === current.id
                    return (
                      <button
                        key={item.id}
                        onClick={() => setSelectedId(item.id)}
                        onDoubleClick={() => item.action()}
                        className={`w-full flex items-center gap-2.5 px-2.5 py-2 rounded-xl text-left transition ${
                          active
                            ? 'bg-sky-500/14 shadow-sm'
                            : 'hover:bg-slate-500/8'
                        }`}
                      >
                        <div className="p-2 rounded-lg bg-slate-500/10 shrink-0">{item.icon}</div>
                        <div className="min-w-0 flex-1">
                          <div className="flex items-center justify-between gap-1">
                            <span className="text-xs font-semibold truncate">{item.title}</span>
                          </div>
                          <div className="text-[11px] opacity-60 truncate mt-0.5">{item.shortDesc}</div>
                        </div>
                      </button>
                    )
                  })}
              </div>
            ))}
          </div>
        </div>

        {/* 右侧图文详介 + 右下角「使用」主按钮 */}
        <div className="flex-1 flex flex-col min-w-0">
          <div
            className="px-6 py-4 border-b flex items-center justify-between"
            style={{ borderColor: 'var(--border-subtle)' }}
          >
            <div className="flex items-center gap-2.5 min-w-0">
              <div className="p-2 rounded-xl bg-slate-500/10">{current.icon}</div>
              <div className="min-w-0">
                <div className="text-base font-semibold truncate">{current.detailTitle}</div>
                <div className="text-xs opacity-60 mt-0.5">{current.badge}</div>
              </div>
            </div>
            <button
              onClick={() => setActiveModal('none')}
              className="p-1.5 rounded-lg hover:bg-slate-500/10 opacity-70 hover:opacity-100"
            >
              <X className="w-4 h-4" />
            </button>
          </div>

          <div className="flex-1 overflow-y-auto px-6 py-5 space-y-5">
            <p className="text-sm leading-relaxed opacity-90">{current.detailBody}</p>

            <div
              className="p-4 rounded-xl border space-y-2.5"
              style={{ backgroundColor: 'var(--bg-canvas)', borderColor: 'var(--border-subtle)' }}
            >
              <div className="text-xs font-semibold opacity-70">使用亮点与操作提示</div>
              <ul className="space-y-2 text-xs leading-relaxed opacity-85 list-disc pl-4">
                {current.highlights.map((h, idx) => (
                  <li key={idx}>{h}</li>
                ))}
              </ul>
            </div>

            {current.id === 'canvas_prefs' && (
              <div className="flex items-center gap-2.5 flex-wrap">
                <button
                  onClick={cycleGrid}
                  className="flex items-center gap-1.5 px-3 py-2 rounded-xl border text-xs hover:bg-slate-500/10"
                  style={{ borderColor: 'var(--border-subtle)' }}
                >
                  <Grid2X2 className="w-3.5 h-3.5" />
                  <span>
                    切换底纹（{settings.canvas.grid === 'dot' ? '点阵' : settings.canvas.grid === 'coord' ? '坐标网' : '空白'}）
                  </span>
                </button>
                <button
                  onClick={toggleTheme}
                  className="flex items-center gap-1.5 px-3 py-2 rounded-xl border text-xs hover:bg-slate-500/10"
                  style={{ borderColor: 'var(--border-subtle)' }}
                >
                  {settings.canvas.theme === 'paper' ? (
                    <>
                      <Moon className="w-3.5 h-3.5" /> 切换柔墨暗色
                    </>
                  ) : (
                    <>
                      <Sun className="w-3.5 h-3.5 text-amber-400" /> 切换温润纸白
                    </>
                  )}
                </button>
              </div>
            )}
          </div>

          <div
            className="px-6 py-4 border-t flex items-center justify-between"
            style={{ borderColor: 'var(--border-subtle)' }}
          >
            <span className="text-xs opacity-50">
              {current.shortcutHint ? `全局快捷键：${current.shortcutHint}` : '双击左侧卡片也可直接启动'}
            </span>
            <div className="flex items-center gap-2">
              <button
                onClick={() => setActiveModal('none')}
                className="px-4 py-2 rounded-xl text-xs hover:bg-slate-500/10"
              >
                关闭
              </button>
              <button
                onClick={() => current.action()}
                className="flex items-center gap-1.5 px-5 py-2 rounded-xl bg-sky-600 text-white text-xs font-semibold hover:bg-sky-500 shadow-sm transition"
              >
                <span>使用</span>
                <ArrowRight className="w-3.5 h-3.5" />
              </button>
            </div>
          </div>
        </div>
      </div>
    </div>
  )
}
