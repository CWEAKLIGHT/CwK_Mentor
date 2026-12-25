import { describe, expect, it } from 'vitest'
import {
  extractMarkdownHeadings,
  makeHeadingId,
  normalizeCjkBold,
  normalizeMathDelimiters,
  resolveCalloutMeta,
  stripInlineMarkdown
} from '../src/shared/markdownUtils'

describe('markdownUtils', () => {
  it('提取 H1~H4 目录大纲并忽略代码块内部的 #include 注释', () => {
    const md = [
      '# C语言程序设计 · 期末复习提纲',
      '## 一、基础与运算',
      '### 1. **标识符**与`关键字`',
      '```c',
      '#include <stdio.h>',
      '#define N 10',
      '```',
      '#### 细节补充 [链接](https://example.com)',
      '##### H5 不纳入主大纲'
    ].join('\n')

    const headings = extractMarkdownHeadings(md)
    expect(headings).toEqual([
      { id: makeHeadingId(0), level: 1, text: 'C语言程序设计 · 期末复习提纲' },
      { id: makeHeadingId(1), level: 2, text: '一、基础与运算' },
      { id: makeHeadingId(2), level: 3, text: '1. 标识符与关键字' },
      { id: makeHeadingId(3), level: 4, text: '细节补充 链接' }
    ])
  })

  it('正确识别 Obsidian / GitHub Callout 类型并映射色调', () => {
    expect(resolveCalloutMeta('WARNING')?.tone).toBe('warning')
    expect(resolveCalloutMeta('tip')?.tone).toBe('tip')
    expect(resolveCalloutMeta('CAUTION')?.tone).toBe('danger')
    expect(resolveCalloutMeta('NOTE')?.tone).toBe('info')
    expect(resolveCalloutMeta('unknown_type')).toBeNull()
  })

  it('stripInlineMarkdown 清理常见行内修饰语法', () => {
    expect(stripInlineMarkdown('**加粗** `code` ~~删除~~ [官网](https://a.b)')).toBe(
      '加粗 code 删除 官网'
    )
  })

  it('normalizeCjkBold 修复中文引号紧贴加粗但保护行内代码与代码块', () => {
    const input = '按**「核心概念」**整理，保持 `**「代码不改」**` 原样'
    const output = normalizeCjkBold(input)
    expect(output).toBe('按**\u200B「核心概念」\u200B**整理，保持 `**「代码不改」**` 原样')
  })

  it('normalizeMathDelimiters 绝不跨行吞掉列表符或把相邻 $$ 粘成 $$$$，且保留相邻公式间正文空格', () => {
    const input = [
      '  * **吸收律**：',
      '    * $A + AB = A$，$A(A+B) = A$',
      '    * $A + \\overline{A}B = A + B$，$A(\\overline{A}+B) = AB$',
      '  * **多余项定律**：',
      '    $$AB + \\overline{A}C + BC = AB + \\overline{A}C$$',
      '    $$(A+B)(\\overline{A}+C)(B+C) = (A+B)(\\overline{A}+C)$$',
      '共有 $2^n$ 个最小项，每个最小项包含全部 $n$ 个变量；以及 $ x + y $ 与 \\(a+b\\)。'
    ].join('\n')

    const out = normalizeMathDelimiters(input)
    expect(out).not.toContain('$$$$')
    expect(out).toContain('    * $A + AB = A$，$A(A+B) = A$\n    * $A + \\overline{A}B = A + B$')
    expect(out).toContain('共有 $2^n$ 个最小项，每个最小项包含全部 $n$ 个变量')
    expect(out).toContain('以及 $x + y$ 与 $a+b$。')
  })
})
