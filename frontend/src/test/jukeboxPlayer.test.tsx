import { act, render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { JukeboxPlayer } from '../features/jukebox/Player'
import type { Track } from '../features/jukebox/api'

const consentKey = 'partysync.youtube-privacy.v1.0'
const consentName = 'YouTube 외부 서비스 연결과 영상 재생에 동의합니다.'
beforeEach(() => { window.localStorage.removeItem(consentKey) })
afterEach(() => { window.localStorage.removeItem(consentKey) })
const tracks: Track[] = [
  { trackId: 1, playlistId: 1, provider: 'YOUTUBE', videoId: 'M7lc1UVf-VE', title: '첫 번째 곡', artist: 'A',
    position: 0, addedByMemberId: 2, addedByNickname: 'A', createdAt: '2026-12-06T00:00:00Z' },
  { trackId: 2, playlistId: 1, provider: 'YOUTUBE', videoId: 'dQw4w9WgXcQ', title: '두 번째 곡', artist: 'B',
    position: 1, addedByMemberId: 2, addedByNickname: 'A', createdAt: '2026-12-06T00:00:00Z' },
]

async function agreeAndPlay(button: string) {
  await userEvent.click(screen.getByRole('button', { name: button }))
  await userEvent.click(screen.getByRole('checkbox', { name: consentName }))
  await userEvent.click(screen.getByRole('button', { name: '동의하고 재생' }))
}
async function revokeConsent() {
  await userEvent.click(screen.getByRole('button', { name: 'YouTube 이용 설정' }))
  await userEvent.click(screen.getByRole('checkbox', { name: consentName }))
  await userEvent.click(screen.getByRole('button', { name: '설정 저장' }))
}

it('최초 곡 선택 전에는 YouTube API를 호출하지 않고 동의 모달 취소 시 상태를 보존한다', async () => {
  let instances = 0
  class MockPlayer {
    constructor(_node: HTMLElement, opts: { events: { onReady: () => void } }) {
      instances++
      queueMicrotask(opts.events.onReady)
    }
    loadVideoById() {}
    cueVideoById() {}
    playVideo() {}
    pauseVideo() {}
    destroy() {}
  }
  vi.stubGlobal('YT', { Player: MockPlayer, PlayerState: { ENDED: 0 } })
  try {
    render(<JukeboxPlayer playlistId={1} tracks={tracks}/>)
    expect(screen.getByRole('button', { name: '첫 번째 곡 재생' })).toBeEnabled()
    expect(window.localStorage.getItem(consentKey)).toBeNull()
    expect(screen.queryByRole('checkbox', { name: consentName })).not.toBeInTheDocument()
    await userEvent.click(screen.getByRole('button', { name: '첫 번째 곡 재생' }))
    expect(screen.getByRole('dialog', { name: 'YouTube 외부 서비스 이용' })).toBeInTheDocument()
    expect(screen.getByRole('button', { name: '동의하고 재생' })).toBeDisabled()
    expect(screen.getByRole('link', { name: 'YouTube 이용약관' })).toHaveAttribute('href', 'https://www.youtube.com/t/terms')
    expect(screen.getByRole('link', { name: 'Google 개인정보 처리방침' })).toHaveAttribute('href', 'https://policies.google.com/privacy')
    expect(screen.getByRole('link', { name: 'PartySync 개인정보 처리방침' })).toHaveAttribute('href', '/legal/privacy')
    expect(instances).toBe(0)
    await userEvent.click(screen.getByRole('button', { name: '취소' }))
    expect(window.localStorage.getItem(consentKey)).toBeNull()
    expect(instances).toBe(0)
    await agreeAndPlay('첫 번째 곡 재생')
    await waitFor(() => expect(instances).toBe(1))
    expect(window.localStorage.getItem(consentKey)).toBe('agreed')
    expect(screen.queryByRole('checkbox', { name: consentName })).not.toBeInTheDocument()
  } finally { vi.unstubAllGlobals() }
})

it('YouTube 종료 이벤트가 다음 곡으로 이동하고 한 곡 반복 설정을 따른다', async () => {
  const loads: string[] = []
  let stateChange: (event: { data: number }) => void = () => {}
  class MockPlayer {
    constructor(_node: HTMLElement, options: { events: {
      onReady: () => void; onStateChange: (event: { data: number }) => void
    } }) {
      stateChange = options.events.onStateChange
      queueMicrotask(options.events.onReady)
    }
    loadVideoById(id: string) { loads.push(id) }
    cueVideoById() {}
    playVideo() {}
    pauseVideo() {}
    destroy() {}
  }
  vi.stubGlobal('YT', { Player: MockPlayer, PlayerState: { ENDED: 0 } })
  try {
    render(<JukeboxPlayer playlistId={1} tracks={tracks}/>)
    await agreeAndPlay('첫 번째 곡 재생')
    await waitFor(() => expect(screen.getByText('첫 번째 곡', { selector: '.jukebox-playing-title' })).toBeInTheDocument())
    await act(async () => { stateChange({ data: 0 }) })
    await waitFor(() => expect(loads.at(-1)).toBe('dQw4w9WgXcQ'))
    await userEvent.click(screen.getByRole('button', { name: '반복 방식: 전체 반복' }))
    expect(screen.getByRole('button', { name: '반복 방식: 한 곡 반복' })).toBeInTheDocument()
    await act(async () => { stateChange({ data: 0 }) })
    await waitFor(() => expect(loads.at(-1)).toBe('dQw4w9WgXcQ'))
    await userEvent.click(screen.getByRole('button', { name: '반복 방식: 한 곡 반복' }))
    expect(screen.getByRole('button', { name: '반복 방식: 반복 끔' })).toBeInTheDocument()
  } finally { vi.unstubAllGlobals() }
})

it('반복 끔에서는 마지막 곡 종료 후 첫 곡으로 돌아가지 않는다', async () => {
  const loads: string[] = []
  let stateChange: (event: { data: number }) => void = () => {}
  class MockPlayer {
    constructor(_node: HTMLElement, options: { events: {
      onReady: () => void; onStateChange: (event: { data: number }) => void
    } }) {
      stateChange = options.events.onStateChange
      queueMicrotask(options.events.onReady)
    }
    loadVideoById(id: string) { loads.push(id) }
    cueVideoById() {}
    playVideo() {}
    pauseVideo() {}
    destroy() {}
  }
  vi.stubGlobal('YT', { Player: MockPlayer, PlayerState: { ENDED: 0 } })
  try {
    render(<JukeboxPlayer playlistId={1} tracks={tracks}/>)
    await agreeAndPlay('두 번째 곡 재생')
    await userEvent.click(screen.getByRole('button', { name: '반복 방식: 전체 반복' }))
    await userEvent.click(screen.getByRole('button', { name: '반복 방식: 한 곡 반복' }))
    await act(async () => { stateChange({ data: 0 }) })
    expect(loads).toHaveLength(0)
    expect(screen.getByText('현재 재생 중인 곡이 없습니다')).toBeInTheDocument()
  } finally { vi.unstubAllGlobals() }
})

it('플레이어 초기화 중 곡을 변경해도 마지막 선택만 재생한다', async () => {
  const loaded: string[] = []
  let ready: (() => void) | null = null
  class SlowPlayer {
    constructor(_node: HTMLElement, options: { events: { onReady: () => void } }) { ready = options.events.onReady }
    loadVideoById(id: string) { loaded.push(id) }
    cueVideoById() {}
    playVideo() {}
    pauseVideo() {}
    destroy() {}
  }
  vi.stubGlobal('YT', { Player: SlowPlayer, PlayerState: { ENDED: 0 } })
  try {
    render(<JukeboxPlayer playlistId={1} tracks={tracks}/>)
    await agreeAndPlay('첫 번째 곡 재생')
    await waitFor(() => expect(ready).not.toBeNull())
    await userEvent.click(screen.getByRole('button', { name: '두 번째 곡 재생' }))
    expect(loaded).toHaveLength(0)
    await act(async () => { ready?.() })
    await waitFor(() => expect(loaded).toEqual(['dQw4w9WgXcQ']))
    expect(screen.getByText('두 번째 곡', { selector: '.jukebox-playing-title' })).toBeInTheDocument()
  } finally { vi.unstubAllGlobals() }
})

it('준비 전 오류와 destroy 예외 후 다른 곡을 재생하고 늦은 이벤트를 무시한다', async () => {
  const callbacks: { onReady: () => void; onError: () => void }[] = []
  const play = vi.fn()
  class MockPlayer {
    private videoId: string
    constructor(_node: HTMLElement, options: { videoId: string; events: typeof callbacks[number] }) {
      this.videoId = options.videoId
      callbacks.push(options.events)
    }
    playVideo() { play(this.videoId) }
    destroy() { throw new Error('iframe removed') }
  }
  vi.stubGlobal('YT', { Player: MockPlayer, PlayerState: { ENDED: 0 } })
  try {
    render(<JukeboxPlayer playlistId={1} tracks={tracks}/>)
    await agreeAndPlay('첫 번째 곡 재생')
    await waitFor(() => expect(callbacks).toHaveLength(1))
    await act(async () => { callbacks[0].onError(); callbacks[0].onReady() })
    expect(screen.getByText(/영상을 재생할 수 없습니다/)).toBeInTheDocument()
    expect(screen.queryByText('플레이어 불러오는 중…')).not.toBeInTheDocument()
    expect(play).not.toHaveBeenCalled()
    await userEvent.click(screen.getByRole('button', { name: '두 번째 곡 재생' }))
    await waitFor(() => expect(callbacks).toHaveLength(2))
    await act(async () => { callbacks[1].onReady(); callbacks[0].onError() })
    expect(play).toHaveBeenCalledWith(tracks[1].videoId)
    expect(screen.queryByText(/영상을 재생할 수 없습니다/)).not.toBeInTheDocument()
  } finally { vi.unstubAllGlobals() }
})

it('동의 설정 취소는 상태를 유지하고 저장한 철회는 플레이어를 종료한다', async () => {
  let pauseCalls = 0, destroys = 0
  class MockPlayer {
    constructor(_node: HTMLElement, opts: { events: { onReady: () => void } }) {
      queueMicrotask(opts.events.onReady)
    }
    loadVideoById() {}
    cueVideoById() {}
    playVideo() {}
    pauseVideo() { pauseCalls++ }
    destroy() { destroys++ }
  }
  vi.stubGlobal('YT', { Player: MockPlayer, PlayerState: { ENDED: 0 } })
  try {
    render(<JukeboxPlayer playlistId={1} tracks={tracks}/>)
    await agreeAndPlay('첫 번째 곡 재생')
    await waitFor(() => expect(screen.getByText('첫 번째 곡', { selector: '.jukebox-playing-title' })).toBeInTheDocument())
    await userEvent.click(screen.getByRole('button', { name: 'YouTube 이용 설정' }))
    expect(screen.getByRole('checkbox', { name: consentName })).toBeChecked()
    await userEvent.click(screen.getByRole('checkbox', { name: consentName }))
    await userEvent.click(screen.getByRole('button', { name: '취소' }))
    expect(window.localStorage.getItem(consentKey)).toBe('agreed')
    expect(destroys).toBe(0)
    await revokeConsent()
    expect(window.localStorage.getItem(consentKey)).toBeNull()
    expect(pauseCalls).toBeGreaterThan(0)
    expect(destroys).toBe(1)
    expect(screen.queryByText('첫 번째 곡', { selector: '.jukebox-playing-title' })).not.toBeInTheDocument()
    expect(screen.getByRole('button', { name: '첫 번째 곡 재생' })).toBeEnabled()
  } finally { vi.unstubAllGlobals() }
})

it('동의 철회와 재동의 사이에 도착한 이전 플레이어의 준비 이벤트는 무시한다', async () => {
  const readyCallbacks: (() => void)[] = []
  const playing: string[] = []
  let currentVideoId = ''
  class DelayedPlayer {
    constructor(_node: HTMLElement, opts: { videoId: string; events: { onReady: () => void } }) {
      currentVideoId = opts.videoId
      readyCallbacks.push(opts.events.onReady)
    }
    loadVideoById(id: string) { currentVideoId = id; playing.push(id) }
    cueVideoById() {}
    playVideo() { playing.push(currentVideoId) }
    pauseVideo() {}
    destroy() {}
  }
  vi.stubGlobal('YT', { Player: DelayedPlayer, PlayerState: { ENDED: 0 } })
  try {
    render(<JukeboxPlayer playlistId={1} tracks={tracks}/>)
    await agreeAndPlay('첫 번째 곡 재생')
    await waitFor(() => expect(readyCallbacks).toHaveLength(1))
    await revokeConsent()
    await agreeAndPlay('두 번째 곡 재생')
    await waitFor(() => expect(readyCallbacks).toHaveLength(2))
    await act(async () => { readyCallbacks[0]() })
    expect(playing).toHaveLength(0)
    await act(async () => { readyCallbacks[1]() })
    expect(playing.at(-1)).toBe('dQw4w9WgXcQ')
  } finally { vi.unstubAllGlobals() }
})

it('YouTube가 target div를 iframe으로 교체해도 동의 철회 후 새 플레이어를 생성한다', async () => {
  const targets: HTMLElement[] = []
  let destroys = 0
  class ReplaceNodePlayer {
    private frame: HTMLIFrameElement
    constructor(node: HTMLElement, opts: { events: { onReady: () => void } }) {
      targets.push(node)
      this.frame = document.createElement('iframe')
      node.replaceWith(this.frame)
      queueMicrotask(opts.events.onReady)
    }
    loadVideoById() {}
    cueVideoById() {}
    playVideo() {}
    pauseVideo() {}
    destroy() { destroys++; this.frame.remove() }
  }
  vi.stubGlobal('YT', { Player: ReplaceNodePlayer, PlayerState: { ENDED: 0 } })
  try {
    const { container } = render(<JukeboxPlayer playlistId={1} tracks={tracks}/>)
    await agreeAndPlay('첫 번째 곡 재생')
    await waitFor(() => expect(targets).toHaveLength(1))
    expect(container.querySelectorAll('.jukebox-iframe-mount iframe')).toHaveLength(1)
    await revokeConsent()
    expect(destroys).toBe(1)
    expect(container.querySelectorAll('.jukebox-iframe-mount iframe')).toHaveLength(0)
    await agreeAndPlay('두 번째 곡 재생')
    await waitFor(() => expect(targets).toHaveLength(2))
    expect(targets[0]).not.toBe(targets[1])
    expect(container.querySelectorAll('.jukebox-iframe-mount iframe')).toHaveLength(1)
  } finally { vi.unstubAllGlobals() }
})

it('준비 전 철회 시 pauseVideo를 호출하지 않고 destroy 실패에도 iframe을 정리한다', async () => {
  let ready: (() => void) | null = null
  let pauseCalls = 0, destroyCalls = 0, instances = 0
  class NotReadyPlayer {
    constructor(node: HTMLElement, opts: { events: { onReady: () => void } }) {
      instances++
      ready = opts.events.onReady
      node.replaceWith(document.createElement('iframe'))
    }
    loadVideoById() {}
    cueVideoById() {}
    playVideo() {}
    pauseVideo() { pauseCalls++; throw new Error('Player is not ready') }
    destroy() { destroyCalls++; throw new Error('Destroy failed') }
  }
  vi.stubGlobal('YT', { Player: NotReadyPlayer, PlayerState: { ENDED: 0 } })
  try {
    const { container } = render(<JukeboxPlayer playlistId={1} tracks={tracks}/>)
    await agreeAndPlay('첫 번째 곡 재생')
    await waitFor(() => expect(instances).toBe(1))
    expect(container.querySelectorAll('.jukebox-iframe-mount iframe')).toHaveLength(1)
    await revokeConsent()
    expect(pauseCalls).toBe(0)
    expect(destroyCalls).toBe(1)
    expect(container.querySelectorAll('.jukebox-iframe-mount iframe')).toHaveLength(0)
    expect(screen.queryByText('첫 번째 곡', { selector: '.jukebox-playing-title' })).not.toBeInTheDocument()
    await act(async () => { ready?.() })
    await agreeAndPlay('두 번째 곡 재생')
    await waitFor(() => expect(instances).toBe(2))
  } finally { vi.unstubAllGlobals() }
})

it('YouTube 스크립트 로드 전 철회와 재동의 시 최신 요청만 생성한다', async () => {
  const existing = new Set(document.querySelectorAll('script'))
  const originalCallback = window.onYouTubeIframeAPIReady
  let instances = 0
  class LoadedPlayer {
    constructor(_node: HTMLElement, opts: { events: { onReady: () => void } }) {
      instances++
      queueMicrotask(opts.events.onReady)
    }
    loadVideoById() {}
    cueVideoById() {}
    playVideo() {}
    pauseVideo() {}
    destroy() {}
  }
  vi.stubGlobal('YT', undefined)
  try {
    render(<JukeboxPlayer playlistId={1} tracks={tracks}/>)
    await agreeAndPlay('첫 번째 곡 재생')
    await waitFor(() => expect(Array.from(document.querySelectorAll('script'))
      .some(node => node.src.includes('youtube.com/iframe_api'))).toBe(true))
    await revokeConsent()
    await agreeAndPlay('두 번째 곡 재생')
    vi.stubGlobal('YT', { Player: LoadedPlayer, PlayerState: { ENDED: 0 } })
    await act(async () => { window.onYouTubeIframeAPIReady?.() })
    await waitFor(() => expect(instances).toBe(1))
    expect(screen.getByText('두 번째 곡', { selector: '.jukebox-playing-title' })).toBeInTheDocument()
  } finally {
    for (const node of document.querySelectorAll('script')) if (!existing.has(node)) node.remove()
    window.onYouTubeIframeAPIReady = originalCallback
    vi.unstubAllGlobals()
  }
})

it('셔플과 반복 모드는 버튼으로 명확하게 표시되고 전환된다', async () => {
  render(<JukeboxPlayer playlistId={1} tracks={tracks}/>)
  const shuffleButton = screen.getByRole('button', { name: '셔플 켜기' })
  expect(shuffleButton).toHaveAttribute('aria-pressed', 'false')
  await userEvent.click(shuffleButton)
  expect(screen.getByRole('button', { name: '셔플 끄기' })).toHaveAttribute('aria-pressed', 'true')
  expect(screen.getByRole('button', { name: '반복 방식: 전체 반복' })).toHaveAttribute('aria-pressed', 'true')
  await userEvent.click(screen.getByRole('button', { name: '반복 방식: 전체 반복' }))
  expect(screen.getByRole('button', { name: '반복 방식: 한 곡 반복' })).toBeInTheDocument()
  await userEvent.click(screen.getByRole('button', { name: '반복 방식: 한 곡 반복' }))
  expect(screen.getByRole('button', { name: '반복 방식: 반복 끔' })).toHaveAttribute('aria-pressed', 'false')
})

it('설정 모달에서 먼저 동의한 경우 재생 목록을 선택하면 바로 재생한다', async () => {
  let instances = 0
  class MockPlayer {
    constructor(_node: HTMLElement, opts: { events: { onReady: () => void } }) {
      instances++
      queueMicrotask(opts.events.onReady)
    }
    loadVideoById() {}
    cueVideoById() {}
    playVideo() {}
    pauseVideo() {}
    destroy() {}
  }
  vi.stubGlobal('YT', { Player: MockPlayer, PlayerState: { ENDED: 0 } })
  try {
    render(<JukeboxPlayer playlistId={1} tracks={tracks}/>)
    await userEvent.click(screen.getByRole('button', { name: 'YouTube 이용 설정' }))
    await userEvent.click(screen.getByRole('checkbox', { name: consentName }))
    await userEvent.click(screen.getByRole('button', { name: '설정 저장' }))
    expect(instances).toBe(0)
    expect(window.localStorage.getItem(consentKey)).toBe('agreed')
    await userEvent.click(screen.getByRole('button', { name: '두 번째 곡 재생' }))
    await waitFor(() => expect(instances).toBe(1))
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
  } finally { vi.unstubAllGlobals() }
})

it('같은 브라우저에 동의 상태를 저장하고 다시 열어도 유지하며 철회 시 삭제한다', async () => {
  let instances=0
  class MockPlayer {
    constructor(_node:HTMLElement,opts:{events:{onReady:()=>void}}){
      instances++
      queueMicrotask(opts.events.onReady)
    }
    loadVideoById(){}
    cueVideoById(){}
    playVideo(){}
    pauseVideo(){}
    destroy(){}
  }
  vi.stubGlobal('YT',{Player:MockPlayer,PlayerState:{ENDED:0}})
  try {
    const first=render(<JukeboxPlayer playlistId={1} tracks={tracks}/>)
    await userEvent.click(screen.getByRole('button',{name:'YouTube 이용 설정'}))
    await userEvent.click(screen.getByRole('checkbox',{name:consentName}))
    await userEvent.click(screen.getByRole('button',{name:'설정 저장'}))
    expect(window.localStorage.getItem(consentKey)).toBe('agreed')
    first.unmount()
    const second=render(<JukeboxPlayer playlistId={1} tracks={tracks}/>)
    await userEvent.click(screen.getByRole('button',{name:'YouTube 이용 설정'}))
    expect(screen.getByRole('checkbox',{name:consentName})).toBeChecked()
    await userEvent.click(screen.getByRole('button',{name:'취소'}))
    expect(instances).toBe(0)
    await userEvent.click(screen.getByRole('button',{name:'첫 번째 곡 재생'}))
    await waitFor(()=>expect(instances).toBe(1))
    await revokeConsent()
    expect(window.localStorage.getItem(consentKey)).toBeNull()
    second.unmount()
    render(<JukeboxPlayer playlistId={1} tracks={tracks}/>)
    await userEvent.click(screen.getByRole('button',{name:'YouTube 이용 설정'}))
    expect(screen.getByRole('checkbox',{name:consentName})).not.toBeChecked()
  } finally { vi.unstubAllGlobals() }
})

it('주크박스에서 드래그 손잡이를 표시하며 곡 재생 버튼과 분리한다',()=>{
  const handle=vi.fn()
  render(<JukeboxPlayer playlistId={1} tracks={tracks} onReorder={handle}/>)
  expect(screen.getByRole('button',{name:'첫 번째 곡 드래그하여 순서 변경'})).toBeEnabled()
  expect(screen.getByRole('button',{name:'두 번째 곡 드래그하여 순서 변경'})).toBeEnabled()
  expect(screen.getByRole('button',{name:'첫 번째 곡 재생'})).toBeEnabled()
  expect(handle).not.toHaveBeenCalled()
})
