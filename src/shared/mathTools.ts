import { complex, det, eigs, inv, multiply, add, divide, subtract, type Complex } from 'mathjs'

// ==================== 1. 电路复数 & 相量计算引擎 ====================

export interface PhasorResult {
  real: number
  imag: number
  magnitude: number
  angleDeg: number
  angleRad: number
  rectangular: string
  polar: string
}

function fmtNum(n: number, digits = 4): string {
  if (Math.abs(n) < 1e-10) return '0'
  return Number(n.toFixed(digits)).toString()
}

type Token =
  | { type: 'complex'; value: Complex }
  | { type: 'op'; value: '+' | '-' | '*' | '/' | '//' }
  | { type: 'lparen' }
  | { type: 'rparen' }

/**
 * 解析电路相量表达式：
 * 支持直角坐标 (5+j10, 5-10j, 3+4i)、极坐标 (10∠30°, 10<30, 10@-45)、并联运算 // 与括号。
 */
export function evaluatePhasorExpression(input: string): PhasorResult {
  const cleaned = input
    .replace(/\s+/g, '')
    .replace(/（/g, '(')
    .replace(/）/g, ')')
    .replace(/°/g, '')
    .replace(/−/g, '-')

  if (!cleaned) {
    throw new Error('请输入复数或相量表达式')
  }

  const tokens: Token[] = []
  let i = 0

  const isUnaryContext = (): boolean => {
    if (tokens.length === 0) return true
    const last = tokens[tokens.length - 1]
    return last.type === 'op' || last.type === 'lparen'
  }

  while (i < cleaned.length) {
    const ch = cleaned[i]
    if (ch === '(') {
      tokens.push({ type: 'lparen' })
      i++
      continue
    }
    if (ch === ')') {
      tokens.push({ type: 'rparen' })
      i++
      continue
    }
    if (cleaned.slice(i, i + 2) === '//') {
      tokens.push({ type: 'op', value: '//' })
      i += 2
      continue
    }
    if ((ch === '+' || ch === '-') && !isUnaryContext()) {
      tokens.push({ type: 'op', value: ch })
      i++
      continue
    }
    if (ch === '*' || ch === '/') {
      tokens.push({ type: 'op', value: ch })
      i++
      continue
    }

    // 处理一元负号/正号或纯虚数/实数/极坐标
    let sign = 1
    if ((ch === '+' || ch === '-') && isUnaryContext()) {
      sign = ch === '-' ? -1 : 1
      i++
      // 处理 -(...) 形式
      if (cleaned[i] === '(') {
        tokens.push({ type: 'complex', value: complex(sign, 0) })
        tokens.push({ type: 'op', value: '*' })
        continue
      }
    }

    // 处理 j10 或 i10
    if (cleaned[i] === 'j' || cleaned[i] === 'i') {
      i++
      const numMatch = cleaned.slice(i).match(/^(\d+(?:\.\d+)?(?:[eE][+-]?\d+)?)/)
      const imagVal = numMatch ? parseFloat(numMatch[1]) : 1
      if (numMatch) i += numMatch[1].length
      tokens.push({ type: 'complex', value: complex(0, sign * imagVal) })
      continue
    }

    // 处理数字开头：可能是实数、虚数(10j)、或极坐标(10∠30 / 10<30 / 10@30)
    const numMatch = cleaned.slice(i).match(/^(\d+(?:\.\d+)?(?:[eE][+-]?\d+)?)/)
    if (!numMatch) {
      throw new Error(`无法解析符号 "${cleaned[i]}"（位置 ${i + 1}）`)
    }
    const val = parseFloat(numMatch[1]) * sign
    i += numMatch[1].length

    // 紧跟 j 或 i -> 虚数
    if (cleaned[i] === 'j' || cleaned[i] === 'i') {
      i++
      tokens.push({ type: 'complex', value: complex(0, val) })
      continue
    }

    // 紧跟 ∠ / < / @ -> 极坐标（角度制）
    if (cleaned[i] === '∠' || cleaned[i] === '<' || cleaned[i] === '@') {
      i++
      const angMatch = cleaned.slice(i).match(/^([+-]?\d+(?:\.\d+)?(?:[eE][+-]?\d+)?)/)
      if (!angMatch) {
        throw new Error('极坐标角度缺失，例如 10∠30°')
      }
      const deg = parseFloat(angMatch[1])
      i += angMatch[1].length
      const rad = (deg * Math.PI) / 180
      tokens.push({
        type: 'complex',
        value: complex(val * Math.cos(rad), val * Math.sin(rad))
      })
      continue
    }

    tokens.push({ type: 'complex', value: complex(val, 0) })
  }

  // 调度场算法转逆波兰
  const precedence: Record<string, number> = {
    '+': 1,
    '-': 1,
    '*': 2,
    '/': 2,
    '//': 3
  }
  const output: Token[] = []
  const ops: Token[] = []

  for (const tok of tokens) {
    if (tok.type === 'complex') {
      output.push(tok)
    } else if (tok.type === 'op') {
      while (ops.length > 0) {
        const top = ops[ops.length - 1]
        if (top.type === 'op' && precedence[top.value] >= precedence[tok.value]) {
          output.push(ops.pop()!)
        } else {
          break
        }
      }
      ops.push(tok)
    } else if (tok.type === 'lparen') {
      ops.push(tok)
    } else if (tok.type === 'rparen') {
      let found = false
      while (ops.length > 0) {
        const top = ops.pop()!
        if (top.type === 'lparen') {
          found = true
          break
        }
        output.push(top)
      }
      if (!found) throw new Error('括号不匹配')
    }
  }
  while (ops.length > 0) {
    const top = ops.pop()!
    if (top.type === 'lparen') throw new Error('括号不匹配')
    output.push(top)
  }

  // 计算逆波兰表达式
  const stack: Complex[] = []
  for (const tok of output) {
    if (tok.type === 'complex') {
      stack.push(tok.value)
    } else if (tok.type === 'op') {
      const b = stack.pop()
      const a = stack.pop()
      if (!a || !b) throw new Error('表达式格式不完整')
      if (tok.value === '+') stack.push(add(a, b) as Complex)
      else if (tok.value === '-') stack.push(subtract(a, b) as Complex)
      else if (tok.value === '*') stack.push(multiply(a, b) as Complex)
      else if (tok.value === '/') {
        if (Math.hypot(b.re, b.im) < 1e-12) throw new Error('除以零')
        stack.push(divide(a, b) as Complex)
      } else if (tok.value === '//') {
        const sum = add(a, b) as Complex
        if (Math.hypot(sum.re, sum.im) < 1e-12) throw new Error('并联分母和为零（谐振开路）')
        stack.push(divide(multiply(a, b) as Complex, sum) as Complex)
      }
    }
  }

  if (stack.length !== 1) throw new Error('无法求值，请检查运算符')
  const res = stack[0]
  const real = Math.abs(res.re) < 1e-10 ? 0 : res.re
  const imag = Math.abs(res.im) < 1e-10 ? 0 : res.im
  const magnitude = Math.hypot(real, imag)
  const angleRad = Math.atan2(imag, real)
  const angleDeg = (angleRad * 180) / Math.PI

  const imagSign = imag >= 0 ? '+' : '-'
  const rectangular =
    imag === 0
      ? fmtNum(real)
      : real === 0
        ? `${imag < 0 ? '-' : ''}j${fmtNum(Math.abs(imag))}`
        : `${fmtNum(real)} ${imagSign} j${fmtNum(Math.abs(imag))}`
  const polar = `${fmtNum(magnitude)} ∠ ${fmtNum(angleDeg)}°`

  return { real, imag, magnitude, angleDeg, angleRad, rectangular, polar }
}

