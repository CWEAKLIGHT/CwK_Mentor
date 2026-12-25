import { describe, expect, it } from 'vitest'
import {
  locateHighlightRange,
  normalizeMathTextForFallback,
  type HighlightDocumentIndex,
  type KatexHighlightUnit,
  type TextHighlightUnit
} from '../src/renderer/src/utils/readerHighlight'

function buildMockIndex(items: Array<{ kind: 'text'; text: string } | { kind: 'katex'; tex: string; htmlText?: string }>): HighlightDocumentIndex {
  const units: Array<TextHighlightUnit | KatexHighlightUnit> = []
  let fullText = ''
  for (const item of items) {
    if (item.kind === 'text') {
      const start = fullText.length
      fullText += item.text
      units.push({
        kind: 'text',
        node: {} as Text,
        text: item.text,
        start,
        end: fullText.length
      })
    } else {
      const canonical = `$${item.tex}$`
      const start = fullText.length
      fullText += canonical
      units.push({
        kind: 'katex',
        el: {} as HTMLElement,
        text: canonical,
        tex: item.tex,
        htmlText: item.htmlText || item.tex,
        start,
        end: fullText.length
      })
    }
  }
  return { units, fullText }
}

describe('阅读器 KaTeX 公式高亮定位与旧格式兼容', () => {
  it('规范化格式可精确匹配纯公式与「公式 + 中文」混合划选', () => {
    const index = buildMockIndex([
      { kind: 'text', text: '分配律：' },
      { kind: 'katex', tex: 'A(B+C) = AB + AC' },
      { kind: 'text', text: '；' },
      { kind: 'katex', tex: 'A + BC = (A+B)(A+C)' },
      { kind: 'text', text: '（重点！）' }
    ])

    const pureFormula = locateHighlightRange(index, {
      quote: '$A + BC = (A+B)(A+C)$',
      prefix: '；',
      suffix: '（重点！）'
    })
    expect(pureFormula).not.toBeNull()
    expect(index.fullText.slice(pureFormula!.start, pureFormula!.end)).toBe('$A + BC = (A+B)(A+C)$')

    const mixed = locateHighlightRange(index, {
      quote: '$A + BC = (A+B)(A+C)$（重点！）',
      prefix: '；',
      suffix: ''
    })
    expect(mixed).not.toBeNull()
    expect(index.fullText.slice(mixed!.start, mixed!.end)).toBe('$A + BC = (A+B)(A+C)$（重点！）')
  })

  it('向后兼容旧版保存的 MathML + HTML 双份拼接公式高亮（如 A+BC 和触发器特征方程）', () => {
    const index = buildMockIndex([
      { kind: 'text', text: '分配律：' },
      { kind: 'katex', tex: 'A(B+C) = AB + AC' },
      { kind: 'text', text: '；' },
      { kind: 'katex', tex: 'A + BC = (A+B)(A+C)' },
      { kind: 'text', text: '（重点！）\n特征方程：' },
      { kind: 'katex', tex: 'Q_{n+1} = S + \\overline{R} Q_n' },
      { kind: 'text', text: ' 与 ' },
      { kind: 'katex', tex: 'Q_{n+1} = J \\overline{Q_n} + \\overline{K} Q_n' }
    ])

    // 1. 旧版带重复 MathML 的分配律 + 中文后缀
    const hit1 = locateHighlightRange(index, {
      quote: '𝐴\n+\n𝐵\n𝐶\n=\n(\n𝐴\n+\n𝐵\n)\n(\n𝐴\n+\n𝐶\n)\nA+BC=(A+B)(A+C)（重点！）',
      prefix: '',
      suffix: ''
    })
    expect(hit1).not.toBeNull()
    expect(index.fullText.slice(hit1!.start, hit1!.end)).toBe('$A + BC = (A+B)(A+C)$（重点！）')

    // 2. 旧版带 MathML 上划线符号 ‾ 的触发器方程
    const hit2 = locateHighlightRange(index, {
      quote: '𝑄\n𝑛\n+\n1\n=\n𝑆\n+\n𝑅\n‾\n𝑄\n𝑛\nQ \nn+1\n =S+ \nR\n Q \nn',
      prefix: '',
      suffix: ''
    })
    expect(hit2).not.toBeNull()
    expect(index.fullText.slice(hit2!.start, hit2!.end)).toBe('$Q_{n+1} = S + \\overline{R} Q_n$')

    // 3. 旧版带零宽字符的 JK 触发器方程
    const hit3 = locateHighlightRange(index, {
      quote: 'Q \nn+1\n =J \nQ \nn\n \n\u200b\n + \nK\n Q \nn',
      prefix: '',
      suffix: ''
    })
    expect(hit3).not.toBeNull()
    expect(index.fullText.slice(hit3!.start, hit3!.end)).toBe('$Q_{n+1} = J \\overline{Q_n} + \\overline{K} Q_n$')
  })

  it('normalizeMathTextForFallback 统一折叠 Unicode 数学斜体与 LaTeX 修饰命令', () => {
    expect(normalizeMathTextForFallback('𝑄𝑛+1 = 𝑆 + 𝑅‾𝑄𝑛')).toBe('Qn+1=S+RQn')
    expect(normalizeMathTextForFallback('$Q_{n+1} = S + \\overline{R} Q_n$')).toBe('Qn+1=S+RQn')
  })
})
