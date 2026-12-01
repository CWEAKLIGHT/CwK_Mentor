import type { BuiltinStampKind, CanvasStamp, CircuitSymbolKind, MathSymbolKind, StampKind } from '../../../../shared/types'

export interface SymbolMeta<K extends BuiltinStampKind = BuiltinStampKind> {
  kind: K
  name: string
  shortName: string
  defaultLabel: string
  category: 'circuits' | 'math'
}

export const CIRCUIT_SYMBOLS: SymbolMeta<CircuitSymbolKind>[] = [
  { kind: 'resistor', name: '电阻 R', shortName: '电阻', defaultLabel: 'R', category: 'circuits' },
  { kind: 'capacitor', name: '电容 C', shortName: '电容', defaultLabel: 'C', category: 'circuits' },
  { kind: 'inductor', name: '电感 L', shortName: '电感', defaultLabel: 'L', category: 'circuits' },
  { kind: 'vsource_dc', name: '直流电压源', shortName: '直流源', defaultLabel: 'Us', category: 'circuits' },
  { kind: 'vsource_ac', name: '交流相量源', shortName: '交流源', defaultLabel: 'U̇s', category: 'circuits' },
  { kind: 'isource', name: '电流源', shortName: '电流源', defaultLabel: 'Is', category: 'circuits' },
  { kind: 'vcvs', name: '受控电压源', shortName: 'VCVS', defaultLabel: 'μU', category: 'circuits' },
  { kind: 'cccs', name: '受控电流源', shortName: 'CCCS', defaultLabel: 'βI', category: 'circuits' },
  { kind: 'opamp', name: '理想运放', shortName: '运放', defaultLabel: '∞', category: 'circuits' },
  { kind: 'ground', name: '参考接地', shortName: '接地', defaultLabel: '', category: 'circuits' },
  { kind: 'switch', name: '开关 S', shortName: '开关', defaultLabel: 'S', category: 'circuits' },
  { kind: 'node', name: '电路节点', shortName: '节点', defaultLabel: 'a', category: 'circuits' },
  { kind: 'twoport', name: '二端口网络', shortName: '二端口', defaultLabel: 'N', category: 'circuits' }
]

export const MATH_SYMBOLS: SymbolMeta<MathSymbolKind>[] = [
  { kind: 'coord_2d', name: '2D 直角坐标系', shortName: '2D坐标', defaultLabel: '', category: 'math' },
  { kind: 'coord_3d', name: '3D 空间坐标系', shortName: '3D坐标', defaultLabel: '', category: 'math' },
  { kind: 'polar_unit', name: '极坐标 / 单位圆', shortName: '单位圆', defaultLabel: '', category: 'math' },
  { kind: 'number_line', name: '数轴', shortName: '数轴', defaultLabel: '', category: 'math' },
  { kind: 'matrix_bracket', name: '矩阵方括号', shortName: '矩阵[]', defaultLabel: '', category: 'math' },
  { kind: 'det_bars', name: '行列式竖线', shortName: '行列式||', defaultLabel: '', category: 'math' },
  { kind: 'circle_std', name: '标准圆', shortName: '圆', defaultLabel: '', category: 'math' },
  { kind: 'right_triangle', name: '直角三角形', shortName: '直角△', defaultLabel: '', category: 'math' },
  { kind: 'vector_arrow', name: '矢量箭头', shortName: '箭头', defaultLabel: '', category: 'math' }
]

const svgImageCache = new Map<string, HTMLImageElement>()

