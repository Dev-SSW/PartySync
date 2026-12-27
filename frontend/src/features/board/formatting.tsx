import { Fragment, type ReactNode } from 'react'
import type { ContentFormat } from './types'
import { TextWithLinks } from './TextWithLinks'

export function safeBoardUrl(value: string) {
  try {
    if (!/^https?:\/\//i.test(value) || /[\s\\<>"'`]/.test(value)) return false
    const url = new URL(value)
    return /^https?:$/.test(url.protocol) && !!url.hostname && !url.username && !url.password
  } catch { return false }
}
export function validateFormatting(content: string, format: ContentFormat) {
  if (format === 'PLAIN') return true
  const lines = content.split('\n')
  for (let i = 0; i < lines.length; i++) {
    const closing = fenceEnd(lines, i)
    if (closing >= 0) { i = closing; continue }
    const line = lines[i]
    for (let offset = 0; offset < line.length;) {
      const tail = line.slice(offset)
      if (tail[0] === '\\' && tail.length > 1) { offset += 2; continue }
      const code = inlineCode.exec(tail)
      if (code) { offset += code[0].length; continue }
      const link = linkToken.exec(tail)
      if (link && line[offset - 1] !== '!' && !safeBoardUrl(link[2])) return false
      offset++
    }
  }
  return true
}
const inlineCode = /^`([^`\n]+)`/
const linkToken = /^\[([^\]\n]*)\]\(([^)\n]*)\)/
function fenceEnd(lines: string[], start: number) {
  if (!/^```[\w-]*[ \t\r]*$/.test(lines[start])) return -1
  return lines.findIndex((line, index) => index > start && /^```[ \t\r]*$/.test(line))
}
/** Escape all Markdown punctuation when an existing plain post first uses a tool. */
export const escapePlain = (text: string) => text.replace(/[\\`*_{}[\]()#+\-.!>~]/g, '\\$&')

function inline(text: string, depth = 0): ReactNode {
  if (depth > 8) return text
  const nodes: ReactNode[] = []; let buffer = '', offset = 0
  const flush = () => { if (buffer) { nodes.push(buffer); buffer = '' } }
  while (offset < text.length) {
    const tail = text.slice(offset)
    if (tail[0] === '\\' && tail.length > 1) { buffer += tail[1]; offset += 2; continue }
    const code = inlineCode.exec(tail)
    const link = /^\[([^\]\n]+)\]\(([^)\n]+)\)/.exec(tail)
    const mark = /^(\*\*|__|~~|\*)([^\n]+?)\1/.exec(tail)
    let node: ReactNode, length = 0
    if (code) { node = <code>{code[1]}</code>; length = code[0].length }
    else if (link && safeBoardUrl(link[2])) { node = <a href={link[2]} target="_blank" rel="noopener noreferrer" referrerPolicy="no-referrer">{inline(link[1], depth + 1)}</a>; length = link[0].length }
    else if (mark) {
      const value = inline(mark[2], depth + 1)
      node = mark[1] === '**' ? <strong>{value}</strong> : mark[1] === '__' ? <u>{value}</u> : mark[1] === '~~' ? <s>{value}</s> : <em>{value}</em>
      length = mark[0].length
    }
    if (length) { flush(); nodes.push(node); offset += length } else { buffer += text[offset++]; }
  }
  flush(); return nodes.map((node, index) => <Fragment key={index}>{node}</Fragment>)
}
/** Intentionally small grammar; raw HTML, images, embeds and arbitrary attributes are never interpreted. */
export function FormattedContent({ content, format }: { content: string; format?: ContentFormat }) {
  if (format !== 'MARKDOWN_V1') return <TextWithLinks content={content} />
  const lines = content.split('\n'), blocks: ReactNode[] = []
  for (let i = 0; i < lines.length; i++) {
    const closing = fenceEnd(lines, i)
    if (closing >= 0) {
      blocks.push(<pre key={i}><code>{lines.slice(i + 1, closing).join('\n')}</code></pre>)
      i = closing
      continue
    }
    const line = lines[i], heading = /^(#{1,3}) (.*)$/.exec(line)
    if (heading) { const Tag = heading[1].length === 1 ? 'h2' : heading[1].length === 2 ? 'h3' : 'h4'; blocks.push(<Tag key={i}>{inline(heading[2])}</Tag>); continue }
    if (/^> /.test(line)) { const quote = [line.slice(2)]; while (/^> /.test(lines[i + 1] || '')) quote.push(lines[++i].slice(2)); blocks.push(<blockquote key={i}>{inline(quote.join('\n'))}</blockquote>); continue }
    const list = /^(?:- |\d+\. )/.exec(line)
    if (list) {
      const ordered = /^\d/.test(line), items: ReactNode[] = []
      do { items.push(<li key={i}>{inline(lines[i].replace(ordered ? /^\d+\. / : /^- /, ''))}</li>); if (!(ordered ? /^\d+\. / : /^- /).test(lines[i + 1] || '')) break; i++ } while (i < lines.length)
      blocks.push(ordered ? <ol key={i}>{items}</ol> : <ul key={i}>{items}</ul>); continue
    }
    blocks.push(line ? <p key={i}>{inline(line)}</p> : <br key={i} />)
  }
  return <div className="post-content formatted-content">{blocks}</div>
}
