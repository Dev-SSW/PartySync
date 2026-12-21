import { useRef, useState, type PointerEvent } from 'react'
import { ExternalLink, GripVertical, Pencil, Trash2 } from 'lucide-react'
import type { Track } from './api'

interface Props {
  tracks: Track[]
  playingId: number | null
  onPlay: (track: Track) => void
  onReorder?: (orderedTrackIds: number[]) => void
  onEdit?: (track: Track) => void
  onRemove?: (trackId: number) => void
  removing?: boolean
  reordering?: boolean
}

interface Drag {
  trackId: number
  pointerId: number
  startY: number
  startScrollTop: number
  list: HTMLOListElement
  centers: { id: number; center: number }[]
  sourceIndex: number
  targetIndex: number
  slotHeight: number
  moved: boolean
}
interface Preview {
  trackId: number
  sourceIndex: number
  targetIndex: number
  deltaY: number
  slotHeight: number
}

/** Insert at a new position, shifting intervening songs without swapping. */
export function insertTrack(ids: readonly number[], trackId: number, targetIndex: number): number[] {
  const from = ids.indexOf(trackId)
  if (from < 0 || !Number.isInteger(targetIndex) || targetIndex < 0 || targetIndex >= ids.length)
    return [...ids]
  const reordered = [...ids]
  reordered.splice(from, 1)
  reordered.splice(targetIndex, 0, trackId)
  return reordered
}

