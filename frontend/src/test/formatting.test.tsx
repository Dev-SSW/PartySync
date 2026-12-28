import { useState } from 'react'
import { render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { FormatEditor } from '../features/board/FormatEditor'
import { escapePlain, FormattedContent, safeBoardUrl, validateFormatting } from '../features/board/formatting'

it('코드의 링크 문법을 문자 그대로 표시하고 실제 HTTPS 링크만 연결한다', () => {
  const value = '`[파일](../guide.md)`\n```md\n[예시](../other.md)\n```\n[안전](https://example.com)'
  expect(validateFormatting(value, 'MARKDOWN_V1')).toBe(true)
  expect(validateFormatting(value + '\n[상대 링크](../guide.md)', 'MARKDOWN_V1')).toBe(false)
  const { container } = render(<FormattedContent content={value} format="MARKDOWN_V1" />)
  expect(container.querySelector('p code')).toHaveTextContent('[파일](../guide.md)')
  expect(container.querySelector('pre code')).toHaveTextContent('[예시](../other.md)')
  expect(container.querySelectorAll('a')).toHaveLength(1)
})
import type { ContentFormat } from '../features/board/types'

function Editor({ plain = false, initial = '내용' }: { plain?: boolean; initial?: string }) {
  const [draft, setDraft] = useState<{ content: string; format: ContentFormat }>({ content: initial, format: plain ? 'PLAIN' : 'MARKDOWN_V1' })
  return <><FormatEditor {...draft} onChange={setDraft} disabled={false} /><output aria-label="저장 원본">{JSON.stringify(draft)}</output></>
}
describe('제한된 서식 편집기', () => {
  it.each([['굵게', '**내용**'], ['기울임', '*내용*'], ['밑줄', '__내용__'], ['취소선', '~~내용~~'], ['코드', '`내용`']])('%s 도구가 선택 범위에 적용된다', async (name, expected) => {
    render(<Editor />)
    const input = screen.getByLabelText('본문') as HTMLTextAreaElement
    input.setSelectionRange(0, 2)
    await userEvent.click(screen.getByRole('button', { name }))
    await waitFor(() => expect(input).toHaveValue(expected))
  })
  it.each([['제목 서식', '## 내용'], ['글머리 목록', '- 내용'], ['번호 목록', '1. 내용'], ['인용', '> 내용']])('%s 도구가 행에 적용된다', async (name, expected) => {
    render(<Editor />)
    await userEvent.click(screen.getByRole('button', { name }))
    expect(screen.getByLabelText('본문')).toHaveValue(expected)
  })
  it('안전한 링크 삽입과 미리보기가 동작한다', async () => {
    render(<Editor />)
    const input = screen.getByLabelText('본문') as HTMLTextAreaElement
    input.setSelectionRange(0, 2)
    await userEvent.click(screen.getByRole('button', { name: '링크 삽입' }))
    await userEvent.type(screen.getByLabelText('링크 주소'), 'javascript:alert(1)')
    await userEvent.click(screen.getByRole('button', { name: '링크 적용' }))
    expect(screen.getByRole('alert')).toBeInTheDocument()
    await userEvent.clear(screen.getByLabelText('링크 주소'))
    await userEvent.type(screen.getByLabelText('링크 주소'), 'https://example.com/guide')
    await userEvent.click(screen.getByRole('button', { name: '링크 적용' }))
    await userEvent.click(screen.getByRole('button', { name: '미리보기' }))
    expect(screen.getByRole('link', { name: '내용' })).toHaveAttribute('href', 'https://example.com/guide')
  })
  it('실행 취소와 다시 실행이 저장 원본을 복원한다', async () => {
    render(<Editor />)
    const input = screen.getByLabelText('본문') as HTMLTextAreaElement
    input.setSelectionRange(0, 2)
    await userEvent.click(screen.getByRole('button', { name: '굵게' }))
    await userEvent.click(screen.getByRole('button', { name: '실행 취소' }))
    expect(input).toHaveValue('내용')
    await userEvent.click(screen.getByRole('button', { name: '다시 실행' }))
    expect(input).toHaveValue('**내용**')
  })
  it('확대와 Escape 축소가 동작한다', async () => {
    const { container } = render(<Editor />)
    await userEvent.click(screen.getByRole('button', { name: '편집기 확대' }))
    expect(container.querySelector('.expanded')).not.toBeNull()
    await userEvent.keyboard('{Escape}')
    expect(container.querySelector('.expanded')).toBeNull()
  })
  it('기존 평문은 도구를 사용하기 전 그대로 유지한다', () => {
    render(<Editor plain initial="**literal** <img src=x>" />)
    expect(screen.getByLabelText('본문')).toHaveValue('**literal** <img src=x>')
    expect(screen.getByLabelText('저장 원본')).toHaveTextContent('"format":"PLAIN"')
  })
  it('기존 평문에 서식을 추가해도 기존 특수 문자는 평문으로 남는다', async () => {
    render(<Editor plain initial={'**literal**\n선택'} />)
    const input = screen.getByLabelText('본문') as HTMLTextAreaElement
    input.setSelectionRange(12, 14)
    await userEvent.click(screen.getByRole('button', { name: '굵게' }))
    await userEvent.click(screen.getByRole('button', { name: '미리보기' }))
    expect(screen.getByText('**literal**').tagName).toBe('P')
    expect(screen.getByText('선택').tagName).toBe('STRONG')
  })
  it('모든 허용 서식만 React 노드로 표시하고 HTML을 실행하지 않는다', () => {
    const { container } = render(<FormattedContent format="MARKDOWN_V1" content={'## 제목\n**굵게** *기울임* __밑줄__ ~~취소~~\n- 목록\n1. 번호\n> 인용\n`코드`\n[안전](https://example.com)\n<img src=x onerror=alert(1)><script>alert(1)</script>\n[위험](javascript:alert(1))'} />)
    for (const tag of ['h3', 'strong', 'em', 'u', 's', 'ul', 'ol', 'blockquote', 'code']) expect(container.querySelector(tag)).not.toBeNull()
    expect(container.querySelector('img,script,iframe')).toBeNull()
    expect(screen.getAllByRole('link')).toHaveLength(1)
    expect(screen.getByRole('link')).toHaveAttribute('rel', 'noopener noreferrer')
    expect(container.textContent).toContain('<script>')
  })
  it('평문 게시글의 Markdown 문법은 해석하지 않는다', () => {
    const { container } = render(<FormattedContent content="**literal**" format="PLAIN" />)
    expect(container.querySelector('strong')).toBeNull()
    expect(container.textContent).toBe('**literal**')
  })
  it.each(['javascript:alert(1)', 'data:text/html,x', '//evil.test', 'https://user:pass@example.com', 'https://example.com/ bad', 'https://example.com\\@evil.test'])('위험 URL %s 차단', value => {
    expect(safeBoardUrl(value)).toBe(false)
    expect(validateFormatting('[링크](' + value + ')', 'MARKDOWN_V1')).toBe(false)
  })
  it('평문 변환에서 제목·목록·인용과 링크 문자가 보존된다', () => {
    const source = '# Heading\n1. One\n- Item\n> Quote\n[link](https://example.com)'
    const { container } = render(<FormattedContent content={escapePlain(source)} format="MARKDOWN_V1" />)
    expect(container.querySelector('h2,ol,ul,blockquote,a')).toBeNull()
    for (const text of source.split('\n')) expect(container.textContent).toContain(text)
  })
})
