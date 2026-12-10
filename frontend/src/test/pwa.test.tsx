import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { render, screen, fireEvent, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { HeaderInstall } from '../components/HeaderInstall'
import { InstallHint } from '../components/InstallHint'
import { installPrompt, type InstallEvent } from '../features/pwa/installPrompt'

beforeEach(() => {
  const event = new Event('beforeinstallprompt', { cancelable: true }) as InstallEvent
  fireEvent(window, event)
  installPrompt.consume(event)
})
const chrome = () => {
  vi.spyOn(navigator, 'userAgent', 'get').mockReturnValue('Mozilla/5.0 (Linux; Android 14) AppleWebKit/537.36 Chrome/144.0.0.0 Mobile Safari/537.36')
  vi.stubGlobal('isSecureContext', true)
}
const available = (prompt = vi.fn().mockResolvedValue(undefined)) => {
  const event = new Event('beforeinstallprompt', { cancelable: true }) as InstallEvent
  Object.assign(event, { prompt, userChoice: Promise.resolve({ outcome: 'dismissed' }) })
  fireEvent(window, event)
  return event
}

it('Manifest과 PNG 아이콘 크기가 설치 요구사항과 일치한다', () => {
  const manifest = JSON.parse(readFileSync(resolve('public/manifest.webmanifest'), 'utf8'))
  expect(manifest).toMatchObject({ id: '/', name: 'PartySync', short_name: 'PartySync', display: 'standalone', start_url: '/launch', scope: '/' })
  for (const icon of manifest.icons) {
    const png = readFileSync(resolve(`public${new URL(icon.src, 'https://partysync.test').pathname}`))
    expect(`${png.readUInt32BE(16)}x${png.readUInt32BE(20)}`).toBe(icon.sizes)
  }
  expect(manifest.icons.some((icon: { purpose: string }) => icon.purpose === 'maskable')).toBe(true)
})
it('설치 가능 이벤트가 있을 때만 설치 버튼을 표시한다', () => {
  render(<InstallHint />)
  expect(screen.queryByRole('button', { name: 'PartySync 설치' })).not.toBeInTheDocument()
  const event = new Event('beforeinstallprompt', { cancelable: true })
  Object.assign(event, { prompt: vi.fn(), userChoice: Promise.resolve({ outcome: 'dismissed' }) })
  fireEvent(window, event)
  expect(screen.getByRole('button', { name: 'PartySync 설치' })).toBeInTheDocument()
  expect(event.defaultPrevented).toBe(true)
})
it('Chrome에서 설치 이벤트가 없어도 설치 안내 진입점을 유지한다', async () => {
  chrome()
  render(<InstallHint />)
  expect(screen.queryByRole('button', { name: 'PartySync 설치' })).not.toBeInTheDocument()
  const guide = screen.getByText('앱 설치 안내')
  expect(guide.closest('details')).not.toHaveAttribute('open')
  await userEvent.click(guide)
  expect(guide.closest('details')).toHaveAttribute('open')
  expect(screen.getByText(/브라우저 메뉴에서 앱 설치/)).toBeVisible()
})
it('화면이 표시되기 전에 도착한 설치 이벤트도 재사용한다', () => {
  available()
  render(<InstallHint />)
  expect(screen.getByRole('button', { name: 'PartySync 설치' })).toBeInTheDocument()
})
it('설치를 취소해도 안내는 남고 같은 이벤트로 설치 창을 반복 호출하지 않는다', async () => {
  chrome()
  const event = available()
  render(<InstallHint />)
  await userEvent.click(screen.getByRole('button', { name: 'PartySync 설치' }))
  await screen.findByText('앱 설치 안내')
  expect(event.prompt).toHaveBeenCalledOnce()
  expect(screen.queryByRole('button', { name: 'PartySync 설치' })).not.toBeInTheDocument()
})
it('설치 창 호출 오류는 안내로 처리한다', async () => {
  chrome()
  available(vi.fn().mockRejectedValue(new Error('Unavailable')))
  render(<InstallHint />)
  await userEvent.click(screen.getByRole('button', { name: 'PartySync 설치' }))
  await waitFor(() => expect(screen.getByRole('status')).toHaveTextContent('설치 창을 열지 못했습니다'))
  expect(screen.getByText('앱 설치 안내')).toBeInTheDocument()
})
it('iPhone Safari는 설치 버튼 대신 공유 메뉴 안내를 제공한다', async () => {
  vi.spyOn(navigator, 'userAgent', 'get').mockReturnValue('Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 Version/18.0 Mobile/15E148 Safari/604.1')
  render(<InstallHint />)
  await userEvent.click(screen.getByText('앱 설치 안내'))
  expect(screen.getByText(/Safari 공유 메뉴/)).toBeVisible()
})
it('카카오톡에서는 파티 참여 후 계정 목록으로 외부 브라우저를 열고 설치를 안내한다', () => {
  vi.spyOn(navigator, 'userAgent', 'get').mockReturnValue('Mozilla/5.0 (Linux; Android 14) Chrome/144.0 Mobile Safari/537.36 KAKAOTALK')
  render(<InstallHint path="/groups/123" />)
  expect(screen.getByText(/카카오톡 메뉴에서 외부 브라우저/)).toBeInTheDocument()
  expect(screen.queryByText('앱 설치 안내')).not.toBeInTheDocument()
  expect(screen.getByRole('link', { name: '앱 설치하러 외부 브라우저 열기' })).toHaveAttribute('href', `kakaotalk://web/openExternal?url=${encodeURIComponent(`${window.location.origin}/account/groups`)}`)
  expect(screen.getByText(/카카오톡 안에서는 설치창이 나타나지 않을 수 있습니다/)).toBeInTheDocument()
})
it('카카오톡 초대 화면에서는 초대 코드만 유지하고 인증 정보나 쿼리는 전달하지 않는다', async () => {
  vi.spyOn(navigator, 'userAgent', 'get').mockReturnValue('iPhone KAKAOTALK')
  render(<InstallHint path="/join/invitation" />)
  expect(screen.getByRole('button', { name: '초대 링크 복사' })).toBeVisible()
  expect(screen.getByRole('link', { name: '외부 브라우저에서 초대 링크 열기' })).toHaveAttribute('href', `kakaotalk://web/openExternal?url=${encodeURIComponent(`${window.location.origin}/join/invitation`)}`)
  await userEvent.click(screen.getByText('열리지 않을 때'))
  expect(screen.getByLabelText('외부 브라우저에서 열 주소')).toHaveValue(`${window.location.origin}/join/invitation`)
  expect(screen.getByText(/초대 링크는 그대로 유지됩니다/)).toBeVisible()
  expect(screen.getByText(/회원·비회원 모두 초대 링크를 이용해 참여/)).toBeVisible()
  expect(screen.queryByText(/먼저 계정을 만들고/)).not.toBeInTheDocument()
})
it('카카오톡에서 링크 복사가 차단되어도 주소를 직접 복사할 수 있다', async () => {
  vi.spyOn(navigator, 'userAgent', 'get').mockReturnValue('KAKAOTALK')
  const user = userEvent.setup()
  vi.spyOn(navigator.clipboard, 'writeText').mockRejectedValue(new Error('Denied'))
  render(<InstallHint path="/groups/1" />)
  await user.click(screen.getByRole('button', { name: '설치 링크 복사' }))
  expect(await screen.findByRole('status')).toHaveTextContent('직접 복사')
  await user.click(screen.getByText('열리지 않을 때'))
  expect(screen.getByLabelText('외부 브라우저에서 열 주소')).toBeVisible()
})
it('설치된 앱 또는 설치 완료 후에는 설치 안내를 숨긴다', () => {
  chrome()
  vi.stubGlobal('matchMedia', () => ({ matches: true }))
  const { rerender } = render(<InstallHint />)
  expect(screen.queryByText('앱 설치 안내')).not.toBeInTheDocument()
  vi.stubGlobal('matchMedia', () => ({ matches: false }))
  available()
  rerender(<InstallHint />)
  expect(screen.getByRole('button', { name: 'PartySync 설치' })).toBeInTheDocument()
  fireEvent(window, new Event('appinstalled'))
  expect(screen.queryByRole('button', { name: 'PartySync 설치' })).not.toBeInTheDocument()
  expect(screen.queryByText('앱 설치 안내')).not.toBeInTheDocument()
})
it('비보안 환경과 지원하지 않는 브라우저에는 설치를 권하지 않는다', () => {
  chrome()
  vi.stubGlobal('isSecureContext', false)
  const { rerender } = render(<InstallHint />)
  expect(screen.queryByText('앱 설치 안내')).not.toBeInTheDocument()
  vi.stubGlobal('isSecureContext', true)
  vi.spyOn(navigator, 'userAgent', 'get').mockReturnValue('Mozilla/5.0 Firefox/144.0')
  rerender(<InstallHint />)
  expect(screen.queryByText('앱 설치 안내')).not.toBeInTheDocument()
})

it('카카오톡 로그인·회원가입 화면에서도 원래 초대 링크를 외부 브라우저로 전달한다', () => {
  vi.spyOn(navigator, 'userAgent', 'get').mockReturnValue('KAKAOTALK Android')
  vi.stubGlobal('isSecureContext', true)
  render(<InstallHint path="/register" returnTo="/join/Invitation_Code?nickname=hello" />)
  const target=screen.getByRole('link', {name:'외부 브라우저에서 초대 링크 열기'}).getAttribute('href')!
  expect(decodeURIComponent(target)).toContain('/join/Invitation_Code')
  expect(target).not.toContain('accountAccessToken')
})

it('승인 아이콘의 Apple·favicon 참조가 실제 파일 크기와 일치한다', () => {
  const html = readFileSync(resolve('index.html'), 'utf8')
  for (const [path, size] of [['/icons/apple-touch-icon.png',180],['/favicon-32.png',32],['/favicon-16.png',16]] as const) {
    expect(html).toContain(path + '?v=approved-20261204')
    const png = readFileSync(resolve('public' + path))
    expect([png.readUInt32BE(16),png.readUInt32BE(20)]).toEqual([size,size])
  }
  const ico = readFileSync(resolve('public/favicon.ico'))
  expect(ico.readUInt16LE(2)).toBe(1)
  expect(ico.readUInt16LE(4)).toBe(3)
})


it('상단 설치 버튼은 안내만 열고 설치하기를 눌러야 설치 창을 실행한다', async () => {
  chrome()
  const event = available()
  render(<HeaderInstall />)
  await userEvent.click(screen.getByRole('button', { name: '앱 설치' }))
  expect(screen.getByRole('dialog', { name: 'PartySync 앱 설치 안내' })).toBeVisible()
  expect(screen.getByRole('img', { name: 'PartySync 앱 아이콘' })).toBeVisible()
  expect(event.prompt).not.toHaveBeenCalled()
  await userEvent.click(screen.getByRole('button', { name: '앱 설치하기' }))
  expect(event.prompt).toHaveBeenCalledTimes(1)
  fireEvent(window, new Event('appinstalled'))
  expect(screen.queryByRole('button', { name: '앱 설치' })).not.toBeInTheDocument()
})
it('설치 API 미지원 환경에서도 상단에서 수동 설치 방법을 제공한다', async () => {
  vi.spyOn(navigator, 'userAgent', 'get').mockReturnValue('Firefox/144.0')
  render(<HeaderInstall />)
  await userEvent.click(screen.getByRole('button', { name: '앱 설치' }))
  expect(screen.getByText(/설치창이 열리지 않나요/)).toBeVisible()
  await userEvent.click(screen.getByRole('button', { name: '앱 설치하기' }))
  expect(screen.getByRole('status')).toHaveTextContent('수동 설치 방법')
})

it('설치 버튼과 그림 안내는 동시에 표시되고 실제 아이콘을 재사용한다', async () => {
  chrome()
  render(<HeaderInstall />)
  await userEvent.click(screen.getByRole('button', { name: '앱 설치' }))
  expect(screen.getByRole('button', { name: '앱 설치하기' })).toBeVisible()
  expect(screen.getByText(/설치창이 열리지 않나요/)).toBeVisible()
  expect(screen.getAllByRole('img', { name: 'PartySync 앱 아이콘' })).toHaveLength(1)
  expect(screen.getByRole('tab', { name: '갤럭시·Android' })).toHaveAttribute('aria-selected', 'true')
  expect(screen.getByText('앱 설치 · 홈 화면에 추가')).toBeVisible()
})
it('iPhone 탭은 설치 버튼 대신 Safari 홈 화면 추가 절차를 보여준다', async () => {
  vi.spyOn(navigator,'userAgent','get').mockReturnValue('iPhone Safari/604.1')
  render(<HeaderInstall />)
  await userEvent.click(screen.getByRole('button', { name: '앱 설치' }))
  expect(screen.queryByRole('button',{name:'앱 설치하기'})).not.toBeInTheDocument()
  expect(screen.getByText(/Safari에서 홈 화면에 추가해 주세요/)).toBeVisible()
  expect(screen.getByText(/Safari의 공유 메뉴를 열고/)).toBeVisible()
})

it('설치 기기 탭은 키보드 방향키와 Home, End로 전환된다', async () => {
  chrome()
  render(<HeaderInstall />)
  await userEvent.click(screen.getByRole('button',{name:'앱 설치'}))
  const android = screen.getByRole('tab',{name:'갤럭시·Android'})
  android.focus()
  fireEvent.keyDown(android,{key:'ArrowRight'})
  const ios = screen.getByRole('tab',{name:'iPhone·iPad'})
  expect(ios).toHaveFocus()
  expect(ios).toHaveAttribute('aria-selected','true')
  expect(screen.getByRole('tabpanel')).toHaveAttribute('aria-labelledby',ios.id)
  fireEvent.keyDown(ios,{key:'Home'})
  expect(screen.getByRole('tab',{name:'PC'})).toHaveAttribute('aria-selected','true')
  fireEvent.keyDown(screen.getByRole('tab',{name:'PC'}),{key:'End'})
  expect(ios).toHaveAttribute('aria-selected','true')
})
