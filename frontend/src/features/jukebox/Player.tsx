import { useEffect, useRef, useState } from 'react'
import { Plus, ExternalLink, Trash2, Music2, ListMusic, Shuffle, SkipForward, Repeat, Repeat1, Settings2, Pencil, GripVertical, ArrowUp, ArrowDown } from 'lucide-react'
import { Modal } from '../../components/Modal'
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
  try { return window.localStorage.getItem(YOUTUBE_CONSENT_KEY) === 'agreed' }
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

export function JukeboxPlayer({ tracks, playlistId, onAdd, onRemove, onEdit, onReorder, removing = false, reordering = false }: {
  tracks: Track[]; playlistId: number; onAdd?: () => void
  onRemove?: (trackId: number) => void; onEdit?: (track: Track) => void
  onReorder?: (orderedTrackIds: number[]) => void
  removing?: boolean; reordering?: boolean
}) {
  const [playingId, setPlayingId] = useState<number | null>(null)
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState('')
  const [shuffle, setShuffle] = useState(false)
  const [repeat, setRepeat] = useState<'off'|'all'|'one'>('all')
  const [youtubeConsent, setYoutubeConsent] = useState(hasYoutubeConsent)
  const [consentDialog, setConsentDialog] = useState<'first' | 'settings' | null>(null)
  const [consentDraft, setConsentDraft] = useState(false)
  const consentRef = useRef(youtubeConsent)
  consentRef.current = youtubeConsent
  const pendingTrack = useRef<Track | null>(null)
  const dragTrackId = useRef<number | null>(null)
  const [dropTargetId, setDropTargetId] = useState<number | null>(null)
  const shufflePlayed = useRef<Set<number>>(new Set())
  const mount = useRef<HTMLDivElement>(null)
  const player = useRef<YoutubePlayer | null>(null)
  const desiredVideoId = useRef<string | null>(null)
  const requestToken = useRef(0)
  const readyRef = useRef(false)
  const latest = useRef({ tracks, playingId, shuffle, repeat })
  latest.current = { tracks, playingId, shuffle, repeat }
  const next = useRef<(ended?: boolean) => void>(() => {})

  function updateYoutubeConsent(agreed: boolean) {
    consentRef.current = agreed
    setYoutubeConsent(agreed)
    try {
      if (agreed) window.localStorage.setItem(YOUTUBE_CONSENT_KEY, 'agreed')
      else window.localStorage.removeItem(YOUTUBE_CONSENT_KEY)
    } catch { /* Storage may be disabled in private browsing. */ }
    if (!agreed) {
      requestToken.current += 1
      desiredVideoId.current = null
      const current = player.current
      player.current = null
      try {
        // IFrame methods must not be called until YouTube reports onReady.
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
          setError('')
          shufflePlayed.current.clear()
        }
      }
    }
  }

  function play(song: Track) {
    if (!consentRef.current) return
    if (latest.current.shuffle) shufflePlayed.current.add(song.trackId)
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
      // YouTube replaces its target node with an iframe. Keep the React-owned wrapper stable.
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

  function chooseTrack(song: Track) {
    if (consentRef.current) { play(song); return }
    pendingTrack.current = song
    setConsentDraft(false)
    setConsentDialog('first')
  }

  function openConsentSettings() {
    pendingTrack.current = null
    setConsentDraft(consentRef.current)
    setConsentDialog('settings')
  }

  function closeConsentDialog() {
    pendingTrack.current = null
    setConsentDialog(null)
  }

  function saveConsent() {
    if (consentDialog === 'first' && !consentDraft) return
    const selectedTrack = pendingTrack.current
    pendingTrack.current = null
    updateYoutubeConsent(consentDraft)
    setConsentDialog(null)
    if (consentDraft && selectedTrack && tracks.some(song => song.trackId === selectedTrack.trackId)) {
      play(selectedTrack)
    }
  }

  function moveTrack(trackId: number, targetId: number) {
    if (!onReorder || reordering || trackId === targetId) return
    const ordered = tracks.map(track => track.trackId)
    const start = ordered.indexOf(trackId)
    const finish = ordered.indexOf(targetId)
    if (start < 0 || finish < 0) return
    ordered.splice(start, 1)
    ordered.splice(finish, 0, trackId)
    onReorder(ordered)
  }

  function moveTrackBy(trackId: number, direction: -1 | 1) {
    const index = tracks.findIndex(track => track.trackId === trackId)
    const target = tracks[index + direction]
    if (target) moveTrack(trackId, target.trackId)
  }

  function toggleShuffle() {
    const enabled = !shuffle
    shufflePlayed.current = new Set(enabled && playingId !== null ? [playingId] : [])
    setShuffle(enabled)
  }

  function advanceRepeat() {
    setRepeat(current => current === 'off' ? 'all' : current === 'all' ? 'one' : 'off')
  }

  next.current = (ended = false) => {
    const state = latest.current
    if (!state.tracks.length) return
    if (!consentRef.current) { chooseTrack(state.tracks[0]); return }
    const index = state.tracks.findIndex(song => song.trackId === state.playingId)
    if (ended && state.repeat === 'one' && index >= 0) {
      player.current?.loadVideoById(state.tracks[index].videoId)
      return
    }
    let target: Track | undefined
    if (state.shuffle) {
      if (index >= 0) shufflePlayed.current.add(state.tracks[index].trackId)
      let candidates = state.tracks.filter(song => !shufflePlayed.current.has(song.trackId))
      if (!candidates.length) {
        if (ended && state.repeat === 'off') {
          desiredVideoId.current = null
          setPlayingId(null)
          return
        }
        shufflePlayed.current = new Set(index >= 0 && state.tracks.length > 1
          ? [state.tracks[index].trackId] : [])
        candidates = state.tracks.filter(song => !shufflePlayed.current.has(song.trackId))
      }
      target = candidates[Math.floor(Math.random() * candidates.length)]
    } else {
      target = state.tracks[index + 1]
      if (!target) {
        if (ended && state.repeat === 'off') {
          desiredVideoId.current = null
          setPlayingId(null)
          return
        }
        target = state.tracks[0]
      }
    }
    if (target) play(target)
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
    pendingTrack.current = null
    shufflePlayed.current.clear()
    desiredVideoId.current = null
    if (readyRef.current) {
      try { player.current?.pauseVideo() } catch { /* Player may have been detached. */ }
    }
    setPlayingId(null)
  }, [playlistId])

  useEffect(() => {
    if (playingId !== null && !tracks.some(song => song.trackId === playingId)) {
      desiredVideoId.current = null
      if (readyRef.current) {
        try { player.current?.pauseVideo() } catch { /* Player may have been detached. */ }
      }
      setPlayingId(null)
    }
  }, [tracks, playingId])

  const selected = tracks.find(song => song.trackId === playingId)
  const repeatLabel = repeat === 'off' ? '반복 끔' : repeat === 'all' ? '전체 반복' : '한 곡 반복'

  return <section className="card jukebox-player" aria-label="독립 주크박스 플레이어">
    <div className="jukebox-player-layout">
      <div className="jukebox-now-playing">
        <div className="jukebox-player-heading"><span className="jukebox-heading-icon"><Music2 size={18}/></span>
          <div><h2>내 주크박스</h2><p className="small-text muted">음악은 각자의 기기에서 독립적으로 재생됩니다.</p></div>
        </div>
        <div className="jukebox-embed" aria-label="YouTube 공식 임베드">
          <div ref={mount} className="jukebox-iframe-mount" />
          {!selected && <div className="jukebox-overlay">재생 목록에서 곡을 선택하세요.</div>}
        </div>
        <div className="jukebox-track-meta">
          {selected ? <><p className="jukebox-playing-title">{selected.title}</p>
            <p className="small-text muted">{selected.artist || '아티스트 미지정'}</p></>
            : <><p className="jukebox-playing-placeholder">현재 재생 중인 곡이 없습니다</p>
              <p className="small-text muted">재생 목록에서 원하는 곡을 선택해 주세요.</p></>}
        </div>
        {loading && <p className="small-text muted">플레이어 불러오는 중…</p>}
        {error && <p className="feedback error" role="alert">{error}</p>}
        <div className="jukebox-player-controls" role="group" aria-label="주크박스 재생 설정">
          <button type="button" className={'jukebox-control' + (shuffle ? ' is-active' : '')}
            aria-label={'셔플 ' + (shuffle ? '끄기' : '켜기')} aria-pressed={shuffle}
            onClick={toggleShuffle}><Shuffle size={20}/><span>셔플 {shuffle ? '켜짐' : '꺼짐'}</span></button>
          <button type="button" className="jukebox-control jukebox-control-next" disabled={!tracks.length}
            aria-label="다음 곡" onClick={() => next.current(false)}><SkipForward size={23}/><span>다음 곡</span></button>
          <button type="button" className={'jukebox-control' + (repeat !== 'off' ? ' is-active' : '')}
            aria-label={'반복 방식: ' + repeatLabel} aria-pressed={repeat !== 'off'} onClick={advanceRepeat}>
            {repeat === 'one' ? <Repeat1 size={20}/> : <Repeat size={20}/>}<span>{repeatLabel}</span></button>
        </div>
        <div className="jukebox-youtube-settings">
          <span className="small-text muted">외부 서비스 연결: {youtubeConsent ? '동의됨' : '동의 전'}</span>
          <button type="button" className="jukebox-consent-open" onClick={openConsentSettings}>
            <Settings2 size={15}/>YouTube 이용 설정</button>
        </div>
      </div>
      <div className="jukebox-queue" aria-label="현재 플레이리스트 곡 목록">
        <div className="jukebox-queue-header">
          <div><h3><ListMusic size={18}/> 재생 목록 <span className="muted">{tracks.length}곡</span></h3>
            <p className="small-text muted">플레이리스트의 곡을 이 기기에서 재생합니다.</p></div>
          {onAdd && <button type="button" className="button primary jukebox-open-add"
            disabled={tracks.length>=200} onClick={onAdd}><Plus size={16}/>곡 추가</button>}
        </div>
        <ol className="jukebox-track-list">
          {tracks.length ? tracks.map((song,index) => <li key={song.trackId}
            className={'jukebox-queue-row' + (dropTargetId === song.trackId ? ' is-drop-target' : '')}
            onDragOver={event => {
              if (!onReorder || reordering || dragTrackId.current === null) return
              event.preventDefault()
              event.dataTransfer.dropEffect = 'move'
              setDropTargetId(song.trackId)
            }}
            onDragLeave={event => {
              if (!event.currentTarget.contains(event.relatedTarget as Node)) setDropTargetId(null)
            }}
            onDrop={event => {
              event.preventDefault()
              const source = dragTrackId.current
              dragTrackId.current = null
              setDropTargetId(null)
              if (source !== null) moveTrack(source, song.trackId)
            }}>
            {onReorder && <button type="button" draggable={!reordering} className="jukebox-track-drag"
              disabled={reordering} aria-label={song.title + ' 드래그하여 순서 변경'}
              title="마우스로 끌어서 순서를 변경하세요"
              onDragStart={event => {
                dragTrackId.current = song.trackId
                event.dataTransfer.effectAllowed = 'move'
                event.dataTransfer.setData('text/plain', String(song.trackId))
              }}
              onDragEnd={() => { dragTrackId.current = null; setDropTargetId(null) }}>
              <GripVertical size={17}/></button>}
            <span className="jukebox-track-index">{index+1}</span>
            <button type="button" className={'jukebox-track-play ' + (song.trackId===playingId?'current':'')}
              onClick={() => chooseTrack(song)} aria-label={song.title + ' 재생'}>
              <span>{song.title}</span><small>{song.artist || '아티스트 미지정'} · {song.addedByNickname} 추가</small>
            </button>
            {onReorder && <div className="jukebox-track-mobile-order">
              <button type="button" className="jukebox-track-action"
                aria-label={song.title + ' 위로 이동'} disabled={reordering || index === 0}
                onClick={() => moveTrackBy(song.trackId, -1)}><ArrowUp size={15}/></button>
              <button type="button" className="jukebox-track-action"
                aria-label={song.title + ' 아래로 이동'} disabled={reordering || index === tracks.length - 1}
                onClick={() => moveTrackBy(song.trackId, 1)}><ArrowDown size={15}/></button>
            </div>}
            {onEdit && <button type="button" className="jukebox-track-action" aria-label={song.title + ' 수정'}
              onClick={() => onEdit(song)}><Pencil size={15}/></button>}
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
    {consentDialog && <Modal title="YouTube 외부 서비스 이용" className="jukebox-consent-modal" onClose={closeConsentDialog}>
      <div className="jukebox-consent-content">
        <p>{consentDialog === 'first'
          ? '선택한 곡을 재생하려면 아래 내용을 확인하고 이용 여부를 선택해 주세요.'
          : '이 기기에서 YouTube 연결을 허용할지 변경할 수 있습니다.'}</p>
        <div className="jukebox-consent-disclosure">
          YouTube 영상을 재생하면 Google에서 접속 정보·쿠키 등을 처리하거나 영상 광고를 표시할 수 있습니다.
          동의하지 않아도 재생 목록은 볼 수 있으며, YouTube 플레이어는 불러오지 않습니다.
        </div>
        <div className="jukebox-consent-links">
          <a href="https://www.youtube.com/t/terms" target="_blank" rel="noopener noreferrer">YouTube 이용약관</a>
          <a href="https://policies.google.com/privacy" target="_blank" rel="noopener noreferrer">Google 개인정보 처리방침</a>
          <a href="/legal/privacy" target="_blank" rel="noopener noreferrer">PartySync 개인정보 처리방침</a>
        </div>
        <label className="jukebox-consent-choice"><input type="checkbox" checked={consentDraft}
          onChange={event => setConsentDraft(event.target.checked)}/>
          <span>YouTube 외부 서비스 연결과 영상 재생에 동의합니다.</span>
        </label>
        <p className="jukebox-consent-status" role="status">
          {consentDraft ? '동의 선택 · 외부 영상 연결 허용' : '동의 해제 · 외부 영상 연결 안 함'}
        </p>
        <p className="small-text muted">동의 상태는 이 브라우저에 저장되며 직접 철회하기 전까지 유지됩니다. 동의 철회 시 재생이 종료되며, 이미 전송된 정보는 소급 삭제되지 않습니다.</p>
        <div className="jukebox-modal-actions">
          <button type="button" className="button" onClick={closeConsentDialog}>취소</button>
          <button type="button" className="button primary"
            disabled={consentDialog === 'first' && !consentDraft} onClick={saveConsent}>
            {consentDialog === 'first' ? '동의하고 재생' : '설정 저장'}
          </button>
        </div>
      </div>
    </Modal>}
  </section>
}
