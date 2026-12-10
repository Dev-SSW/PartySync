import { useEffect, useRef, useState } from 'react'
import { Plus, ExternalLink, Trash2 } from 'lucide-react'
import type { Track } from './api'
import './jukebox.css'

interface YoutubePlayer {
  loadVideoById(id: string): void
  cueVideoById(id: string): void
  playVideo(): void
  pauseVideo(): void
  destroy(): void
}
interface YoutubeNamespace {
  Player: new (element: HTMLElement, options: {
    height: string; width: string; videoId: string; host: string
    playerVars: Record<string,string|number>
    events: {
      onReady: () => void
      onStateChange: (event: { data: number }) => void
      onError: (event: { data: number }) => void
    }
  }) => YoutubePlayer
  PlayerState: { ENDED: number }
}
declare global {
  interface Window {
    YT?: YoutubeNamespace
    onYouTubeIframeAPIReady?: () => void
  }
}
const YOUTUBE_CONSENT_KEY = 'partysync.youtube-privacy.v1.0'
function hasYoutubeConsent(): boolean {
  try { return window.sessionStorage.getItem(YOUTUBE_CONSENT_KEY) === 'agreed' }
  catch { return false }
}
let youtubeReady: Promise<YoutubeNamespace> | undefined
function loadApi(): Promise<YoutubeNamespace> {
  if (window.YT?.Player) return Promise.resolve(window.YT)
  if (youtubeReady) return youtubeReady
  youtubeReady = new Promise<YoutubeNamespace>((resolve,reject) => {
    window.onYouTubeIframeAPIReady = () => {
      if(window.YT?.Player) resolve(window.YT)
      else reject(new Error('YouTube 플레이어를 시작하지 못했습니다.'))
    }
    const script = document.createElement('script')
    script.src = 'https://www.youtube.com/iframe_api'
    script.async = true
    script.onerror = () => reject(new Error('YouTube 플레이어 스크립트를 불러오지 못했습니다.'))
    document.head.appendChild(script)
  }).catch(error => { youtubeReady = undefined; throw error })
  return youtubeReady!
}

