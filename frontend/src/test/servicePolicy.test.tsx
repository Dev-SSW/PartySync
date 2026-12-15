import { act, render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { createMemoryRouter, MemoryRouter, RouterProvider, Link, Outlet } from 'react-router-dom'
import { PolicyDocument, PolicyModalLink, ServiceInfo } from '../pages/ServicePages'
import { UnsavedNavigationGuard } from '../hooks/useUnsaved'

describe('정식 개인정보 정책 표기', () => {
  it('시행 버전과 개인정보처리자를 명시하고 실제 수집 항목을 안내한다', () => {
    render(<MemoryRouter initialEntries={['/legal/privacy']}><PolicyDocument kind="privacy" /></MemoryRouter>)
    expect(screen.getByRole('heading', { name: '개인정보 처리방침' })).toBeInTheDocument()
    expect(screen.getByText(/버전 v1\.0 · 시행일 2026년 12월 10일/)).toBeInTheDocument()
    expect(screen.getByText(/개인정보처리자 및 개인정보 보호책임자는 PartySync를 개인 운영하는 송승우입니다/)).toBeInTheDocument()
    expect(screen.getByText(/세션 토큰 해시와 복구 코드 해시/)).toBeInTheDocument()
    expect(screen.getByRole('link', { name: 'Google 개인정보 처리방침' })).toHaveAttribute('href', 'https://policies.google.com/privacy')
    expect(screen.getByText(/직접 입력한 개인정보가 자동으로 제거되는 것은 아닙니다/)).toBeInTheDocument()
    expect(screen.getByRole('link',{name:'개인정보 정정·삭제 요청'})).toHaveAttribute('href','/support/new?kind=privacy')
    expect(screen.getByText(/접수일부터 10일 이내/)).toBeInTheDocument()
  })

  it('주크박스 사용과 YouTube 약관의 관계를 안내한다', () => {
    render(<MemoryRouter initialEntries={['/legal/terms']}><PolicyDocument kind="terms" /></MemoryRouter>)
    expect(screen.getByRole('link', { name: 'YouTube 이용약관' })).toHaveAttribute('href', 'https://www.youtube.com/t/terms')
  })

  it('서비스 정보에서 개인정보 요청 경로를 안내한다', () => {
    render(<MemoryRouter initialEntries={['/service-info']}><ServiceInfo /></MemoryRouter>)
    expect(screen.getByText(/개인정보 정정·삭제 요청은 서비스 내 문의 또는 운영자 이메일로 접수할 수 있습니다/)).toBeInTheDocument()
  })
})

it('회원가입 약관을 같은 탭의 모달로 열고 닫아도 입력값이 유지된다',async()=>{
  const user=(await import('@testing-library/user-event')).default.setup()
  render(<MemoryRouter><label>가입 ID<input aria-label="가입 ID"/></label>
    <PolicyModalLink kind="terms">서비스 이용약관</PolicyModalLink></MemoryRouter>)
  await user.type(screen.getByRole('textbox',{name:'가입 ID'}),'partysync-user')
  await user.click(screen.getByRole('button',{name:'서비스 이용약관'}))
  expect(screen.getByRole('dialog',{name:'서비스 이용약관'})).toBeInTheDocument()
  expect(screen.getByText(/가입과 이용 대상/)).toBeInTheDocument()
  await user.click(screen.getByRole('button',{name:'확인하고 돌아가기'}))
  expect(screen.queryByRole('dialog',{name:'서비스 이용약관'})).not.toBeInTheDocument()
  expect(screen.getByRole('textbox',{name:'가입 ID'})).toHaveValue('partysync-user')
})

it('Android 설치형 PWA의 약관 모달은 시스템 뒤로 가기로 닫히고 가입 입력을 보존한다',async()=>{
  vi.spyOn(navigator,'userAgent','get').mockReturnValue('Mozilla/5.0 (Linux; Android 14) Chrome/144')
  vi.stubGlobal('matchMedia',(query:string)=>({matches:query==='(display-mode: standalone)'}))
  const router=createMemoryRouter([{path:'/register',element:<>
    <label>가입 ID<input aria-label="가입 ID"/></label>
    <PolicyModalLink kind="terms">서비스 이용약관</PolicyModalLink>
    <PolicyModalLink kind="privacy">개인정보 처리방침</PolicyModalLink>
  </>}],{initialEntries:['/register?returnTo=%2Fjoin%2Finvite']})
  const user=(await import('@testing-library/user-event')).default.setup()
  render(<RouterProvider router={router}/>)
  await user.type(screen.getByRole('textbox',{name:'가입 ID'}),'saved-user')
  await user.click(screen.getByRole('button',{name:'서비스 이용약관'}))
  expect(router.state.location.search).toContain('policy=terms')
  expect(screen.getByRole('dialog',{name:'서비스 이용약관'})).toBeInTheDocument()
  await act(async()=>{await router.navigate(-1)})
  await waitFor(()=>expect(screen.queryByRole('dialog',{name:'서비스 이용약관'})).not.toBeInTheDocument())
  expect(router.state.location.search).toBe('?returnTo=%2Fjoin%2Finvite')
  expect(screen.getByRole('textbox',{name:'가입 ID'})).toHaveValue('saved-user')
  await user.click(screen.getByRole('button',{name:'개인정보 처리방침'}))
  await user.click(screen.getByRole('button',{name:'확인하고 돌아가기'}))
  expect(router.state.location.search).toBe('?returnTo=%2Fjoin%2Finvite')
})

it('Android 설치형 PWA는 이미 방문 기록이 있는 회원가입 화면에서도 정책 모달을 PUSH로 열고 뒤로가기로 닫는다',async()=>{
  vi.spyOn(navigator,'userAgent','get').mockReturnValue('Android Chrome/144')
  vi.stubGlobal('matchMedia',(query:string)=>({matches:query==='(display-mode: standalone)'}))
  window.history.replaceState({idx:1},'')
  try {
    const router=createMemoryRouter([
      {path:'/login',element:<div>로그인</div>},
      {path:'/register',element:<><UnsavedNavigationGuard/>
        <label>가입 ID<input aria-label="가입 ID"/></label>
        <PolicyModalLink kind="terms">서비스 이용약관</PolicyModalLink>
      </>},
    ],{initialEntries:['/login','/register'],initialIndex:1})
    render(<RouterProvider router={router}/>)
    await userEvent.type(screen.getByRole('textbox',{name:'가입 ID'}),'kept-draft')
    await userEvent.click(screen.getByRole('button',{name:'서비스 이용약관'}))
    expect(router.state.historyAction).toBe('PUSH')
    expect(router.state.location.pathname).toBe('/register')
    expect(router.state.location.search).toContain('policy=terms')
    await act(async()=>{await router.navigate(-1)})
    await waitFor(()=>expect(screen.queryByRole('dialog',{name:'서비스 이용약관'})).not.toBeInTheDocument())
    expect(router.state.location.pathname).toBe('/register')
    expect(screen.getByRole('textbox',{name:'가입 ID'})).toHaveValue('kept-draft')
  } finally {
    window.history.replaceState(null,'')
  }
})

it('Android 설치형 PWA는 로그인에서 연 독립 정책 페이지를 뒤로가기로 로그인에 복귀시킨다', async()=>{
  vi.spyOn(navigator,'userAgent','get').mockReturnValue('Android Chrome/144')
  vi.stubGlobal('matchMedia',(query:string)=>({matches:query==='(display-mode: standalone)'}))
  window.history.replaceState({idx:1},'')
  try {
    const router=createMemoryRouter([{
      element:<><UnsavedNavigationGuard/><Outlet/></>,
      children:[
        {path:'/',element:<p>홈</p>},
        {path:'/login',element:<Link to="/legal/terms">약관 보기</Link>},
        {path:'/legal/terms',element:<><p>이용약관 내용</p><Link to="/legal/privacy">개인정보</Link></>},
        {path:'/legal/privacy',element:<p>개인정보 내용</p>},
      ],
    }],{initialEntries:['/','/login'],initialIndex:1})
    render(<RouterProvider router={router}/>)
    await userEvent.click(screen.getByRole('link',{name:'약관 보기'}))
    await waitFor(()=>expect(router.state.location.pathname).toBe('/legal/terms'))
    expect(router.state.historyAction).toBe('PUSH')
    window.history.replaceState({idx:2},'')
    await userEvent.click(screen.getByRole('link',{name:'개인정보'}))
    await waitFor(()=>expect(router.state.location.pathname).toBe('/legal/privacy'))
    expect(router.state.historyAction).toBe('REPLACE')
    await act(async()=>{await router.navigate(-1)})
    expect(router.state.location.pathname).toBe('/login')
    await act(async()=>{await router.navigate(-1)})
    expect(router.state.location.pathname).toBe('/')
  } finally {
    window.history.replaceState(null,'')
  }
})

describe('운영 정책 문서 모바일 목차 UI/UX', () => {
  it.each([
    ['privacy',10],
    ['terms',10],
    ['community',7],
  ] as const)('%s 정책의 모바일 접이식 목차와 PC 목차는 같은 본문 항목을 가리킨다', async (kind,count) => {
    render(<MemoryRouter initialEntries={['/legal/'+kind]}><PolicyDocument kind={kind}/></MemoryRouter>)
    const toc = document.querySelector('details.policy-mobile-toc') as HTMLDetailsElement
    expect(toc).toBeInTheDocument()
    expect(toc).not.toHaveAttribute('open')
    expect(within(toc).getByText('전체 '+count+'개 항목')).toBeInTheDocument()
    await userEvent.click(within(toc).getByText('목차'))
    expect(toc).toHaveAttribute('open')
    const mobileLinks=within(toc).getAllByRole('link')
    const desktopLinks=within(screen.getByRole('navigation',{name:'목차'})).getAllByRole('link')
    expect(mobileLinks).toHaveLength(count)
    expect(desktopLinks).toHaveLength(count)
    expect(document.querySelectorAll('.policy-body section')).toHaveLength(count)
    mobileLinks.forEach((link,i)=>{
      expect(link).toHaveAttribute('href','#policy-'+i)
      expect(desktopLinks[i]).toHaveAttribute('href','#policy-'+i)
    })
    await userEvent.click(mobileLinks[0])
    expect(toc).not.toHaveAttribute('open')
    expect(document.getElementById('policy-0')).toBeInTheDocument()
  })
  it('모바일 정책 종류 축약 문구를 써도 접근성 이름과 파티 문맥을 유지한다',()=>{
    render(<MemoryRouter initialEntries={['/legal/privacy?groupId=3']}><PolicyDocument kind="privacy"/></MemoryRouter>)
    const nav=screen.getByRole('navigation',{name:'정책 종류'})
    const links=within(nav).getAllByRole('link')
    expect(links).toHaveLength(3)
    expect(links[0]).toHaveAttribute('aria-current','page')
    expect(links[0]).toHaveAttribute('aria-label','개인정보 처리방침')
    expect(links[1]).toHaveAttribute('href','/legal/terms?groupId=3')
    expect(links[2]).toHaveAttribute('href','/legal/community?groupId=3')
    expect(screen.getByText('버전 v1.0 · 시행일 2026년 12월 10일')).toBeInTheDocument()
    expect(screen.getByRole('link',{name:'개인정보 정정·삭제 요청'})).toHaveAttribute('href','/support/new?groupId=3&kind=privacy')
  })
})
