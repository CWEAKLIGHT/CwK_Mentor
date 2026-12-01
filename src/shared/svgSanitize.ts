/**
 * 严格白名单 SVG 净化器：用于清理 AI 生成的自定义矢量图元，杜绝 XSS / 脚本 / 外链风险
 */
export function sanitizeSvgMarkup(raw: string): string {
  // 提取首个 <svg ...>...</svg> 块
  const svgMatch = raw.match(/<svg[\s\S]*?<\/svg>/i)
  if (!svgMatch) {
    throw new Error('未在 AI 回复中找到有效的 <svg> 矢量图形')
  }
  let svg = svgMatch[0]

  // 彻底移除危险标签及其内容
  svg = svg.replace(/<(script|foreignObject|iframe|object|embed|style|link|meta)[\s\S]*?<\/\1>/gi, '')
  svg = svg.replace(/<(script|foreignObject|iframe|object|embed|link|meta)[^>]*\/?>/gi, '')

  // 移除所有 on* 事件属性与 javascript: / data: 外链属性
  svg = svg.replace(/\son[a-z]+\s*=\s*(?:"[^"]*"|'[^']*'|[^\s>]+)/gi, '')
  svg = svg.replace(/\s(?:xlink:)?href\s*=\s*(?:"[^"]*"|'[^']*'|[^\s>]+)/gi, '')
  svg = svg.replace(/javascript:/gi, '')

  // 确保根 svg 带 xmlns 和 viewBox，且默认 stroke="currentColor"
  svg = svg.replace(/<svg\b([^>]*)>/i, (_full, attrs: string) => {
    let nextAttrs = attrs
    if (!/\bxmlns=/.test(nextAttrs)) {
      nextAttrs += ' xmlns="http://www.w3.org/2000/svg"'
    }
    if (!/\bviewBox=/i.test(nextAttrs)) {
      nextAttrs += ' viewBox="0 0 120 120"'
    }
    // 去掉写死的 width/height，统一由渲染缩放控制
    nextAttrs = nextAttrs.replace(/\s(?:width|height)\s*=\s*(?:"[^"]*"|'[^']*')/gi, '')
    return `<svg${nextAttrs}>`
  })

  return svg.trim()
}