/** The grab handle alone controls mouse and touch sorting. */
export function SortableTrackList({
  tracks, playingId, onPlay, onReorder, onEdit, onRemove, removing = false, reordering = false,
}: Props) {
  const drag = useRef<Drag | null>(null)
  const [preview, setPreview] = useState<Preview | null>(null)
  const enabled = Boolean(onReorder) && !reordering

  function start(event: PointerEvent<HTMLButtonElement>, trackId: number, index: number) {
    if (!enabled || (event.pointerType === 'mouse' && event.button !== 0)) return
    const list = event.currentTarget.closest('ol.jukebox-track-list')
    if (!(list instanceof HTMLOListElement)) return
    const nodes = Array.from(list.querySelectorAll<HTMLElement>('.jukebox-queue-row[data-track-id]'))
    if (nodes.length !== tracks.length) return
    const centers = nodes.map(node => {
      const rect = node.getBoundingClientRect()
      return { id: Number(node.dataset.trackId), center: rect.top + rect.height / 2 }
    })
    const active = nodes[index].getBoundingClientRect()
    const gap = Number.parseFloat(window.getComputedStyle(list).rowGap) || 0
    drag.current = {
      trackId, pointerId: event.pointerId, startY: event.clientY, startScrollTop: list.scrollTop,
      list, centers, sourceIndex: index, targetIndex: index,
      slotHeight: active.height + gap, moved: false,
    }
    // touch-action:none on this handle leaves scrolling enabled elsewhere.
    try { event.currentTarget.setPointerCapture?.(event.pointerId) } catch { /* Capture may be denied. */ }
    setPreview({ trackId, sourceIndex: index, targetIndex: index, deltaY: 0,
      slotHeight: active.height + gap })
  }

  function move(event: PointerEvent<HTMLButtonElement>) {
    const current = drag.current
    if (!current || current.pointerId !== event.pointerId) return
    const list = current.list
    const rect = list.getBoundingClientRect()
    if (list.scrollHeight > list.clientHeight && rect.height > 0) {
      const threshold = 34
      if (event.clientY < rect.top + threshold) list.scrollTop -= 12
      else if (event.clientY > rect.bottom - threshold) list.scrollTop += 12
    }
    const deltaY = event.clientY - current.startY + list.scrollTop - current.startScrollTop
    if (Math.abs(deltaY) > 4) current.moved = true
    const center = current.centers[current.sourceIndex].center + deltaY
    // Count passed centers in the list without the dragged row.
    const targetIndex = current.centers.filter(row => row.id !== current.trackId && center > row.center).length
    current.targetIndex = targetIndex
    setPreview({
      trackId: current.trackId, sourceIndex: current.sourceIndex,
      targetIndex, deltaY, slotHeight: current.slotHeight,
    })
  }

  function cancel() {
    drag.current = null
    setPreview(null)
  }

  function finish(event: PointerEvent<HTMLButtonElement>) {
    const current = drag.current
    if (!current || current.pointerId !== event.pointerId) return
    const deltaY = event.clientY - current.startY + current.list.scrollTop - current.startScrollTop
    if (Math.abs(deltaY) > 4) current.moved = true
    const center = current.centers[current.sourceIndex].center + deltaY
    const targetIndex = current.centers.filter(row => row.id !== current.trackId && center > row.center).length
    cancel()
    if (current.moved && enabled && targetIndex !== current.sourceIndex) {
      onReorder?.(insertTrack(tracks.map(track => track.trackId), current.trackId, targetIndex))
    }
  }

  function moveByKeyboard(trackId: number, direction: -1 | 1) {
    if (!enabled) return
    const index = tracks.findIndex(track => track.trackId === trackId)
    const targetIndex = index + direction
    if (index < 0 || targetIndex < 0 || targetIndex >= tracks.length) return
    onReorder?.(insertTrack(tracks.map(track => track.trackId), trackId, targetIndex))
  }

  return <ol className="jukebox-track-list" aria-label="재생 목록 곡 순서">
    {tracks.length ? tracks.map((song, index) => {
      const active = preview?.trackId === song.trackId
      const draggedDown = preview && preview.targetIndex > preview.sourceIndex
      const draggedUp = preview && preview.targetIndex < preview.sourceIndex
      const shiftedUp = draggedDown && index > preview.sourceIndex && index <= preview.targetIndex
      const shiftedDown = draggedUp && index >= preview.targetIndex && index < preview.sourceIndex
      const shift = active ? preview!.deltaY
        : shiftedUp ? -preview!.slotHeight : shiftedDown ? preview!.slotHeight : 0
      return <li key={song.trackId} data-track-id={song.trackId}
        className={'jukebox-queue-row' + (active ? ' is-dragging' : '')}
        style={preview ? {
          transform: 'translate3d(0, ' + shift + 'px, 0)',
          transition: active ? 'none' : 'transform 150ms ease',
        } : undefined}>
        {onReorder && <button type="button" className="jukebox-track-drag"
          disabled={reordering}
          aria-label={song.title + ' 드래그하여 순서 변경'}
          title="마우스·터치로 끌기, 키보드 방향키로 이동"
          onPointerDown={event => start(event, song.trackId, index)}
          onPointerMove={move} onPointerUp={finish} onPointerCancel={cancel}
          onLostPointerCapture={() => { if (drag.current?.trackId === song.trackId) cancel() }}
          onKeyDown={event => {
            if (event.key === 'ArrowUp' || event.key === 'ArrowDown') {
              event.preventDefault()
              moveByKeyboard(song.trackId, event.key === 'ArrowUp' ? -1 : 1)
            }
          }}><GripVertical size={18}/></button>}
        <span className="jukebox-track-index">{index + 1}</span>
        <button type="button" className={'jukebox-track-play ' + (song.trackId === playingId ? 'current' : '')}
          onClick={() => onPlay(song)} aria-label={song.title + ' 재생'}>
          <span title={song.title}>{song.title}</span><small>{song.artist || '아티스트 미지정'} · {song.addedByNickname} 추가</small>
        </button>
        {onEdit && <button type="button" className="jukebox-track-action" aria-label={song.title + ' 수정'}
          onClick={() => onEdit(song)}><Pencil size={15}/></button>}
        <a className="jukebox-track-action" href={'https://www.youtube.com/watch?v=' + song.videoId}
          target="_blank" rel="noopener noreferrer" aria-label={song.title + ' YouTube에서 열기'}>
          <ExternalLink size={15}/></a>
        {onRemove && <button type="button" className="jukebox-track-action"
          aria-label={song.title + ' 삭제'} onClick={() => onRemove(song.trackId)} disabled={removing}>
          <Trash2 size={15}/></button>}
      </li>
    }) : <li className="jukebox-queue-empty">아직 곡이 없습니다. 곡 추가 버튼으로 추천곡을 등록하세요.</li>}
  </ol>
}
