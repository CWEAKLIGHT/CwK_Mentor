import { evaluate, derivative as mathDerivative } from 'mathjs'

// nerdamer 按需安全引入（兼容 Vite ESM 与 Node CJS）
let nerdamerMod: any = null
async function getNerdamer(): Promise<any> {
  if (nerdamerMod) return nerdamerMod
  const base: any = await import('nerdamer')
  await import('nerdamer/Calculus')
  await import('nerdamer/Algebra')
  await import('nerdamer/Solve')
  nerdamerMod = base.default || base
  return nerdamerMod
}

export interface CalculusResult {
  operation: 'diff' | 'integrate' | 'definite' | 'solve' | 'simplify'
  expression: string
  resultText: string
  resultLatex: string
  numericValue?: number
}

export async function runCalculusOperation(
  operation: CalculusResult['operation'],
  expression: string,
  variable = 'x',
  lower?: string,
  upper?: string
): Promise<CalculusResult> {
  const expr = expression.trim()
  if (!expr) throw new Error('请输入数学表达式')
  const v = variable.trim() || 'x'

  try {
    const nerdamer = await getNerdamer()
    if (operation === 'diff') {
      const r = nerdamer(`diff(${expr}, ${v})`)
      return {
        operation,
        expression: expr,
        resultText: r.text(),
        resultLatex: r.toTeX()
      }
    }
    if (operation === 'integrate') {
      const r = nerdamer(`integrate(${expr}, ${v})`)
      return {
        operation,
        expression: expr,
        resultText: `${r.text()} + C`,
        resultLatex: `${r.toTeX()} + C`
      }
    }
    if (operation === 'definite') {
      if (lower === undefined || upper === undefined || lower.trim() === '' || upper.trim() === '') {
        throw new Error('请填写定积分的上下限')
      }
      const r = nerdamer(`defint(${expr}, ${lower}, ${upper}, ${v})`)
      const text = r.text()
      let numericValue: number | undefined
      try {
        const val = Number(r.evaluate().text('decimals'))
        if (Number.isFinite(val)) numericValue = Number(val.toFixed(6))
      } catch {
        // 忽略符号上下限的数值求值
      }
      return {
        operation,
        expression: expr,
        resultText: text,
        resultLatex: r.toTeX(),
        numericValue
      }
    }
    if (operation === 'solve') {
      const target = expr.includes('=') ? expr : `${expr}=0`
      const r = nerdamer.solve(target, v)
      return {
        operation,
        expression: expr,
        resultText: r.text(),
        resultLatex: r.toTeX()
      }
    }
    const r = nerdamer(`simplify(${expr})`)
    return {
      operation: 'simplify',
      expression: expr,
      resultText: r.text(),
      resultLatex: r.toTeX()
    }
  } catch (err) {
    // 若求导在 nerdamer 失败，降级使用 mathjs
    if (operation === 'diff') {
      const d = mathDerivative(expr, v)
      return {
        operation,
        expression: expr,
        resultText: d.toString(),
        resultLatex: d.toTex()
      }
    }
    throw new Error(err instanceof Error ? err.message : '表达式计算失败')
  }
}

export function sampleFunction2D(
  expression: string,
  xMin: number,
  xMax: number,
  samples = 360
): Array<{ x: number; y: number | null }> {
  const pts: Array<{ x: number; y: number | null }> = []
  const cleaned = expression
    .trim()
    .replace(/^y\s*=\s*/i, '')
    .replace(/^f\s*\(\s*x\s*\)\s*=\s*/i, '')
    .replace(/\bln\b/g, 'log')

  if (!cleaned) return pts
  const step = (xMax - xMin) / Math.max(20, samples)
  for (let i = 0; i <= samples; i++) {
    const x = xMin + i * step
    try {
      const val = evaluate(cleaned, { x, e: Math.E, pi: Math.PI })
      if (typeof val === 'number' && Number.isFinite(val) && Math.abs(val) < 1e5) {
        pts.push({ x, y: val })
      } else {
        pts.push({ x, y: null })
      }
    } catch {
      pts.push({ x, y: null })
    }
  }
  return pts
}