function drawCustomSvgStamp(
  ctx: CanvasRenderingContext2D,
  svgMarkup: string,
  label: string,
  strokeColor: string,
  onAsyncLoad?: () => void
): void {
  const colored = svgMarkup.replace(/currentColor/gi, strokeColor)
  const cacheKey = `${strokeColor}::${colored}`
  let img = svgImageCache.get(cacheKey)
  if (!img) {
    img = new Image()
    const encoded = `data:image/svg+xml;charset=utf-8,${encodeURIComponent(colored)}`
    img.onload = () => {
      onAsyncLoad?.()
    }
    img.src = encoded
    if (svgImageCache.size > 80) {
      const firstKey = svgImageCache.keys().next().value
      if (firstKey) svgImageCache.delete(firstKey)
    }
    svgImageCache.set(cacheKey, img)
  }
  if (img.complete && img.naturalWidth > 0) {
    ctx.drawImage(img, -55, -55, 110, 110)
  }
  if (label) {
    ctx.save()
    ctx.fillStyle = strokeColor
    ctx.font = '600 13px "Segoe UI", sans-serif'
    ctx.textAlign = 'center'
    ctx.textBaseline = 'top'
    ctx.fillText(label, 0, 58)
    ctx.restore()
  }
}

export function getStampHitRadius(kind: StampKind, scale = 1): number {
  const base =
    kind === 'coord_2d' || kind === 'coord_3d' || kind === 'polar_unit'
      ? 72
      : kind === 'custom_svg' || kind === 'matrix_bracket' || kind === 'det_bars' || kind === 'twoport'
        ? 56
        : 42
  return base * scale
}

export function drawStampSymbol(
  ctx: CanvasRenderingContext2D,
  stamp: Pick<CanvasStamp, 'kind' | 'label' | 'customSvg'>,
  strokeColor: string,
  onAsyncLoad?: () => void
): void {
  if (stamp.kind === 'custom_svg' && stamp.customSvg) {
    drawCustomSvgStamp(ctx, stamp.customSvg, stamp.label, strokeColor, onAsyncLoad)
    return
  }
  drawCircuitSymbol(ctx, stamp.kind as BuiltinStampKind, stamp.label, strokeColor)
}

/**
 * 统一绘制电路与数学内置矢量图元（原点居中）
 */
