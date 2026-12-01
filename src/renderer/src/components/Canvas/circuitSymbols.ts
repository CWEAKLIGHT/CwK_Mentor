import type { CircuitSymbolKind } from '../../../../shared/types'

export interface CircuitSymbolMeta {
  kind: CircuitSymbolKind
  name: string
  defaultLabel: string
  category: 'passive' | 'source' | 'active'
}

export const CIRCUIT_SYMBOLS: CircuitSymbolMeta[] = [
  { kind: 'resistor', name: '电阻 R', defaultLabel: 'R', category: 'passive' },
  { kind: 'capacitor', name: '电容 C', defaultLabel: 'C', category: 'passive' },
  { kind: 'inductor', name: '电感 L', defaultLabel: 'L', category: 'passive' },
  { kind: 'vsource_dc', name: '直流电压源', defaultLabel: 'Us', category: 'source' },
  { kind: 'vsource_ac', name: '交流相量源', defaultLabel: 'U̇s', category: 'source' },
  { kind: 'isource', name: '电流源', defaultLabel: 'Is', category: 'source' },
  { kind: 'vcvs', name: '受控电压源', defaultLabel: 'μU', category: 'source' },
  { kind: 'cccs', name: '受控电流源', defaultLabel: 'βI', category: 'source' },
  { kind: 'opamp', name: '理想运放', defaultLabel: '∞', category: 'active' },
  { kind: 'ground', name: '参考接地', defaultLabel: '', category: 'passive' },
  { kind: 'switch', name: '开关 S', defaultLabel: 'S', category: 'passive' },
  { kind: 'node', name: '电路节点', defaultLabel: 'a', category: 'passive' }
]

/**
 * 在 Canvas 2D 上绘制清晰标准的矢量电路元件（原点居中，标准长度 ~80px）
 */
export function drawCircuitSymbol(
  ctx: CanvasRenderingContext2D,
  kind: CircuitSymbolKind,
  label: string,
  strokeColor: string
): void {
  ctx.save()
  ctx.strokeStyle = strokeColor
  ctx.fillStyle = strokeColor
  ctx.lineWidth = 2
  ctx.lineCap = 'round'
  ctx.lineJoin = 'round'

  switch (kind) {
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
      // + / -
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
      // - / + 输入标记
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
  }

  if (label) {
    ctx.font = '600 13px "Segoe UI", sans-serif'
    ctx.textAlign = 'center'
    ctx.textBaseline = 'bottom'
    ctx.fillText(label, 0, kind === 'opamp' ? -28 : -20)
  }

  ctx.restore()
}
