import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { createMemoryRouter, RouterProvider } from 'react-router-dom'
import { routes } from '../App'
import { AuthProvider } from '../features/member/Auth'
import { writeSessions } from '../features/member/storage'
import { addDays, cellsToSlots, seoulToday, setHour, slotsToCells, weekdayIndex } from '../utils/schedule'
import { monthDates, monthStart, moveMonth } from '../utils/month'
import { DAYS, type Slot, type WeeklySlot } from '../types/api'

function setup(options: { mobile?: boolean; override?: Slot[]; fail?: boolean; shuffled?: boolean; otherSlots?: Slot[]; deferred?: Promise<void>; refreshFail?: boolean; recruitmentResponse?: Promise<Response>; initialCommonFailure?: boolean } = {}) {
  if (options.mobile) vi.stubGlobal('matchMedia', () => ({ matches: true, addEventListener: vi.fn(), removeEventListener: vi.fn() }))
  const month = monthStart(seoulToday()), dates = monthDates(month)
  const date = dates.find(date => date.slice(0, 7) === month.slice(0, 7) && weekdayIndex(date) === 0)!
  const weekly: WeeklySlot[] = [{ dayOfWeek: 'MONDAY', startMinute: 570, endMinute: 600 },
    { dayOfWeek: 'MONDAY', startMinute: 1140, endMinute: 1200 }, { dayOfWeek: 'TUESDAY', startMinute: 1200, endMinute: 1260 }]
  const overrides = new Map<string, Slot[]>()
  if (options.override !== undefined) overrides.set(date, options.override)
  const members = [{ memberId: 10, nickname: '나', role: 'MEMBER', joinedAt: '' }, { memberId: 99, nickname: '다른멤버', role: 'OWNER', joinedAt: '' }]
  const json = (value: unknown, status = 200) => new Response(JSON.stringify(value), { status })
  let fail = !!options.fail, afterSave = false, refreshFail = !!options.refreshFail
  const failures = new Set<string>()
  if (options.initialCommonFailure) failures.add('common')
  const fetch = vi.fn(async (url: string, init: RequestInit = {}) => {
    const parsed = new URL(url, 'https://test.invalid'), path = parsed.pathname
    if (path === '/api/auth/refresh') return json({}, 401)
    if (path.endsWith('/members/me')) return failures.has('me') ? json({}, 503) : json({ ...members[0], groupId: 1 })
    if (path.endsWith('/members')) return failures.has('members') ? json({}, 503) : json(members)
    if (path.endsWith('/recruitments') && init.method === 'POST' && options.recruitmentResponse) return options.recruitmentResponse
    if (path.endsWith('/recruitments/calendar')) return json([])
    if (path.endsWith('/posts')) return json({ content: [], page: 0, size: 5, totalElements: 0, totalPages: 0, hasNext: false })
    const baseline = (target: string) => overrides.has(target) ? overrides.get(target)! : weekly.filter(slot => slot.dayOfWeek === DAYS[weekdayIndex(target)])
    if (init.method === 'PATCH') {
      if (options.deferred) await options.deferred
      if (fail) { fail = false; return json({}, 500) }
      const target = path.split('/').at(-2)!, hours = JSON.parse(init.body as string).hours as number[]
      const before = slotsToCells(baseline(target)), after = hours.reduce((cells, hour) => setHour(cells, hour, true), before)
      const changed = JSON.stringify(before) !== JSON.stringify(after)
      if (changed) overrides.set(target, cellsToSlots(after))
      afterSave = true
      return json({ date: target, source: overrides.has(target) ? 'OVERRIDE' : 'WEEKLY', slots: cellsToSlots(after), changed })
    }
    if (path.includes('availability')) {
      const from = parsed.searchParams.get('from')!, to = parsed.searchParams.get('to')!
      const range: string[] = []
      for (let target = from; target <= to; target = addDays(target, 1)) range.push(target)
      const days = range.map(target => ({ date: target, members: [
        { ...members[0], source: overrides.has(target) ? 'OVERRIDE' : 'WEEKLY', slots: baseline(target) },
        { ...members[1], source: 'WEEKLY', slots: target === date ? options.otherSlots || [{ startMinute: 1140, endMinute: 1260 }] : [] },
      ] }))
      if (path.endsWith('/common-availability')) {
        if (failures.has('common') || (refreshFail && afterSave)) return json({}, 503)
        return json({ groupId: 1, days: (options.shuffled ? [...days].reverse() : days).map(day => ({
          date: day.date, totalMembers: 2, timeSlots: Array.from({ length: 48 }, (_, row) => {
            const ids = day.members.filter(member => slotsToCells(member.slots)[row]).map(member => member.memberId)
            return { startMinute: row * 30, endMinute: (row + 1) * 30, availableCount: ids.length, availableMemberIds: ids, allAvailable: ids.length === 2 }
          }),
        })) })
      }
      if (failures.has('availability')) return json({}, 503)
      return json({ groupId: 1, days: options.shuffled ? [...days].reverse() : days })
    }
    if (failures.has('details')) return json({}, 503)
    return json({ groupId: 1, name: '편집 테스트 파티', memberCount: 2, description: '', createdAt: '' })
  })
  vi.stubGlobal('fetch', fetch)
  writeSessions([{ groupId: 1, name: '편집 테스트 파티', token: 'A'.repeat(43), revision: 'edit' }])
  const client = new QueryClient({ defaultOptions: { queries: { retry: false }, mutations: { retry: false } } })
  const router = createMemoryRouter(routes, { initialEntries: ['/groups/1/calendar'] })
  render(<QueryClientProvider client={client}><AuthProvider><RouterProvider router={router} /></AuthProvider></QueryClientProvider>)
  const writes = () => fetch.mock.calls.filter(([, init]) => ['PATCH', 'PUT', 'DELETE'].includes(init?.method || ''))
  return { date, dates, fetch, writes, overrides, client, router, failures, recover: () => { fail = false; refreshFail = false; failures.clear() } }
}
const dayButton = (date: string) => screen.getByRole('button', { name: new RegExp('^' + date + ' 최대') })
const hour = (clock: string) => screen.getByRole('checkbox', { name: new RegExp('^' + clock) })
async function select(date: string) {
  await screen.findByRole('region', { name: '월간 캘린더' })
  await waitFor(() => expect(dayButton(date)).toBeEnabled())
  await userEvent.click(dayButton(date))
}
describe('월간 캘린더 조회와 시간 선택', () => {
  it('가능 인원 조회 실패를 0명으로 표시하지 않고 재시도 후 정상 집계를 표시한다', async () => {
    const { date, recover } = setup({ initialCommonFailure: true })
    const unavailable = await screen.findByRole('button', { name: new RegExp('^' + date + ' 가능 인원 조회 불가') })
    expect(unavailable).toBeDisabled()
    expect(unavailable).not.toHaveTextContent('0/0')
    recover()
    await userEvent.click(screen.getByRole('button', { name: '다시 시도' }))
    expect(await screen.findByRole('button', { name: new RegExp('^' + date + ' 최대 2/2명') })).toBeEnabled()
    expect(screen.getAllByRole('button', { name: /최대 0\/2명/ }).length).toBeGreaterThan(0)
  })
  it('최초에는 상세 패널의 상단·버튼을 유지하고 날짜별 목록은 선택 후 표시한다', async () => {
    const { date } = setup()
    await waitFor(() => expect(dayButton(date)).toBeEnabled())
    const panel = screen.getByRole('region', { name: '날짜 상세' })
    expect(within(panel).getByText('날짜를 선택해 주세요')).toBeInTheDocument()
    expect(within(panel).queryByText('이번 달 최대 동시 가능')).not.toBeInTheDocument()
    expect(screen.queryByText('이번 달 모이기 좋은 날짜')).not.toBeInTheDocument()
    expect(within(panel).getByRole('region', { name: '시간대별 멤버 목록' })).toBeEmptyDOMElement()
    expect(within(panel).getByRole('button', { name: '이 날짜 내 일정 수정' })).toBeDisabled()
    expect(screen.queryAllByRole('checkbox')).toHaveLength(0)
  })
  it('시간을 선택하면 일정 수정 및 모임 투표가 활성화되고 가장 이른 시작 시간이 입력된다',async()=>{
    const {date}=setup()
    await select(date)
    const button=screen.getByRole('button',{name:'모임 투표'})
    expect(button).toBeDisabled()
    await userEvent.click(hour('20:00~21:00'))
    await userEvent.click(hour('18:00~19:00'))
    expect(button).toBeEnabled()
    await userEvent.click(button)
    const dialog=await screen.findByRole('dialog',{name:'모임 투표 만들기'})
    expect(within(dialog).getByLabelText('시')).toHaveValue('18')
    expect(dialog).toHaveTextContent(date)
  })
  it('닫은 이전 모임 작성창의 성공 응답이 새 작성창을 닫지 않는다',async()=>{
    let resolve!: (response:Response)=>void
    const recruitmentResponse=new Promise<Response>(r=>{resolve=r})
    const {date,fetch,client}=setup({recruitmentResponse})
    await select(date)
    await userEvent.click(hour('19:00~20:00'))
    await userEvent.click(screen.getByRole('button',{name:'모임 투표'}))
    const old=await screen.findByRole('dialog',{name:'모임 투표 만들기'})
    await userEvent.type(within(old).getByPlaceholderText('예: 토요일 저녁 게임 모임'),'이전 모임')
    const targetDate = addDays(seoulToday(),2)
    await within(old).findByRole('button',{name:'이전 달'})
    if (!within(old).queryByRole('button',{name:targetDate})) await userEvent.click(within(old).getByRole('button',{name:'다음 달'}))
    await userEvent.click(await within(old).findByRole('button',{name:targetDate}))
    await userEvent.click(within(old).getByRole('button',{name:'모임 모집 시작'}))
    await waitFor(()=>expect(fetch.mock.calls.some(([url,init])=>url.endsWith('/recruitments')&&init?.method==='POST')).toBe(true))
    vi.spyOn(window,'confirm').mockReturnValue(true)
    await userEvent.click(within(old).getByRole('button',{name:'닫기'}))
    expect(screen.queryByRole('dialog',{name:'모임 투표 만들기'})).not.toBeInTheDocument()
    await userEvent.click(screen.getByRole('button',{name:'모임 투표'}))
    const next=await screen.findByRole('dialog',{name:'모임 투표 만들기'})
    const field=within(next).getByPlaceholderText('예: 토요일 저녁 게임 모임')
    await userEvent.type(field,'새 작성 내용')
    await act(async()=>resolve(new Response(JSON.stringify({recruitmentId:55}),{status:201})))
    await waitFor(()=>expect(client.isMutating()).toBe(0))
    expect(next).toBeInTheDocument()
    expect(field).toHaveValue('새 작성 내용')
    expect(fetch.mock.calls.filter(([url])=>url.includes('/recruitments/calendar')).length).toBeGreaterThan(1)
  })
  it('선택 날짜의 1시간 전체 인원과 실제 닉네임·본인 표시를 제공한다', async () => {
    const { date } = setup()
    await select(date)
    expect(hour('19:00~20:00')).toHaveTextContent('2/2명')
    expect(hour('19:00~20:00')).toHaveTextContent('나 (나), 다른멤버')
    expect(dayButton(date)).toHaveAttribute('aria-pressed', 'true')
    const panel=screen.getByRole('region',{name:'날짜 상세'})
    expect(within(panel).queryByText('최대 동시 가능')).not.toBeInTheDocument()
    expect(within(panel).queryByText('추천 시간')).not.toBeInTheDocument()
    expect(within(panel).getByText('예정된 모임이 없습니다.')).toBeInTheDocument()
  })
  it('반시간만 가능한 멤버는 1시간 전체 인원과 닉네임 목록에서 제외한다', async () => {
    const { date } = setup({ override: [{ startMinute: 1140, endMinute: 1170 }] })
    await select(date)
    expect(hour('19:00~20:00')).toHaveTextContent('1/2명')
    expect(hour('19:00~20:00')).not.toHaveTextContent('나 (나)')
    expect(hour('19:00~20:00')).toHaveTextContent('다른멤버')
  })
  it('서로 다른 두 멤버의 반시간을 더해 한 시간 가능으로 집계하지 않는다', async () => {
    const { date } = setup({ override: [{ startMinute: 1140, endMinute: 1170 }], otherSlots: [{ startMinute: 1170, endMinute: 1200 }] })
    await select(date)
    expect(hour('19:00~20:00')).toHaveTextContent('0/2명')
    expect(dayButton(date)).toHaveAccessibleName(new RegExp('최대 0/2명'))
  })
  it('빈 예외는 반복 일정으로 대체되지 않는다', async () => {
    const { date } = setup({ override: [] })
    await select(date)
    expect(screen.getByText('예외 일정 적용')).toBeInTheDocument()
    expect(hour('19:00~20:00')).not.toHaveTextContent('나 (나)')
  })
  it('24시간 모두 표시하며 18시 위치로 내부 스크롤을 시작한다', async () => {
    vi.spyOn(HTMLElement.prototype, 'offsetTop', 'get').mockImplementation(function (this: HTMLElement) { return Number(this.dataset.hour || 0) * 56 })
    const { date } = setup()
    await select(date)
    expect(screen.getAllByRole('checkbox')).toHaveLength(24)
    expect(hour('00:00~01:00')).toBeInTheDocument()
    expect(hour('23:00~24:00')).toBeInTheDocument()
    expect(screen.getByRole('region', { name: '시간대별 멤버 목록' }).scrollTop).toBe(18 * 56)
  })
  it('모바일에서도 미선택 패널과 공통 5탭을 유지한다', async () => {
    const { date } = setup({ mobile: true })
    await waitFor(() => expect(dayButton(date)).toBeEnabled())
    expect(screen.getByRole('region', { name: '날짜 상세' })).toBeInTheDocument()
    expect(screen.getByRole('region', { name: '시간대별 멤버 목록' })).toBeEmptyDOMElement()
    expect(within(screen.getByRole('navigation', { name: '모바일 파티 메뉴' })).getAllByRole('link')).toHaveLength(5)
  })
  it('월간 조회를 31일 이하로 분할하고 날짜를 중복 없이 표시한다', async () => {
    const { date, fetch, dates } = setup()
    await waitFor(() => expect(dayButton(date)).toBeEnabled())
    const requests = fetch.mock.calls.filter(([url]) => url.includes('/common-availability?'))
    for (const [url] of requests) {
      const params = new URL(url, 'https://test.invalid').searchParams
      expect((Date.parse(params.get('to')!) - Date.parse(params.get('from')!)) / 86400000).toBeLessThanOrEqual(30)
    }
    expect(document.querySelectorAll('.month-date')).toHaveLength(dates.length)
    expect(Array.from(document.querySelectorAll('.month-weekdays span')).map(el=>el.textContent)).toEqual(['일','월','화','수','목','금','토'])
    expect(document.querySelector('.month-date:first-child .date-number')).toHaveClass('calendar-sunday')
    expect(document.querySelector('.month-date:nth-child(7) .date-number')).toHaveClass('calendar-saturday')
  })
  it('서버 배열 순서에 관계없이 날짜별 인원을 표시한다', async () => {
    const { date } = setup({ shuffled: true })
    await select(date)
    expect(hour('19:00~20:00')).toHaveTextContent('2/2명')
  })
})
describe('월간 버튼 PATCH 저장', () => {
  it('달 이동과 오늘 복귀는 미저장 선택을 초기화하며 저장 요청을 만들지 않는다', async () => {
    const { date, writes } = setup()
    await select(date); await userEvent.click(hour('22:00~23:00'))
    await userEvent.click(screen.getByRole('button', { name: '다음 달' }))
    const next = moveMonth(monthStart(seoulToday()), 1)
    await screen.findByRole('heading', { name: `${Number(next.slice(0, 4))}년 ${Number(next.slice(5, 7))}월` })
    expect(screen.getByRole('region', { name: '시간대별 멤버 목록' })).toBeEmptyDOMElement()
    await waitFor(() => expect(screen.getByRole('button', { name: '오늘' })).toBeEnabled())
    await userEvent.click(screen.getByRole('button', { name: '오늘' }))
    await waitFor(() => expect(dayButton(date)).toBeEnabled())
    expect(screen.getByRole('region', { name: '시간대별 멤버 목록' })).toBeEmptyDOMElement()
    expect(writes()).toHaveLength(0)
  })
  it('키보드 Space 선택도 서버 호출 없이 로컬 체크만 바꾼다', async () => {
    const { date, writes } = setup()
    await select(date); hour('22:00~23:00').focus()
    await userEvent.keyboard(' ')
    expect(hour('22:00~23:00')).toHaveAttribute('aria-checked', 'true')
    expect(writes()).toHaveLength(0)
  })
  it('복수 시간 선택만으로는 800ms가 지나도 저장하지 않는다', async () => {
    const { date, writes } = setup()
    await select(date)
    await userEvent.click(hour('19:00~20:00')); await userEvent.click(hour('22:00~23:00'))
    await act(async () => { await new Promise(resolve => setTimeout(resolve, 900)) })
    expect(writes()).toHaveLength(0)
  })
  it('버튼은 선택한 시간만 정렬된 hours로 PATCH하며 PUT하지 않는다', async () => {
    const { date, writes } = setup()
    await select(date)
    await userEvent.click(hour('22:00~23:00')); await userEvent.click(hour('18:00~19:00'))
    await userEvent.click(screen.getByRole('button', { name: '이 날짜 내 일정 수정' }))
    await waitFor(() => expect(writes()).toHaveLength(1))
    expect(writes()[0][0]).toBe('/api/members/me/availability-overrides/' + date + '/available-hours')
    expect(writes()[0][1]!.method).toBe('PATCH')
    expect(JSON.parse(writes()[0][1]!.body as string)).toEqual({ hours: [18, 22] })
  })
  it('저장 후 인원·닉네임·히트맵을 재조회하고 선택을 해제한다', async () => {
    const { date, overrides } = setup()
    await select(date)
    await userEvent.click(hour('20:00~21:00'))
    expect(hour('20:00~21:00')).toHaveTextContent('1/2명')
    await userEvent.click(screen.getByRole('button', { name: '이 날짜 내 일정 수정' }))
    await waitFor(() => expect(hour('20:00~21:00')).toHaveTextContent('2/2명'))
    expect(hour('20:00~21:00')).toHaveAttribute('aria-checked', 'false')
    expect(overrides.get(date)).toEqual([{ startMinute: 570, endMinute: 600 }, { startMinute: 1140, endMinute: 1260 }])
  })
  it('저장 실패 시 선택과 기존 30분 일정을 유지하고 같은 선택으로 재시도한다', async () => {
    const { date, writes, overrides } = setup({ fail: true, override: [{ startMinute: 1170, endMinute: 1230 }] })
    await select(date); await userEvent.click(hour('22:00~23:00'))
    await userEvent.click(screen.getByRole('button', { name: '이 날짜 내 일정 수정' }))
    await screen.findByRole('alert')
    expect(hour('22:00~23:00')).toHaveAttribute('aria-checked', 'true')
    expect(overrides.get(date)).toEqual([{ startMinute: 1170, endMinute: 1230 }])
    await userEvent.click(screen.getByRole('button', { name: '다시 시도' }))
    await screen.findByText('선택한 시간을 가능한 시간으로 저장했습니다.')
    expect(writes()).toHaveLength(2)
    expect(overrides.get(date)).toEqual([{ startMinute: 1170, endMinute: 1230 }, { startMinute: 1320, endMinute: 1380 }])
  })
  it('날짜 이동은 저장하지 않으며 이전 선택 강조를 새 날짜에 옮기지 않는다', async () => {
    const { date, writes } = setup()
    await select(date); await userEvent.click(hour('22:00~23:00'))
    await userEvent.click(dayButton(addDays(date, 1)))
    expect(hour('22:00~23:00')).toHaveAttribute('aria-checked', 'false')
    expect(writes()).toHaveLength(0)
  })
  it('선택을 모두 해제하면 저장 버튼을 비활성화하고 요청하지 않는다', async () => {
    const { date, writes } = setup()
    await select(date); await userEvent.click(hour('22:00~23:00')); await userEvent.click(hour('22:00~23:00'))
    expect(screen.getByRole('button', { name: '이 날짜 내 일정 수정' })).toBeDisabled()
    expect(writes()).toHaveLength(0)
  })
  it('저장 중 중복 클릭과 날짜 이동을 차단한다', async () => {
    let release!: () => void
    const { date, writes } = setup({ deferred: new Promise<void>(resolve => { release = resolve }) })
    await select(date); await userEvent.click(hour('22:00~23:00'))
    const button = screen.getByRole('button', { name: '이 날짜 내 일정 수정' })
    fireEvent.click(button); fireEvent.click(button)
    await waitFor(() => expect(writes()).toHaveLength(1))
    expect(dayButton(date)).toBeDisabled()
    expect(hour('22:00~23:00')).toBeDisabled()
    await act(async () => { release() })
    await screen.findByText('선택한 시간을 가능한 시간으로 저장했습니다.')
  })
  it('PATCH 성공 뒤 조회 실패는 저장 성공으로 구분하고 GET만 재시도한다', async () => {
    const { date, writes, recover } = setup({ refreshFail: true })
    await select(date); await userEvent.click(hour('22:00~23:00'))
    await userEvent.click(screen.getByRole('button', { name: '이 날짜 내 일정 수정' }))
    await screen.findByText('일정은 저장되었습니다. 최신 인원 정보를 다시 불러와 주세요.')
    expect(writes()).toHaveLength(1)
    recover(); await userEvent.click(screen.getByRole('button', { name: '다시 시도' }))
    await waitFor(() => expect(screen.queryByRole('alert')).not.toBeInTheDocument())
    expect(writes()).toHaveLength(1)
  })
  it.each(['me', 'members', 'details', 'availability', 'common'])('%s 재조회 실패에도 선택을 잃지 않는다', async part => {
    const { date, client, failures } = setup()
    await select(date); await userEvent.click(hour('22:00~23:00'))
    failures.add(part)
    await act(async () => { await client.refetchQueries({ queryKey: ['group', 1] }) })
    expect(hour('22:00~23:00')).toHaveAttribute('aria-checked', 'true')
  })
  it('다른 메뉴로 이동해도 미저장 선택을 자동 저장하지 않는다', async () => {
    const { date, writes, router } = setup()
    await select(date); await userEvent.click(hour('22:00~23:00'))
    const desktop = within(screen.getByRole('navigation', { name: '파티 메뉴' }))
    expect(desktop.getByRole('heading', { name: '파티 관리' })).toBeInTheDocument()
    expect(desktop.queryByRole('link', { name: '파티 관리' })).not.toBeInTheDocument()
    await userEvent.click(desktop.getByRole('link', { name: '멤버 관리' }))
    expect(router.state.location.pathname).toBe('/groups/1/members')
    expect(writes()).toHaveLength(0)
  })
})