export function drawCircuitSymbol(
  ctx: CanvasRenderingContext2D,
  kind: BuiltinStampKind,
  label: string,
  strokeColor: string
): void {
  ctx.save()
  ctx.strokeStyle = strokeColor
  ctx.fillStyle = strokeColor
  ctx.lineWidth = 2
  ctx.lineCap = 'round'
  ctx.lineJoin = 'round'

  const drawArrowHead = (x: number, y: number, angleRad: number, size = 7) => {
    ctx.beginPath()
    ctx.moveTo(x, y)
    ctx.lineTo(x - size * Math.cos(angleRad - 0.42), y - size * Math.sin(angleRad - 0.42))
    ctx.moveTo(x, y)
    ctx.lineTo(x - size * Math.cos(angleRad + 0.42), y - size * Math.sin(angleRad + 0.42))
    ctx.stroke()
  }

  switch (kind) {
    // ==================== 电路预设图元 ====================
    case 'resistor': {
      ctx.beginPath()
      ctx.moveTo(-40, 0)
      ctx.lineTo(-22, 0)
      ctx.moveTo(22, 0)
      ctx.lineTo(40, 0)
      ctx.stroke()
      ctx.strokeRect(-22, -9, 44, 18)
      break
    }
    case 'capacitor': {
      ctx.beginPath()
      ctx.moveTo(-40, 0)
      ctx.lineTo(-6, 0)
      ctx.moveTo(6, 0)
      ctx.lineTo(40, 0)
      ctx.moveTo(-6, -16)
      ctx.lineTo(-6, 16)
      ctx.moveTo(6, -16)
      ctx.lineTo(6, 16)
      ctx.stroke()
      break
    }
    case 'inductor': {
      ctx.beginPath()
      ctx.moveTo(-40, 0)
      ctx.lineTo(-24, 0)
      for (let i = 0; i < 4; i++) {
        ctx.arc(-18 + i * 12, 0, 6, Math.PI, 0, false)
      }
      ctx.lineTo(40, 0)
      ctx.stroke()
      break
    }
    case 'vsource_dc': {
      ctx.beginPath()
      ctx.moveTo(-40, 0)
      ctx.lineTo(-18, 0)
      ctx.moveTo(18, 0)
      ctx.lineTo(40, 0)
      ctx.stroke()
      ctx.beginPath()
      ctx.arc(0, 0, 18, 0, Math.PI * 2)
      ctx.stroke()
      ctx.beginPath()
      ctx.moveTo(-11, 0)
      ctx.lineTo(-3, 0)
      ctx.moveTo(-7, -4)
      ctx.lineTo(-7, 4)
      ctx.moveTo(5, 0)
      ctx.lineTo(11, 0)
      ctx.stroke()
      break
    }
    case 'vsource_ac': {
      ctx.beginPath()
      ctx.moveTo(-40, 0)
      ctx.lineTo(-18, 0)
      ctx.moveTo(18, 0)
      ctx.lineTo(40, 0)
      ctx.stroke()
      ctx.beginPath()
      ctx.arc(0, 0, 18, 0, Math.PI * 2)
      ctx.stroke()
      ctx.beginPath()
      ctx.moveTo(-10, 0)
      ctx.bezierCurveTo(-5, -12, 0, -12, 0, 0)
      ctx.bezierCurveTo(0, 12, 5, 12, 10, 0)
      ctx.stroke()
      break
    }
    case 'isource': {
      ctx.beginPath()
      ctx.moveTo(-40, 0)
      ctx.lineTo(-18, 0)
      ctx.moveTo(18, 0)
      ctx.lineTo(40, 0)
      ctx.stroke()
      ctx.beginPath()
      ctx.arc(0, 0, 18, 0, Math.PI * 2)
      ctx.stroke()
      ctx.beginPath()
      ctx.moveTo(-10, 0)
      ctx.lineTo(10, 0)
      ctx.lineTo(4, -5)
      ctx.moveTo(10, 0)
      ctx.lineTo(4, 5)
      ctx.stroke()
      break
    }
    case 'vcvs': {
      ctx.beginPath()
      ctx.moveTo(-40, 0)
      ctx.lineTo(-20, 0)
      ctx.moveTo(20, 0)
      ctx.lineTo(40, 0)
      ctx.moveTo(0, -20)
      ctx.lineTo(20, 0)
      ctx.lineTo(0, 20)
      ctx.lineTo(-20, 0)
      ctx.closePath()
      ctx.stroke()
      ctx.beginPath()
      ctx.moveTo(-10, 0)
      ctx.lineTo(-4, 0)
      ctx.moveTo(-7, -3)
      ctx.lineTo(-7, 3)
      ctx.moveTo(4, 0)
      ctx.lineTo(10, 0)
      ctx.stroke()
      break
    }
    case 'cccs': {
      ctx.beginPath()
      ctx.moveTo(-40, 0)
      ctx.lineTo(-20, 0)
      ctx.moveTo(20, 0)
      ctx.lineTo(40, 0)
      ctx.moveTo(0, -20)
      ctx.lineTo(20, 0)
      ctx.lineTo(0, 20)
      ctx.lineTo(-20, 0)
      ctx.closePath()
      ctx.stroke()
      ctx.beginPath()
      ctx.moveTo(-9, 0)
      ctx.lineTo(9, 0)
      ctx.lineTo(4, -4)
      ctx.moveTo(9, 0)
      ctx.lineTo(4, 4)
      ctx.stroke()
      break
    }
    case 'opamp': {
      ctx.beginPath()
      ctx.moveTo(-26, -24)
      ctx.lineTo(-26, 24)
      ctx.lineTo(26, 0)
      ctx.closePath()
      ctx.moveTo(-42, -12)
      ctx.lineTo(-26, -12)
      ctx.moveTo(-42, 12)
      ctx.lineTo(-26, 12)
      ctx.moveTo(26, 0)
      ctx.lineTo(42, 0)
      ctx.moveTo(-20, -12)
      ctx.lineTo(-14, -12)
      ctx.moveTo(-20, 12)
      ctx.lineTo(-14, 12)
      ctx.moveTo(-17, 9)
      ctx.lineTo(-17, 15)
      ctx.stroke()
      break
    }
    case 'ground': {
      ctx.beginPath()
      ctx.moveTo(0, -18)
      ctx.lineTo(0, 0)
      ctx.moveTo(-16, 0)
      ctx.lineTo(16, 0)
      ctx.moveTo(-10, 7)
      ctx.lineTo(10, 7)
      ctx.moveTo(-4, 14)
      ctx.lineTo(4, 14)
      ctx.stroke()
      break
    }
    case 'switch': {
      ctx.beginPath()
      ctx.moveTo(-40, 0)
      ctx.lineTo(-14, 0)
      ctx.moveTo(14, 0)
      ctx.lineTo(40, 0)
      ctx.moveTo(-14, 0)
      ctx.lineTo(12, -16)
      ctx.stroke()
      ctx.beginPath()
      ctx.arc(-14, 0, 3, 0, Math.PI * 2)
      ctx.arc(14, 0, 3, 0, Math.PI * 2)
      ctx.fill()
      break
    }
    case 'node': {
      ctx.beginPath()
      ctx.arc(0, 0, 4.5, 0, Math.PI * 2)
      ctx.fill()
      break
    }
    case 'twoport': {
      ctx.strokeRect(-36, -28, 72, 56)
      ctx.beginPath()
      ctx.moveTo(-60, -14)
      ctx.lineTo(-36, -14)
      ctx.moveTo(-60, 14)
      ctx.lineTo(-36, 14)
      ctx.moveTo(36, -14)
      ctx.lineTo(60, -14)
      ctx.moveTo(36, 14)
      ctx.lineTo(60, 14)
      ctx.stroke()
      for (const [px, py] of [
        [-60, -14],
        [-60, 14],
        [60, -14],
        [60, 14]
      ]) {
        ctx.beginPath()
        ctx.arc(px, py, 3, 0, Math.PI * 2)
        ctx.stroke()
      }
      break
    }

    // ==================== 数学预设图元 ====================
    case 'coord_2d': {
      ctx.beginPath()
      ctx.moveTo(-90, 0)
      ctx.lineTo(95, 0)
      ctx.moveTo(0, 90)
      ctx.lineTo(0, -95)
      ctx.stroke()
      drawArrowHead(95, 0, 0, 8)
      drawArrowHead(0, -95, -Math.PI / 2, 8)
      // 刻度
      ctx.lineWidth = 1.3
      ctx.beginPath()
      for (const t of [-60, -30, 30, 60]) {
        ctx.moveTo(t, -3)
        ctx.lineTo(t, 3)
        ctx.moveTo(-3, t)
        ctx.lineTo(3, t)
      }
      ctx.stroke()
      ctx.font = 'italic 14px "Cambria Math", serif'
      ctx.fillText('x', 86, 17)
      ctx.fillText('y', 10, -84)
      ctx.fillText('O', -15, 16)
      break
    }
    case 'coord_3d': {
      // z 轴向上, y 轴向右, x 轴向左下方透视
      ctx.beginPath()
      ctx.moveTo(0, 40)
      ctx.lineTo(0, -88)
      ctx.moveTo(-35, 0)
      ctx.lineTo(92, 0)
      ctx.moveTo(22, -22)
      ctx.lineTo(-68, 68)
      ctx.stroke()
      drawArrowHead(0, -88, -Math.PI / 2, 8)
      drawArrowHead(92, 0, 0, 8)
      drawArrowHead(-68, 68, (3 * Math.PI) / 4, 8)
      ctx.font = 'italic 14px "Cambria Math", serif'
      ctx.fillText('z', 9, -80)
      ctx.fillText('y', 85, 17)
      ctx.fillText('x', -78, 72)
      ctx.fillText('O', 6, 15)
      break
    }
    case 'polar_unit': {
      ctx.beginPath()
      ctx.arc(0, 0, 64, 0, Math.PI * 2)
      ctx.moveTo(-84, 0)
      ctx.lineTo(86, 0)
      ctx.moveTo(0, 84)
      ctx.lineTo(0, -86)
      ctx.stroke()
      drawArrowHead(86, 0, 0, 7)
      drawArrowHead(0, -86, -Math.PI / 2, 7)
      // 45° 辅助虚线
      ctx.save()
      ctx.setLineDash([4, 4])
      ctx.lineWidth = 1.2
      ctx.beginPath()
      ctx.moveTo(0, 0)
      ctx.lineTo(45, -45)
      ctx.stroke()
      ctx.restore()
      ctx.font = 'italic 13px "Cambria Math", serif'
      ctx.fillText('1', 68, 14)
      ctx.fillText('θ', 24, -8)
      break
    }
    case 'number_line': {
      ctx.beginPath()
      ctx.moveTo(-105, 0)
      ctx.lineTo(108, 0)
      ctx.stroke()
      drawArrowHead(108, 0, 0, 8)
      ctx.beginPath()
      for (const t of [-75, -50, -25, 0, 25, 50, 75]) {
        ctx.moveTo(t, t === 0 ? -6 : -4)
        ctx.lineTo(t, t === 0 ? 6 : 4)
      }
      ctx.stroke()
      ctx.font = '12px "Segoe UI", sans-serif'
      ctx.textAlign = 'center'
      ctx.fillText('0', 0, 19)
      ctx.fillText('x', 102, -9)
      break
    }
    case 'matrix_bracket': {
      ctx.lineWidth = 2.4
      ctx.beginPath()
      // 左方括号
      ctx.moveTo(-48, -48)
      ctx.lineTo(-60, -48)
      ctx.lineTo(-60, 48)
      ctx.lineTo(-48, 48)
      // 右方括号
      ctx.moveTo(48, -48)
      ctx.lineTo(60, -48)
      ctx.lineTo(60, 48)
      ctx.lineTo(48, 48)
      ctx.stroke()
      break
    }
    case 'det_bars': {
      ctx.lineWidth = 2.4
      ctx.beginPath()
      ctx.moveTo(-56, -48)
      ctx.lineTo(-56, 48)
      ctx.moveTo(56, -48)
      ctx.lineTo(56, 48)
      ctx.stroke()
      break
    }
    case 'circle_std': {
      ctx.beginPath()
      ctx.arc(0, 0, 52, 0, Math.PI * 2)
      ctx.stroke()
      ctx.beginPath()
      ctx.moveTo(-4, 0)
      ctx.lineTo(4, 0)
      ctx.moveTo(0, -4)
      ctx.lineTo(0, 4)
      ctx.stroke()
      break
    }
    case 'right_triangle': {
      ctx.beginPath()
      ctx.moveTo(-54, 40)
      ctx.lineTo(56, 40)
      ctx.lineTo(-54, -44)
      ctx.closePath()
      // 直角小方块
      ctx.moveTo(-42, 40)
      ctx.lineTo(-42, 28)
      ctx.lineTo(-54, 28)
      ctx.stroke()
      break
    }
    case 'vector_arrow': {
      ctx.lineWidth = 2.4
      ctx.beginPath()
      ctx.moveTo(-58, 0)
      ctx.lineTo(58, 0)
      ctx.stroke()
      drawArrowHead(58, 0, 0, 10)
      break
    }
  }

  if (label) {
    ctx.font = '600 13px "Segoe UI", sans-serif'
    ctx.textAlign = 'center'
    ctx.textBaseline = 'bottom'
    const yOff =
      kind === 'opamp'
        ? -28
        : kind === 'twoport'
          ? 6
          : kind === 'coord_2d' || kind === 'coord_3d' || kind === 'polar_unit'
            ? -98
            : -20
    ctx.fillText(label, 0, yOff)
  }

  ctx.restore()
}