// ==================== 2. 线性代数矩阵与 RREF 分步引擎 ====================

export interface RrefStep {
  description: string
  matrix: number[][]
}

export interface MatrixAnalysisResult {
  rows: number
  cols: number
  rank: number
  rref: number[][]
  steps: RrefStep[]
  transpose: number[][]
  determinant?: number
  inverse?: number[][]
  eigenvalues?: string[]
}

function cloneMatrix(m: number[][]): number[][] {
  return m.map((row) => row.map((v) => (Math.abs(v) < 1e-10 ? 0 : Number(v.toFixed(6)))))
}

export function computeRrefWithSteps(input: number[][]): {
  rref: number[][]
  rank: number
  steps: RrefStep[]
} {
  const rows = input.length
  const cols = input[0]?.length || 0
  const m = input.map((r) => [...r])
  const steps: RrefStep[] = [{ description: '初始矩阵', matrix: cloneMatrix(m) }]

  let lead = 0
  let rank = 0

  for (let r = 0; r < rows && lead < cols; r++) {
    let i = r
    // 选主元提高数值稳定性
    let maxRow = r
    let maxVal = Math.abs(m[r][lead])
    for (let k = r + 1; k < rows; k++) {
      if (Math.abs(m[k][lead]) > maxVal) {
        maxVal = Math.abs(m[k][lead])
        maxRow = k
      }
    }

    while (maxVal < 1e-10) {
      lead++
      if (lead >= cols) break
      maxRow = r
      maxVal = Math.abs(m[r][lead])
      for (let k = r + 1; k < rows; k++) {
        if (Math.abs(m[k][lead]) > maxVal) {
          maxVal = Math.abs(m[k][lead])
          maxRow = k
        }
      }
    }
    if (lead >= cols) break

    i = maxRow
    if (i !== r) {
      const tmp = m[i]
      m[i] = m[r]
      m[r] = tmp
      steps.push({
        description: `交换第 ${r + 1} 行与第 ${i + 1} 行 (R${r + 1} ↔ R${i + 1})`,
        matrix: cloneMatrix(m)
      })
    }

    const pivot = m[r][lead]
    if (Math.abs(pivot - 1) > 1e-10) {
      for (let c = 0; c < cols; c++) {
        m[r][c] /= pivot
      }
      steps.push({
        description: `R${r + 1} ← R${r + 1} / ${fmtNum(pivot, 3)}（主元归一）`,
        matrix: cloneMatrix(m)
      })
    }

    for (let k = 0; k < rows; k++) {
      if (k === r) continue
      const factor = m[k][lead]
      if (Math.abs(factor) > 1e-10) {
        for (let c = 0; c < cols; c++) {
          m[k][c] -= factor * m[r][c]
        }
        const sign = factor > 0 ? '-' : '+'
        steps.push({
          description: `R${k + 1} ← R${k + 1} ${sign} ${fmtNum(Math.abs(factor), 3)}·R${r + 1}`,
          matrix: cloneMatrix(m)
        })
      }
    }

    rank++
    lead++
  }

  return { rref: cloneMatrix(m), rank, steps }
}

