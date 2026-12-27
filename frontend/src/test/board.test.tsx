import { act, render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { createMemoryRouter, RouterProvider } from 'react-router-dom'
import { routes } from '../App'
import { AuthProvider } from '../features/member/Auth'
import { writeSessions } from '../features/member/storage'
import { TextWithLinks } from '../features/board/TextWithLinks'
import type { PostComment, PostDetails } from '../features/board/types'

const category = { categoryId: 1, name: '로스트아크', description: '레이드 공략', createdAt: '2026-11-01T10:00:00' }
const post = { postId: 3, groupId: 1, categoryId: 1, categoryName: '로스트아크', authorId: 10, authorNickname: '작성자', title: '레이드 공략', content: '공략 본문\nhttps://example.com/guide', createdAt: '2026-11-01T10:00:00', updatedAt: '2026-11-01T10:00:00' }
const json = (value: unknown, status = 200) => new Response(JSON.stringify(value), { status })
function setup(path = '/groups/1/posts', options: { role?: 'OWNER' | 'MEMBER'; memberId?: number; failSave?: boolean; emptyCategories?: boolean; failLatest?: boolean; failComment?: boolean; failPin?: boolean; manyComments?: boolean; targetReply?: boolean; withMeetings?: boolean } = {}) {
  let stored: PostDetails = { ...post, pinned: false, contentFormat: 'PLAIN', editRevision: 0 }
  let comments: PostComment[] = options.manyComments ? Array.from({ length: 35 }, (_, i) => ({ commentId: i + 1, postId: 3, authorId: i % 2 ? 20 : 10, authorNickname: i % 2 ? '다른 멤버' : '현재 멤버', content: `댓글 ${i + 1}`, ...(options.targetReply && i===34 ? {parentCommentId:32} : {}), createdAt: post.createdAt, updatedAt: post.updatedAt })) : []
  let categories = options.emptyCategories ? [] : [category, { ...category, categoryId: 99, name: '공통' }]
  const meeting = {recruitmentId:44,groupId:1,authorMemberId:10,authorNickname:'주최자',
    title:'협동 게임 모임',description:'참여자 모집',startsAt:'2030-01-01T10:00:00Z',
    responseDeadline:'2030-01-01T09:00:00Z',capacity:5,participatingCount:1,availableSeats:4,
    status:'OPEN',myResponse:null,participants:[],version:0,
    createdAt:'2026-12-14T02:00:00Z',updatedAt:'2026-12-14T02:00:00Z',
    responseCounts:{PARTICIPATING:1,DECLINED:0,UNDECIDED:0},
  }
  const fetch = vi.fn().mockImplementation(async (url: string, init: RequestInit) => {
    const groupId = (init.headers as Record<string, string>).Authorization?.includes('B'.repeat(43)) ? 2 : 1
    if (url.endsWith('/members/me')) return json({ memberId: options.memberId || 10, groupId, nickname: '현재 멤버', role: options.role || 'MEMBER' })
    if (url.includes('/recruitments?')) {
      const status=new URL(url,'https://test.invalid').searchParams.get('status')
      const items=options.withMeetings ? status==='OPEN'?[meeting]:
        [{...meeting,recruitmentId:45,title:'종료된 모임',status:'CLOSED',closeReason:'MANUAL'}] : []
      return json({content:items,page:0,size:12,totalElements:items.length,hasNext:false})
    }
    if (url.endsWith('/recruitments/44')) return json(meeting)
    if (url.endsWith('/recruitments/45')) return json({...meeting,recruitmentId:45,status:'CLOSED',closeReason:'MANUAL'})
    if (url.includes('/categories')) {
      if (init.method === 'POST') { categories = [...categories, { ...category, categoryId: 2, ...JSON.parse(init.body as string) }]; return json(categories.at(-1), 201) }
      if (init.method === 'PUT') return json({ ...category, ...JSON.parse(init.body as string) })
      if (init.method === 'DELETE') return json({ code: 'CATEGORY_IN_USE' }, 409)
      return json(categories)
    }
    if (url.includes('/posts')) {
      if (url.includes('/comments')) {
        if (init.method === 'POST') {
          if (options.failComment) return json({}, 503)
          const value = { commentId: comments.length + 1, postId: 3, authorId: options.memberId || 10, authorNickname: '현재 멤버', ...JSON.parse(init.body as string), createdAt: post.createdAt, updatedAt: post.updatedAt }
          comments.push(value); return json(value, 201)
        }
        if (init.method === 'DELETE') { comments = comments.filter(c => c.commentId !== Number(url.split('/').at(-1))); return new Response(null, { status: 204 }) }
        const after = Number(new URL(url, 'https://test.invalid').searchParams.get('after') || 0)
        const size = Number(new URL(url,'https://test.invalid').searchParams.get('size') || 30)
        const page = comments.filter(c => c.commentId > after).slice(0, size)
        return json({ content: page, totalElements: comments.length, hasNext: comments.some(c => c.commentId > (page.at(-1)?.commentId || after)), nextAfter: page.at(-1)?.commentId || after })
      }
      if (url.endsWith('/pin')) {
        if (options.failPin) return json({}, 503)
        stored = { ...stored, ...JSON.parse(init.body as string) }; return json(stored)
      }
      if (init.method === 'POST' || init.method === 'PUT') {
        if (options.failSave) return json({}, 500)
        const request = JSON.parse(init.body as string)
        if (init.method === 'PUT' && request.editRevision !== stored.editRevision)
          return json({ code: 'POST_EDIT_CONFLICT' }, 409)
        stored = { ...stored, ...request, editRevision: (stored.editRevision ?? 0) + 1 }
        return json(init.method === 'POST' ? { postId: 3 } : stored, init.method === 'POST' ? 201 : 200)
      }
      if (init.method === 'DELETE') return new Response(null, { status: 204 })
      if (url.includes('?')) {
        if (options.failLatest) return json({}, 503)
        const page = Number(new URL(url, 'https://test.invalid').searchParams.get('page') || 0)
        return json({ content: [{ ...stored, title: groupId === 2 ? '두번째 그룹 글' : page ? '다음 페이지 글' : stored.title }], page, size: 20, totalElements: 21, totalPages: 2, hasNext: page === 0 })
      }
      return json(stored)
    }
    if (url.endsWith('/members')) return json([{ memberId: 10, nickname: '현재 멤버', role: options.role || 'MEMBER', joinedAt: '' }])
    if (url.includes('common-availability')) return json({ groupId, days: [] })
    if (url.includes('/availability?')) return json({ groupId, days: [] })
    return json({ groupId, name: '테스트 파티', description: '', memberCount: 1, createdAt: '' })
  })
  vi.stubGlobal('fetch', (url: string, init: RequestInit) => url.endsWith('/auth/refresh') ? Promise.resolve(json({}, 401)) : fetch(url, init))
  writeSessions([{ groupId: 1, name: '테스트 파티', token: 'A'.repeat(43), revision: 'one' }, { groupId: 2, name: '다른 파티', token: 'B'.repeat(43), revision: 'two' }])
  const client = new QueryClient({ defaultOptions: { queries: { retry: false }, mutations: { retry: false } } })
  const router = createMemoryRouter(routes, { initialEntries: [path] })
  render(<QueryClientProvider client={client}><AuthProvider><RouterProvider router={router} /></AuthProvider></QueryClientProvider>)
  return { fetch, router, client, deleteExternally: (id: number) => { comments = comments.filter(item => item.commentId !== id) },
    editExternally: () => { stored = { ...stored, title: '다른 편집에서 저장한 제목', editRevision: 1 } },
  }
}
describe('게시판 화면과 API', () => {
  it('게시판에서 일반 모임 중복 목록과 조회 요청을 제거한다',async()=>{
    const {fetch}=setup('/groups/1/posts',{withMeetings:true})
    await screen.findByRole('link',{name:/레이드 공략/})
    expect(screen.queryByText('협동 게임 모임')).not.toBeInTheDocument()
    expect(screen.queryByText('종료된 모임')).not.toBeInTheDocument()
    expect(fetch.mock.calls.some(([url])=>url.includes('/recruitments'))).toBe(false)
  })

  it('목록·카테고리 필터·페이지네이션을 API 쿼리에 반영한다', async () => {
    const { fetch } = setup()
    await screen.findByRole('link', { name: /레이드 공략/ })
    await userEvent.click(screen.getByRole('button', { name: '로스트아크' }))
    await waitFor(() => expect(fetch.mock.calls.some(c => c[0].includes('categoryId=1'))).toBe(true))
    await userEvent.click(screen.getByRole('button', { name: '다음 페이지' }))
    await screen.findByText('다음 페이지 글')
    expect(fetch.mock.calls.some(c => c[0].includes('page=1') && c[0].includes('categoryId=1'))).toBe(true)
  })
  it('게시글 삭제 후 기존 카테고리와 페이지로 돌아간다', async () => {
    const { router } = setup('/groups/1/posts?categoryId=1&page=1',{role:'OWNER'})
    const confirm=vi.spyOn(window,'confirm').mockReturnValue(true)
    try {
      await userEvent.click(await screen.findByRole('link',{name:/다음 페이지 글/}))
      await userEvent.click(await screen.findByRole('button',{name:'게시글 삭제'}))
      await waitFor(()=>expect(router.state.location.pathname).toBe('/groups/1/posts'))
      expect(router.state.location.search).toBe('?categoryId=1&page=1')
    } finally { confirm.mockRestore() }
  })

  it('알림의 오래된 답글과 부모 댓글을 불러와 답글에 초점을 맞춘다', async () => {
    const { fetch } = setup('/groups/1/posts/3?comment=35',{manyComments:true,targetReply:true})
    const reply = (await screen.findByText('댓글 35')).closest('article')
    expect(reply).toHaveClass('comment-reply','comment-target')
    expect(reply).toHaveFocus()
    expect(screen.getByText('댓글 32')).toBeVisible()
    expect(screen.queryByText('댓글 33')).not.toBeInTheDocument()
    expect(fetch.mock.calls.some(([url])=>url.includes('/comments?after=34&size=1'))).toBe(true)
    expect(fetch.mock.calls.some(([url])=>url.includes('/comments?after=31&size=1'))).toBe(true)
  })

  it('작성 성공 시 작성자 ID 없이 저장하고 상세로 이동한다', async () => {
    const { fetch, router } = setup('/groups/1/posts/new')
    await screen.findByRole('heading', { name: '게시글 작성' })
    await userEvent.selectOptions(screen.getByLabelText('카테고리'), '1')
    await userEvent.type(screen.getByLabelText('제목'), '새 공략')
    await userEvent.type(screen.getByLabelText('본문'), '새 본문')
    await userEvent.click(screen.getByRole('button', { name: '게시글 저장' }))
    await screen.findByRole('heading', { name: '새 공략' })
    expect(router.state.location.pathname).toBe('/groups/1/posts/3')
    const sent = fetch.mock.calls.find(c => c[1].method === 'POST')!
    expect(JSON.parse(sent[1].body)).toEqual({ categoryId: 1, title: '새 공략', content: '새 본문', contentFormat: 'MARKDOWN_V1' })
  })
  it('공백 제목·본문은 API 호출 전에 거절한다', async () => {
    const { fetch } = setup('/groups/1/posts/new')
    await screen.findByLabelText('제목')
    await userEvent.selectOptions(screen.getByLabelText('카테고리'), '1')
    await userEvent.type(screen.getByLabelText('제목'), '   '); await userEvent.type(screen.getByLabelText('본문'), '   ')
    await userEvent.click(screen.getByRole('button', { name: '게시글 저장' }))
    expect(screen.getByRole('alert')).toHaveTextContent('카테고리와 제목')
    expect(fetch.mock.calls.some(c => c[1].method === 'POST')).toBe(false)
  })
  it('저장 오류 시 입력을 보존하고 페이지 이탈을 확인한다', async () => {
    const { fetch, router } = setup('/groups/1/posts/new', { failSave: true })
    await screen.findByLabelText('제목'); await userEvent.selectOptions(screen.getByLabelText('카테고리'), '1')
    await userEvent.type(screen.getByLabelText('제목'), '보존할 제목'); await userEvent.type(screen.getByLabelText('본문'), '보존할 본문')
    await userEvent.click(screen.getByRole('button', { name: '게시글 저장' })); await screen.findByRole('alert')
    expect(screen.getByLabelText('본문')).toHaveValue('보존할 본문')
    vi.spyOn(window, 'confirm').mockReturnValue(false)
    await userEvent.click(screen.getByRole('link', { name: /목록으로/ }))
    expect(router.state.location.pathname).toBe('/groups/1/posts/new')
    expect(fetch.mock.calls.filter(c => c[1].method === 'POST')).toHaveLength(1)
  })
  it('작성자는 수정할 수 있고 수정 결과를 상세에 반영한다', async () => {
    const { fetch } = setup('/groups/1/posts/3/edit')
    const title = await screen.findByLabelText('제목'); await userEvent.clear(title); await userEvent.type(title, '수정된 공략')
    await userEvent.click(screen.getByRole('button', { name: '게시글 저장' }))
    await screen.findByRole('heading', { name: '수정된 공략' })
    expect(fetch.mock.calls.some(c => c[1].method === 'PUT')).toBe(true)
  })
  it('다른 편집과 충돌하면 내 초안을 유지하고 최신 원문을 확인한 뒤 저장한다', async () => {
    const { fetch, editExternally } = setup('/groups/1/posts/3/edit')
    const title = await screen.findByLabelText('제목')
    await userEvent.clear(title)
    await userEvent.type(title, '내가 작성한 제목')
    editExternally()
    await userEvent.click(screen.getByRole('button', { name: '게시글 저장' }))
    const comparison = await screen.findByRole('region', { name: '최신 게시글' })
    await within(comparison).findByRole('heading', { name: '다른 편집에서 저장한 제목' })
    expect(title).toHaveValue('내가 작성한 제목')
    expect(screen.getByRole('button', { name: '게시글 저장' })).toBeDisabled()
    await userEvent.click(within(comparison).getByRole('button', { name: '최신 원문을 확인하고 내 초안 계속 편집' }))
    await userEvent.click(screen.getByRole('button', { name: '게시글 저장' }))
    await screen.findByRole('heading', { name: '내가 작성한 제목' })
    expect(fetch.mock.calls.filter(([, init]) => init.method === 'PUT')
      .map(([, init]) => JSON.parse(init.body as string).editRevision)).toEqual([0, 1])
  })
  it.each([{ role: 'MEMBER' as const, memberId: 10, edit: true, remove: true }, { role: 'OWNER' as const, memberId: 20, edit: false, remove: true }, { role: 'MEMBER' as const, memberId: 20, edit: false, remove: false }])('상세 권한 $role / $memberId', async options => {
    setup('/groups/1/posts/3', options); await screen.findByRole('heading', { name: '레이드 공략' })
    expect(!!screen.queryByRole('link', { name: '게시글 수정' })).toBe(options.edit)
    expect(!!screen.queryByRole('button', { name: '게시글 삭제' })).toBe(options.remove)
  })
  it('OWNER도 타인의 수정 화면 접근은 거절한다', async () => {
    setup('/groups/1/posts/3/edit', { role: 'OWNER', memberId: 20 })
    await screen.findByText('작성자만 게시글을 수정할 수 있습니다.')
    expect(screen.queryByLabelText('본문')).toBeNull()
  })
  it('삭제 확인을 거쳐 목록으로 이동한다', async () => {
    const { fetch, router } = setup('/groups/1/posts/3')
    await screen.findByRole('heading', { name: '레이드 공략' })
    const confirm = vi.spyOn(window, 'confirm').mockReturnValue(false)
    await userEvent.click(screen.getByRole('button', { name: '게시글 삭제' })); expect(fetch.mock.calls.some(c => c[1].method === 'DELETE')).toBe(false)
    confirm.mockReturnValue(true); await userEvent.click(screen.getByRole('button', { name: '게시글 삭제' }))
    await waitFor(() => expect(router.state.location.pathname).toBe('/groups/1/posts'))
  })
  it('그룹 전환 시 이전 그룹 글을 재사용하지 않고 해당 그룹 토큰을 전송한다', async () => {
    const { fetch, router } = setup()
    await screen.findByText('레이드 공략')
    await act(async () => { await router.navigate('/groups/2/posts') })
    await screen.findByText('두번째 그룹 글')
    expect(screen.queryByText('레이드 공략')).toBeNull()
    const call = fetch.mock.calls.find(c => c[0].startsWith('/api/groups/2/posts?'))!
    expect(call[1].headers.Authorization).toBe('Bearer ' + 'B'.repeat(43))
  })
  it('카테고리가 없으면 MEMBER에게 관리자 안내를 제공한다', async () => {
    setup('/groups/1/posts/new', { emptyCategories: true })
    await screen.findByText('그룹 관리자가 카테고리를 생성해야 글을 작성할 수 있어요.')
    expect(screen.queryByRole('button', { name: '게시글 저장' })).toBeNull()
  })
})
describe('카테고리 관리와 독립 게시판 진입', () => {
  it('MEMBER의 관리 화면을 차단한다', async () => {
    const { fetch } = setup('/groups/1/categories')
    await screen.findByText('파티장만 카테고리를 관리할 수 있습니다.')
    expect(fetch.mock.calls.some(c => c[0].endsWith('/categories'))).toBe(false)
  })
  it('OWNER가 카테고리를 생성·수정하며 사용 중 삭제 오류를 안내한다', async () => {
    const { fetch } = setup('/groups/1/categories', { role: 'OWNER' })
    await screen.findByLabelText('카테고리 이름')
    await userEvent.type(screen.getByLabelText('카테고리 이름'), '메이플스토리')
    await userEvent.click(screen.getByRole('button', { name: '카테고리 저장' })); await screen.findByText('메이플스토리')
    await userEvent.click(screen.getByRole('button', { name: '로스트아크 수정' }))
    await userEvent.clear(screen.getByLabelText('카테고리 이름')); await userEvent.type(screen.getByLabelText('카테고리 이름'), '수정 이름')
    await userEvent.click(screen.getByRole('button', { name: '카테고리 저장' }))
    await waitFor(() => expect(fetch.mock.calls.some(c => c[1].method === 'PUT')).toBe(true))
    vi.spyOn(window, 'confirm').mockReturnValue(true)
    await userEvent.click(screen.getByRole('button', { name: '로스트아크 삭제' }))
    await screen.findByText(/게시글을 먼저 정리해 주세요/)
  })
  it('캘린더는 최신 게시글 카드와 조회 요청 없이 유지한다', async () => {
    const { fetch } = setup('/groups/1/calendar', { failLatest: true })
    await screen.findByRole('region', { name: '월간 캘린더' })
    expect(screen.queryByRole('heading', { name: '최신 게시글' })).not.toBeInTheDocument()
    expect(fetch.mock.calls.some(c => c[0].includes('/posts?'))).toBe(false)
  })
  it('캘린더에서 독립 게시판 메뉴를 거쳐 상세로 이동한다', async () => {
    setup('/groups/1/calendar')
    await userEvent.click(within(await screen.findByRole('navigation', { name: '파티 메뉴' })).getByRole('link', { name: '게시판' }))
    await userEvent.click(await screen.findByRole('link', { name: /레이드 공략/ }))
    await screen.findByRole('heading', { name: '레이드 공략' })
  })
})
describe('일반 텍스트와 안전한 링크', () => {
  it('HTML과 위험한 프로토콜을 실행하지 않고 HTTP(S)만 새 탭 링크로 만든다', () => {
    const text = '<img src=x onerror=alert(1)>\njavascript:alert(1) data:text/html,test\nhttps://example.com/guide\nhttp://example.com/info'
    const { container } = render(<TextWithLinks content={text} />)
    expect(container.querySelector('img')).toBeNull(); expect(container.textContent).toContain('<img')
    const links = screen.getAllByRole('link'); expect(links).toHaveLength(2)
    for (const link of links) { expect(link).toHaveAttribute('target', '_blank'); expect(link).toHaveAttribute('rel', 'noopener noreferrer'); expect(link.getAttribute('href')).toMatch(/^https?:\/\//) }
    expect(container.textContent).toContain('\njavascript:')
  })
})

describe('댓글과 고정 공지', () => {
  it('댓글을 작성하고 삭제하면 실제 목록을 다시 조회한다', async () => {
    const { fetch } = setup('/groups/1/posts/3')
    await screen.findByText('아직 댓글이 없습니다. 첫 댓글을 남겨 주세요.')
    await userEvent.type(screen.getByLabelText('댓글 내용'), '새 댓글')
    await userEvent.click(screen.getByRole('button', { name: '댓글 등록' }))
    await screen.findByText('새 댓글')
    expect(screen.getByLabelText('댓글 내용')).toHaveValue('')
    vi.spyOn(window, 'confirm').mockReturnValue(true)
    await userEvent.click(screen.getByRole('button', { name: '현재 멤버 댓글 삭제' }))
    await screen.findByText('아직 댓글이 없습니다. 첫 댓글을 남겨 주세요.')
    expect(fetch.mock.calls.some(c => c[0].endsWith('/comments') && c[1].method === 'POST' && JSON.parse(c[1].body).content === '새 댓글')).toBe(true)
  })
  it('원본 댓글에 답글을 등록하고 답글에는 다시 답글 버튼을 표시하지 않는다',async()=>{
    const {fetch}=setup('/groups/1/posts/3')
    await userEvent.type(await screen.findByLabelText('댓글 내용'),'원본 댓글')
    await userEvent.click(screen.getByRole('button',{name:'댓글 등록'}))
    await screen.findByText('원본 댓글')
    await userEvent.click(screen.getByRole('button',{name:'답글'}))
    await userEvent.type(screen.getByLabelText('답글 내용'),'답글 내용 예시')
    await userEvent.click(screen.getByRole('button',{name:'답글 등록'}))
    expect(await screen.findByText('답글 내용 예시')).toBeInTheDocument()
    expect(screen.getAllByRole('button',{name:'답글'})).toHaveLength(1)
    expect(fetch.mock.calls.some(c=>c[1]?.method==='POST'&&JSON.parse(c[1].body).parentCommentId===1)).toBe(true)
  })
  it('첫 페이지가 가득 차도 새 답글을 바로 표시하고 더 보기 후 중복하지 않는다',async()=>{
    setup('/groups/1/posts/3',{manyComments:true})
    await screen.findByText('댓글 1')
    const thread=screen.getByText('댓글 1').closest('.comment-thread') as HTMLElement
    await userEvent.click(within(thread).getByRole('button',{name:'답글'}))
    await userEvent.type(within(thread).getByLabelText('답글 내용'),'페이지 밖 답글')
    await userEvent.click(within(thread).getByRole('button',{name:'답글 등록'}))
    expect(await within(thread).findByText('페이지 밖 답글')).toBeInTheDocument()
    expect(screen.queryByText('댓글 32')).not.toBeInTheDocument()
    await userEvent.click(screen.getByRole('button',{name:'댓글 더 보기'}))
    await screen.findByText('댓글 32')
    expect(screen.getAllByText('페이지 밖 답글')).toHaveLength(1)
    expect(within(thread).getByText('페이지 밖 답글')).toBeInTheDocument()
  })
  it('파티장이 다른 세션에서 삭제한 페이지 밖 답글은 첫 페이지 재조회 후 제거한다',async()=>{
    const {client,fetch,deleteExternally}=setup('/groups/1/posts/3',{manyComments:true})
    await screen.findByText('댓글 1')
    const thread=screen.getByText('댓글 1').closest('.comment-thread') as HTMLElement
    await userEvent.click(within(thread).getByRole('button',{name:'답글'}))
    await userEvent.type(within(thread).getByLabelText('답글 내용'),'관리자가 삭제할 답글')
    await userEvent.click(within(thread).getByRole('button',{name:'답글 등록'}))
    expect(await within(thread).findByText('관리자가 삭제할 답글')).toBeInTheDocument()
    await waitFor(()=>expect(fetch.mock.calls.some(([url])=>url.includes('/comments?after=35'))).toBe(true))
    // An external owner removes the row while this author's cursor remains at 30.
    deleteExternally(36)
    const before=fetch.mock.calls.filter(([url])=>url.includes('/comments?after=35')).length
    await act(async()=>{await client.refetchQueries({predicate:query=>query.queryKey.includes('comments')})})
    await waitFor(()=>expect(fetch.mock.calls.filter(([url])=>url.includes('/comments?after=35')).length).toBeGreaterThan(before))
    await waitFor(()=>expect(within(thread).queryByText('관리자가 삭제할 답글')).not.toBeInTheDocument())
    expect(screen.getByRole('button',{name:'댓글 더 보기'})).toBeInTheDocument()
    expect(screen.queryByText('댓글 35')).not.toBeInTheDocument()
  })
  it('페이지 밖 답글도 즉시 삭제할 수 있다',async()=>{
    setup('/groups/1/posts/3',{manyComments:true})
    await screen.findByText('댓글 1')
    const thread=screen.getByText('댓글 1').closest('.comment-thread') as HTMLElement
    await userEvent.click(within(thread).getByRole('button',{name:'답글'}))
    await userEvent.type(within(thread).getByLabelText('답글 내용'),'삭제할 답글')
    await userEvent.click(within(thread).getByRole('button',{name:'답글 등록'}))
    const answer=(await within(thread).findByText('삭제할 답글')).closest('article')!
    vi.spyOn(window,'confirm').mockReturnValue(true)
    await userEvent.click(within(answer).getByRole('button',{name:'현재 멤버 댓글 삭제'}))
    await waitFor(()=>expect(within(thread).queryByText('삭제할 답글')).not.toBeInTheDocument())
    await userEvent.click(screen.getByRole('button',{name:'댓글 더 보기'}))
    await screen.findByText('댓글 32')
    expect(screen.queryByText('삭제할 답글')).not.toBeInTheDocument()
  })
  it('실패한 댓글 초안을 유지한다', async () => {
    setup('/groups/1/posts/3', { failComment: true })
    await userEvent.type(await screen.findByLabelText('댓글 내용'), '유지되는 댓글')
    await userEvent.click(screen.getByRole('button', { name: '댓글 등록' }))
    await screen.findByRole('alert')
    expect(screen.getByLabelText('댓글 내용')).toHaveValue('유지되는 댓글')
  })
  it('일반 멤버에게 타인 댓글 삭제와 공지 고정을 숨긴다', async () => {
    setup('/groups/1/posts/3', { manyComments: true })
    await screen.findByText('댓글 1')
    expect(screen.getAllByRole('button', { name: '현재 멤버 댓글 삭제' })).toHaveLength(15)
    expect(screen.queryByRole('button', { name: '다른 멤버 댓글 삭제' })).toBeNull()
    expect(screen.queryByRole('button', { name: '공지 고정' })).toBeNull()
  })
  it('파티장은 타인 댓글을 삭제하고 나머지 댓글도 더 조회한다', async () => {
    setup('/groups/1/posts/3', { role: 'OWNER', manyComments: true })
    await screen.findByText('댓글 1')
    expect(screen.getAllByRole('button', { name: '다른 멤버 댓글 삭제' })).toHaveLength(15)
    await userEvent.click(screen.getByRole('button', { name: '댓글 더 보기' }))
    await screen.findByText('댓글 32')
    expect(screen.queryByRole('button', { name: '댓글 더 보기' })).toBeNull()
  })
  it('고정 여부를 명시적으로 설정하고 목록에 표시한다', async () => {
    const { fetch, router } = setup('/groups/1/posts/3', { role: 'OWNER' })
    await userEvent.click(await screen.findByRole('button', { name: '공지 고정' }))
    await screen.findByRole('button', { name: '공지 고정 해제' })
    expect(JSON.parse(fetch.mock.calls.find(c => c[1].method === 'PATCH')![1].body)).toEqual({ pinned: true })
    await act(async () => { await router.navigate('/groups/1/posts') })
    await screen.findByText('고정 공지')
    await userEvent.click(screen.getByRole('link', { name: /레이드 공략/ }))
    await userEvent.click(await screen.findByRole('button', { name: '공지 고정 해제' }))
    await screen.findByRole('button', { name: '공지 고정' })
    expect(JSON.parse(fetch.mock.calls.filter(c => c[1].method === 'PATCH').at(-1)![1].body)).toEqual({ pinned: false })
  })
  it('고정 저장 실패는 고정 상태를 바꾸지 않는다', async () => {
    setup('/groups/1/posts/3', { role: 'OWNER', failPin: true })
    await userEvent.click(await screen.findByRole('button', { name: '공지 고정' }))
    await screen.findByRole('alert')
    expect(screen.getByRole('button', { name: '공지 고정' })).toBeEnabled()
  })
  it('서식이 적용된 본문을 저장하고 다시 표시한다', async () => {
    const { fetch } = setup('/groups/1/posts/new')
    await userEvent.selectOptions(await screen.findByLabelText('카테고리'), '1')
    await userEvent.type(screen.getByLabelText('제목'), '서식 글')
    await userEvent.type(screen.getByLabelText('본문'), '중요')
    const field = screen.getByLabelText('본문') as HTMLTextAreaElement
    field.setSelectionRange(0, 2)
    await userEvent.click(screen.getByRole('button', { name: '굵게' }))
    await waitFor(() => expect(field.value).toBe('**중요**'))
    await userEvent.click(screen.getByRole('button', { name: '게시글 저장' }))
    await screen.findByRole('heading', { name: '서식 글' })
    expect(screen.getByText('중요').tagName).toBe('STRONG')
    expect(JSON.parse(fetch.mock.calls.find(c => c[1].method === 'POST')![1].body).contentFormat).toBe('MARKDOWN_V1')
  })
  it('위험한 서식 링크는 저장 전에 차단한다', async () => {
    const { fetch } = setup('/groups/1/posts/new')
    await userEvent.selectOptions(await screen.findByLabelText('카테고리'), '1')
    await userEvent.type(screen.getByLabelText('제목'), '차단')
    await userEvent.click(screen.getByLabelText('본문'))
    await userEvent.paste('[위험](javascript:alert(1))')
    await userEvent.click(screen.getByRole('button', { name: '게시글 저장' }))
    await screen.findByText('링크는 http 또는 https 주소만 사용할 수 있어요.')
    expect(fetch.mock.calls.some(c => c[1].method === 'POST')).toBe(false)
  })
  it('저장에 실패해도 적용한 서식과 제목을 유지한다', async () => {
    setup('/groups/1/posts/new', { failSave: true })
    await userEvent.selectOptions(await screen.findByLabelText('카테고리'), '1')
    await userEvent.type(screen.getByLabelText('제목'), '서식 초안')
    const field = screen.getByLabelText('본문') as HTMLTextAreaElement
    await userEvent.type(field, '보존할 본문')
    field.setSelectionRange(0, field.value.length)
    await userEvent.click(screen.getByRole('button', { name: '굵게' }))
    await userEvent.click(screen.getByRole('button', { name: '게시글 저장' }))
    await screen.findByRole('alert')
    expect(field).toHaveValue('**보존할 본문**')
    expect(screen.getByLabelText('제목')).toHaveValue('서식 초안')
    await userEvent.click(screen.getByRole('button', { name: '미리보기' }))
    expect(screen.getByText('보존할 본문').tagName).toBe('STRONG')
  })
})

it('게시글 생성에서 공개 여부와 선택 방식을 독립적으로 지정해 투표를 원자적으로 전송한다', async () => {
  const { fetch } = setup('/groups/1/posts/polls/new')
  await screen.findByRole('heading', { name: '새 게시판 투표' })
  expect(screen.queryByRole('checkbox', { name: '투표 포함' })).not.toBeInTheDocument()
  expect(screen.queryByLabelText('카테고리')).not.toBeInTheDocument()
  await userEvent.type(screen.getByLabelText('제목'), '일요일 모임 투표')
  await userEvent.type(screen.getByLabelText('본문'), '원하는 날짜를 고르세요')
  await userEvent.click(screen.getByRole('radio', { name: /익명 투표/ }))
  await userEvent.click(screen.getByRole('radio', { name: /복수 선택/ }))
  expect(screen.getByRole('radio', { name: /익명 투표/ })).toBeChecked()
  expect(screen.getByRole('radio', { name: /복수 선택/ })).toBeChecked()
  await userEvent.click(screen.getByRole('radio', {name:'날짜'}))
  const calendar = screen.getByRole('group', {name:'선택지 달력'})
  const today = new Intl.DateTimeFormat('sv-SE', {timeZone:'Asia/Seoul'}).format(new Date())
  const tomorrow = new Intl.DateTimeFormat('sv-SE', {timeZone:'Asia/Seoul'}).format(new Date(Date.now() + 86_400_000))
  const todayButton = within(calendar).queryByRole('button', {name:today})
  if (todayButton) expect(todayButton).toBeDisabled()
  const tomorrowButton = within(calendar).getByRole('button', {name:tomorrow})
  await userEvent.click(tomorrowButton)
  expect(screen.getByText('마감 예정: ' + today + ' 23:55 (한국시간)')).toBeInTheDocument()
  await userEvent.click(tomorrowButton)
  expect(within(calendar).getByRole('button', {name:'이전 달'})).toBeDisabled()
  await userEvent.click(within(calendar).getByRole('button', {name:'다음 달'}))
  const days = within(calendar).getAllByRole('button', {name:/^\d{4}-\d{2}-\d{2}$/})
  const dates = days.slice(0,10).map(day => day.getAttribute('aria-label')!)
  for (const day of days.slice(0,10)) await userEvent.click(day)
  expect(days[10]).toBeDisabled()
  await userEvent.click(days[0])
  expect(days[10]).toBeEnabled()
  await userEvent.click(days[0])
  expect(days[0]).toHaveAttribute('aria-pressed','true')
  expect(screen.getByText('현재 10/10개')).toBeInTheDocument()
  expect(screen.queryByRole('group', {name:'시간 선택'})).not.toBeInTheDocument()
  await userEvent.click(screen.getByRole('button', { name: '투표 등록' }))
  await screen.findByRole('heading', { name: '일요일 모임 투표' })
  const sent = fetch.mock.calls.find(c => c[1].method === 'POST')!
  expect(JSON.parse(sent[1].body).categoryId).toBe(99)
  const poll = JSON.parse(sent[1].body).poll
  expect(poll).toMatchObject({visibility:'ANONYMOUS', selectionMode:'MULTIPLE', optionKind:'date', options:dates})
  expect(Math.abs(Date.parse(poll.closesAt) - Date.now() - 3 * 86_400_000)).toBeLessThan(310_000)
})

it('게시글 편집에는 투표 새로 만들기 컨트롤이 표시되지 않는다', async () => {
  setup('/groups/1/posts/3/edit')
  await screen.findByRole('heading', { name: '게시글 수정' })
  expect(screen.queryByRole('checkbox', { name: '투표 포함' })).not.toBeInTheDocument()
})

it('게시판에서 글쓰기와 투표 만들기가 별도 경로로 이동하고 일반 글에는 투표 설정이 없다',async()=>{
  const {router}=setup('/groups/1/posts')
  const post=await screen.findByRole('link',{name:'일반 글쓰기'})
  const poll=screen.getByRole('link',{name:'투표 만들기'})
  expect(post).toHaveAttribute('href','/groups/1/posts/new')
  expect(poll).toHaveAttribute('href','/groups/1/posts/polls/new')
  await userEvent.click(poll)
  await screen.findByRole('heading',{name:'새 게시판 투표'})
  expect(screen.getByLabelText('선택지 1')).toBeInTheDocument()
  await act(async()=>{await router.navigate('/groups/1/posts/new')})
  await screen.findByRole('heading',{name:'게시글 작성'})
  expect(screen.queryByLabelText('선택지 1')).not.toBeInTheDocument()
})
