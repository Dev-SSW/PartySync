import { useEffect, useRef, useState } from 'react'
import { Bold, Italic, Underline, Strikethrough, List, ListOrdered, Quote, Link, Code, Undo2, Redo2, Maximize2, Minimize2 } from 'lucide-react'
import type { ContentFormat } from './types'
import { escapePlain, FormattedContent, safeBoardUrl } from './formatting'

type Draft = { content: string; format: ContentFormat }
export function FormatEditor({ content, format, onChange, disabled }: Draft & { onChange: (value: Draft) => void; disabled: boolean }) {
  const input = useRef<HTMLTextAreaElement>(null), history = useRef<Draft[]>([{ content, format }]), cursor = useRef(0)
  const [preview, setPreview] = useState(false), [expanded, setExpanded] = useState(false), [error, setError] = useState('')
  const [url, setUrl] = useState(''), [linking, setLinking] = useState(false)
  const selection = useRef({ start: 0, end: 0 })
  useEffect(() => { if (!expanded) return; const close = (event: KeyboardEvent) => { if (event.key === 'Escape') setExpanded(false) }; window.addEventListener('keydown', close); return () => window.removeEventListener('keydown', close) }, [expanded])
  function commit(value: Draft, range?: { start: number; end: number }) {
    if (value.content.length > 20000) { setError('서식을 포함한 본문은 20,000자까지 입력할 수 있어요.'); return }
    setError(''); history.current = [...history.current.slice(0, cursor.current + 1), value].slice(-100); cursor.current = history.current.length - 1; onChange(value)
    if (range) requestAnimationFrame(() => { input.current?.focus(); input.current?.setSelectionRange(range.start, range.end) })
  }
  function apply(tool: string) {
    if (preview) setPreview(false)
    let { start, end } = linking ? selection.current : { start: input.current?.selectionStart || 0, end: input.current?.selectionEnd || 0 }
    let source = content
    if (format === 'PLAIN') { start = escapePlain(content.slice(0, start)).length; end = escapePlain(content.slice(0, end)).length; source = escapePlain(content) }
    const selected = source.slice(start, end), label = selected || '텍스트'
    let replacement: string
    if (['heading', 'bullet', 'ordered', 'quote'].includes(tool)) {
      start = start === 0 ? 0 : source.lastIndexOf('\n', start - 1) + 1
      const stop = source.indexOf('\n', end); end = stop < 0 ? source.length : stop
      const lines = source.slice(start, end).split('\n')
      replacement = lines.map((line, index) => (tool === 'heading' ? '## ' : tool === 'bullet' ? '- ' : tool === 'ordered' ? `${index + 1}. ` : '> ') + line).join('\n')
    } else if (tool === 'link') replacement = `[${label.replace(/[[\]]/g, '')}](${url})`
    else { const marker = tool === 'bold' ? '**' : tool === 'italic' ? '*' : tool === 'underline' ? '__' : tool === 'strike' ? '~~' : '`'; replacement = marker + label + marker }
    commit({ content: source.slice(0, start) + replacement + source.slice(end), format: 'MARKDOWN_V1' }, { start, end: start + replacement.length })
  }
  const buttons = [
    ['굵게', 'bold', Bold], ['기울임', 'italic', Italic], ['밑줄', 'underline', Underline], ['취소선', 'strike', Strikethrough],
    ['글머리 목록', 'bullet', List], ['번호 목록', 'ordered', ListOrdered], ['인용', 'quote', Quote], ['코드', 'code', Code],
  ] as const
  return <div className={`format-editor${expanded ? ' expanded' : ''}`}>
    <div className="format-toolbar" role="toolbar" aria-label="본문 서식 도구">
      <button type="button" className="format-heading" disabled={disabled} onClick={() => apply('heading')}>제목 서식</button>
      {buttons.map(([label, tool, Icon]) => <button type="button" key={tool} title={label} aria-label={label} disabled={disabled} onClick={() => apply(tool)}><Icon size={18} /></button>)}
      <button type="button" aria-label="링크 삽입" title="링크 삽입" disabled={disabled} onClick={() => { selection.current = { start: input.current?.selectionStart || 0, end: input.current?.selectionEnd || 0 }; setLinking(value => !value); setUrl('') }}><Link size={18} /></button>
      <button type="button" aria-label="실행 취소" title="실행 취소" disabled={disabled || cursor.current === 0} onClick={() => { cursor.current--; onChange(history.current[cursor.current]) }}><Undo2 size={18} /></button>
      <button type="button" aria-label="다시 실행" title="다시 실행" disabled={disabled || cursor.current >= history.current.length - 1} onClick={() => { cursor.current++; onChange(history.current[cursor.current]) }}><Redo2 size={18} /></button>
      <button type="button" aria-label={expanded ? '편집기 축소' : '편집기 확대'} onClick={() => setExpanded(value => !value)}>{expanded ? <Minimize2 size={18} /> : <Maximize2 size={18} />}</button>
    </div>
    {linking && <div className="editor-link"><label>링크 주소<input type="url" value={url} onChange={event => setUrl(event.target.value)} placeholder="https://example.com" disabled={disabled} /></label><button type="button" className="button small" disabled={disabled} onClick={() => { if (!safeBoardUrl(url)) { setError('http 또는 https 주소만 사용할 수 있어요.'); return } apply('link'); setLinking(false) }}>링크 적용</button></div>}
    <div className="editor-tabs"><button type="button" aria-pressed={!preview} onClick={() => setPreview(false)}>작성</button><button type="button" aria-pressed={preview} onClick={() => setPreview(true)}>미리보기</button><span className="small-text muted">서식 포함 {content.length.toLocaleString()} / 20,000자</span></div>
    {preview ? <div className="editor-preview" tabIndex={0}><FormattedContent content={content} format={format} /></div> : <textarea id="post-content" aria-label="본문" required maxLength={20000} rows={12} ref={input} value={content} onChange={event => commit({ content: event.target.value, format })} disabled={disabled} placeholder="파티원들과 공유할 내용을 작성해 주세요. 서식은 미리보기에서 확인할 수 있어요." />}
    {error && <p className="feedback error" role="alert">{error}</p>}
  </div>
}