export function analyzeMatrix(matrix: number[][]): MatrixAnalysisResult {
  const rows = matrix.length
  const cols = matrix[0]?.length || 0
  if (rows === 0 || cols === 0) throw new Error('矩阵不能为空')

  const { rref, rank, steps } = computeRrefWithSteps(matrix)
  const transpose = Array.from({ length: cols }, (_, c) =>
    Array.from({ length: rows }, (_, r) => matrix[r][c])
  )

  const result: MatrixAnalysisResult = {
    rows,
    cols,
    rank,
    rref,
    steps,
    transpose
  }

  if (rows === cols) {
    const d = Number(det(matrix))
    result.determinant = Math.abs(d) < 1e-10 ? 0 : Number(d.toFixed(6))
    if (Math.abs(d) > 1e-10) {
      const inverted = inv(matrix) as number[][]
      result.inverse = cloneMatrix(inverted)
    }
    try {
      const eigRes = eigs(matrix) as { values: unknown }
      const vals = Array.isArray(eigRes.values)
        ? eigRes.values
        : (eigRes.values as { toArray?: () => unknown[] })?.toArray?.() || []
      result.eigenvalues = vals.map((v: unknown) => {
        if (typeof v === 'number') return fmtNum(v, 4)
        if (v && typeof v === 'object' && 're' in v && 'im' in v) {
          const c = v as { re: number; im: number }
          if (Math.abs(c.im) < 1e-6) return fmtNum(c.re, 4)
          return `${fmtNum(c.re, 4)} ${c.im >= 0 ? '+' : '-'} ${fmtNum(Math.abs(c.im), 4)}i`
        }
        return String(v)
      })
    } catch {
      // 某些退化矩阵数值特征值可能不收敛，忽略即可
    }
  }

  return result
}

// ==================== 3. 轻量文本相似度（Embedding 降级兜底） ====================

export function cosineSimilarity(a: number[], b: number[]): number {
  if (a.length === 0 || a.length !== b.length) return 0
  let dot = 0
  let na = 0
  let nb = 0
  for (let i = 0; i < a.length; i++) {
    dot += a[i] * b[i]
    na += a[i] * a[i]
    nb += b[i] * b[i]
  }
  const denom = Math.sqrt(na) * Math.sqrt(nb)
  return denom < 1e-12 ? 0 : dot / denom
}

/**
 * 字符 2-gram + 词元混合词法相似度，支持中文与公式关键词，作为未启用 Embedding API 时的无痛降级
 */
export function lexicalSimilarity(query: string, doc: string): number {
  const norm = (s: string) =>
    s
      .toLowerCase()
      .replace(/[\s\p{P}]+/gu, ' ')
      .trim()
  const q = norm(query)
  const d = norm(doc)
  if (!q || !d) return 0

  const makeShingles = (s: string): Set<string> => {
    const out = new Set<string>()
    for (const word of s.split(' ')) {
      if (!word) continue
      if (word.length >= 2) out.add(word)
      for (let i = 0; i < word.length - 1; i++) {
        out.add(word.slice(i, i + 2))
      }
      if (word.length === 1) out.add(word)
    }
    return out
  }

  const sq = makeShingles(q)
  const sd = makeShingles(d)
  if (sq.size === 0 || sd.size === 0) return 0

  let hits = 0
  for (const g of sq) {
    if (sd.has(g)) hits++
  }
  const recall = hits / sq.size
  const jaccard = hits / (sq.size + sd.size - hits)
  return Number((0.7 * recall + 0.3 * jaccard).toFixed(4))
}