export function JukeboxPlayer({ tracks, playlistId, onAdd, onRemove, removing = false }: {
  tracks: Track[]; playlistId: number; onAdd?: () => void; onRemove?: (trackId: number) => void; removing?: boolean
}) {
  const [playingId, setPlayingId] = useState<number | null>(null)
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState('')
  const [shuffle, setShuffle] = useState(false)
  const [repeat, setRepeat] = useState<'off'|'all'|'one'>('all')
  const [youtubeConsent, setYoutubeConsent] = useState(hasYoutubeConsent)
  const consentRef = useRef(youtubeConsent)
  consentRef.current = youtubeConsent
  function updateYoutubeConsent(agreed: boolean) {
    consentRef.current = agreed
    setYoutubeConsent(agreed)
    try {
      if (agreed) window.sessionStorage.setItem(YOUTUBE_CONSENT_KEY, 'agreed')
      else window.sessionStorage.removeItem(YOUTUBE_CONSENT_KEY)
    } catch { /* Storage may be disabled in private browsing. */ }
    if (!agreed) {
      requestToken.current += 1
      desiredVideoId.current = null
      const current = player.current
      player.current = null
      try {
        // IFrame methods are only safe after YouTube calls onReady.
        if (readyRef.current && current) {
          try { current.pauseVideo() } catch { /* Continue removing the iframe. */ }
        }
      } finally {
        try { current?.destroy() } catch { /* A failed destroy must not retain the iframe. */ }
        finally {
          mount.current?.replaceChildren()
          readyRef.current = false
          setPlayingId(null)
          setLoading(false)
        }
      }
    }
  }
  const mount = useRef<HTMLDivElement>(null)
  const player = useRef<YoutubePlayer | null>(null)
  const desiredVideoId = useRef<string | null>(null)
  const requestToken = useRef(0)
  const readyRef = useRef(false)
  const latest = useRef({ tracks, playingId, shuffle, repeat })
  latest.current = { tracks, playingId, shuffle, repeat }
  const next = useRef<(ended?: boolean) => void>(() => {})
  function play(song: Track) {
    if (!consentRef.current) return
    // A second choice during IFrame API loading must replace the pending choice.
    desiredVideoId.current = song.videoId
    setPlayingId(song.trackId)
    setError('')
    const currentPlayer = player.current
    if (currentPlayer) {
      if (readyRef.current) currentPlayer.loadVideoById(song.videoId)
      return
    }
    if (loading) return
    setLoading(true)
    const token = ++requestToken.current
    void loadApi().then(YT => {
      if (!mount.current || !consentRef.current || requestToken.current !== token) return
      // YouTube replaces its target node with an iframe. Keep the React-owned
      // wrapper stable so the player can be initialized again after revocation.
      const target = document.createElement('div')
      target.style.width = '100%'
      target.style.height = '100%'
      mount.current.replaceChildren(target)
      const initialVideoId = desiredVideoId.current ?? song.videoId
      player.current = new YT.Player(target, {
        height: '100%', width: '100%', videoId: initialVideoId,
        host: 'https://www.youtube-nocookie.com',
        playerVars: { playsinline: 1, rel: 0, origin: window.location.origin, enablejsapi: 1 },
        events: {
          onReady: () => {
            if (!consentRef.current || requestToken.current !== token || !player.current) return
            readyRef.current = true
            setLoading(false)
            const requested = desiredVideoId.current
            if (requested === null) { player.current.pauseVideo(); return }
            if (requested !== initialVideoId) player.current.loadVideoById(requested)
            else player.current.playVideo()
          },
          onStateChange: event => {
            if (consentRef.current && requestToken.current === token && event.data === YT.PlayerState.ENDED) next.current(true)
          },
          onError: () => { if (requestToken.current === token) setError('영상을 재생할 수 없습니다. 다른 곡을 선택해 주세요.') },
        },
      })
    }).catch(() => {
      if (requestToken.current === token) {
        setLoading(false)
        setError('YouTube 플레이어를 불러오지 못했습니다.')
      }
    })
  }
  next.current = (ended = false) => {
    const state = latest.current
    if (!state.tracks.length) return
    const index = state.tracks.findIndex(song => song.trackId === state.playingId)
    if (ended && state.repeat === 'one' && index >= 0) {
      player.current?.loadVideoById(state.tracks[index].videoId)
      return
    }
    let selected = index + 1
    if (state.shuffle && state.tracks.length > 1) {
      selected = (Math.floor(Math.random() * (state.tracks.length - 1)) + index + 1) % state.tracks.length
    } else if (selected >= state.tracks.length) {
      if (ended && state.repeat === 'off') { player.current?.pauseVideo(); return }
      selected = 0
    }
    play(state.tracks[selected])
  }
  useEffect(() => () => {
    requestToken.current += 1
    desiredVideoId.current = null
    readyRef.current = false
    const current = player.current
    player.current = null
    try { current?.destroy() } catch { /* Cleanup should not break React unmount. */ }
  }, [])
  useEffect(() => {
    desiredVideoId.current = null
    if (readyRef.current) {
      try { player.current?.pauseVideo() } catch { /* Player may have been detached. */ }
    }
    setPlayingId(null)
  }, [playlistId])
  useEffect(() => {
    if (playingId !== null && !tracks.some(song => song.trackId === playingId)) {
      desiredVideoId.current = null
      player.current?.pauseVideo()
      setPlayingId(null)
    }
  }, [tracks, playingId])
  const selected = tracks.find(song => song.trackId === playingId)
  return <section className="card jukebox-player" aria-label="독립 주크박스 플레이어">
    <div className="jukebox-player-layout">
      <div className="jukebox-now-playing">
        <h2>내 주크박스</h2>
        <p className="small-text muted">음악은 각자의 기기에서 독립적으로 재생됩니다.</p>
        <div className="jukebox-privacy-notice" role="group" aria-label="YouTube 재생 개인정보 안내">
          <p>영상 재생 시 YouTube 외부 서비스가 열리고 Google에서 접속 정보·쿠키 등을 처리하거나 영상 광고를 표시할 수 있습니다.
            <a href="https://www.youtube.com/t/terms" target="_blank" rel="noopener noreferrer">YouTube 이용약관</a>과
            <a href="https://policies.google.com/privacy" target="_blank" rel="noopener noreferrer">Google 개인정보 처리방침</a> 및
            <a href="/legal/privacy" target="_blank" rel="noopener noreferrer">PartySync 개인정보 처리방침</a>을 확인해 주세요.
          </p>
          <label><input type="checkbox" checked={youtubeConsent} onChange={e => updateYoutubeConsent(e.target.checked)} />
            YouTube 이용약관과 PartySync 개인정보 처리방침을 확인하고 영상 재생에 동의합니다.
          </label>
        </div>
        <div className="jukebox-embed" aria-label="YouTube 공식 임베드">
          <div ref={mount} className="jukebox-iframe-mount" />
          {!playingId && <div className="jukebox-overlay">오른쪽 목록에서 곡을 선택하세요.</div>}
        </div>
        {selected && <p className="jukebox-playing-title">{selected.title}</p>}
        {selected && <p className="small-text muted">{selected.artist || '아티스트 미지정'}</p>}
        {loading && <p className="small-text muted">플레이어 불러오는 중…</p>}
        {error && <p className="feedback error" role="alert">{error}</p>}
        <div className="jukebox-player-controls">
          <button type="button" className="button small" disabled={!tracks.length || !youtubeConsent} onClick={() => next.current(false)}>다음 곡</button>
          <label className="jukebox-toggle"><input type="checkbox" checked={shuffle} onChange={e => setShuffle(e.target.checked)} />셔플</label>
          <label>반복<select aria-label="반복 방식" value={repeat} onChange={e => setRepeat(e.target.value as typeof repeat)}>
            <option value="off">반복 안 함</option><option value="all">전체 반복</option><option value="one">한 곡 반복</option>
          </select></label>
        </div>

      </div>
      <div className="jukebox-queue" aria-label="현재 플레이리스트 곡 목록">
        <div className="jukebox-queue-header">
          <div><h3>재생 목록 <span className="muted">{tracks.length}곡</span></h3>
            <p className="small-text muted">곡을 선택하면 이 기기에서 재생합니다.</p></div>
          {onAdd && <button type="button" className="button primary jukebox-open-add"
            disabled={tracks.length>=200} onClick={onAdd}><Plus size={16}/>곡 추가</button>}
        </div>
        <ol className="jukebox-track-list">
          {tracks.length ? tracks.map((song,index) => <li key={song.trackId} className="jukebox-queue-row">
            <span className="jukebox-track-index">{index+1}</span>
            <button type="button" className={'jukebox-track-play ' + (song.trackId===playingId?'current':'')}
              onClick={() => play(song)} disabled={!youtubeConsent} aria-label={song.title + ' 재생'}>
              <span>{song.title}</span><small>{song.artist || '아티스트 미지정'} · {song.addedByNickname} 추가</small>
            </button>
            <a className="jukebox-track-action" href={'https://www.youtube.com/watch?v='+song.videoId}
              target="_blank" rel="noopener noreferrer" aria-label={song.title+' YouTube에서 열기'}>
              <ExternalLink size={15}/></a>
            {onRemove && <button type="button" className="jukebox-track-action"
              aria-label={song.title+' 삭제'} onClick={() => onRemove(song.trackId)} disabled={removing}>
              <Trash2 size={15}/></button>}
          </li>) : <li className="jukebox-queue-empty">아직 곡이 없습니다. 곡 추가 버튼으로 추천곡을 등록하세요.</li>}
        </ol>
      </div>
    </div>
        <p className="small-text muted jukebox-player-hint">곡이 끝나면 다음 곡을 자동으로 시도합니다. 일부 영상은 자동재생·임베드 제한이 적용될 수 있습니다.</p>
  </section>
}
