import { fireEvent, render, screen, within } from '@testing-library/react'
import { SortableTrackList, insertTrack } from '../features/jukebox/SortableTrackList'
import type { Track } from '../features/jukebox/api'

const tracks:Track[] = [1,2,3].map((id,index)=>({
  trackId:id,playlistId:11,provider:'YOUTUBE',videoId:'M7lc1UVf-VE',
  title:index===0?'첫 번째 곡':index===1?'두 번째 곡':'세 번째 곡',
  artist:'테스트',position:index,addedByMemberId:1,addedByNickname:'사용자',
  createdAt:'2026-12-10T00:00:00Z'
}))

it('삽입 방식 정렬: 1번을 3번 아래로 내리면 2→3→1, 반대로 올리면 3→1→2',()=>{
  expect(insertTrack([1,2,3],1,2)).toEqual([2,3,1])
  expect(insertTrack([1,2,3],3,0)).toEqual([3,1,2])
  expect(insertTrack([1,2,3],2,1)).toEqual([1,2,3])
  expect(insertTrack([1,2,3],999,1)).toEqual([1,2,3])
})

function bounds(top:number,height:number):DOMRect {
  return {top,bottom:top+height,left:0,right:300,width:300,height,
    x:0,y:top,toJSON:()=>({})} as DOMRect
}

function setup() {
  const reorder=vi.fn()
  const play=vi.fn()
  const measure=vi.spyOn(HTMLElement.prototype,'getBoundingClientRect').mockImplementation(function(this:HTMLElement){
    if(this.matches('li.jukebox-queue-row')) {
      const index=Number(this.dataset.trackId)-1
      return bounds(index*68,60)
    }
    if(this.matches('ol.jukebox-track-list')) return bounds(0,204)
    return bounds(0,40)
  })
  const {container}=render(<SortableTrackList tracks={tracks} playingId={null}
    onPlay={play} onReorder={reorder}/>)
  return {reorder,play,measure,container}
}

afterEach(()=>vi.restoreAllMocks())

it('PC/모바일 공통 포인터 드래그 중 사이 곡이 밀리고 끝까지 내리면 삽입 순서를 전송한다',()=>{
  const {reorder,container}=setup()
  const grip=screen.getByRole('button',{name:'첫 번째 곡 드래그하여 순서 변경'})
  fireEvent.pointerDown(grip,{pointerId:1,pointerType:'touch',clientY:30,button:0})
  fireEvent.pointerMove(grip,{pointerId:1,pointerType:'touch',clientY:177})
  const rows=Array.from(container.querySelectorAll('li.jukebox-queue-row')) as HTMLElement[]
  expect(rows[0].className).toContain('is-dragging')
  expect(rows[1].style.transform).toContain('-60px')
  expect(rows[2].style.transform).toContain('-60px')
  expect(reorder).not.toHaveBeenCalled()
  fireEvent.pointerUp(grip,{pointerId:1,pointerType:'touch',clientY:177})
  expect(reorder).toHaveBeenCalledWith([2,3,1])
})

it('아래 곡을 위로 끌면 나머지가 한 칸씩 내려오고 포인터 취소 시 저장되지 않는다',()=>{
  const {reorder,container}=setup()
  const grip=screen.getByRole('button',{name:'세 번째 곡 드래그하여 순서 변경'})
  fireEvent.pointerDown(grip,{pointerId:2,pointerType:'mouse',clientY:166,button:0})
  fireEvent.pointerMove(grip,{pointerId:2,pointerType:'mouse',clientY:14})
  const rows=Array.from(container.querySelectorAll('li.jukebox-queue-row')) as HTMLElement[]
  expect(rows[0].style.transform).toContain('60px')
  expect(rows[1].style.transform).toContain('60px')
  fireEvent.pointerCancel(grip,{pointerId:2,pointerType:'mouse'})
  expect(reorder).not.toHaveBeenCalled()
  expect(rows[0].style.transform).toBe('')
  fireEvent.pointerDown(grip,{pointerId:3,pointerType:'mouse',clientY:166,button:0})
  fireEvent.pointerMove(grip,{pointerId:3,pointerType:'mouse',clientY:14})
  fireEvent.pointerUp(grip,{pointerId:3,pointerType:'mouse',clientY:14})
  expect(reorder).toHaveBeenCalledWith([3,1,2])
})

it('키보드 방향키로도 순서를 변경하고 재생 버튼은 독립적으로 동작한다',()=>{
  const {reorder,play,container}=setup()
  const grip=screen.getByRole('button',{name:'두 번째 곡 드래그하여 순서 변경'})
  fireEvent.keyDown(grip,{key:'ArrowDown'})
  expect(reorder).toHaveBeenCalledWith([1,3,2])
  const row=container.querySelector('li[data-track-id="2"]') as HTMLElement
  fireEvent.click(within(row).getByRole('button',{name:'두 번째 곡 재생'}))
  expect(play).toHaveBeenCalledWith(tracks[1])
  expect(reorder).toHaveBeenCalledTimes(1)
})

it('저장 중에는 터치 순서 변경을 추가 요청하지 않는다',()=>{
  const reorder=vi.fn()
  render(<SortableTrackList tracks={tracks} playingId={null} onPlay={vi.fn()}
    onReorder={reorder} reordering/>)
  const grip=screen.getByRole('button',{name:'첫 번째 곡 드래그하여 순서 변경'})
  expect(grip).toBeDisabled()
  fireEvent.pointerDown(grip,{pointerId:1,pointerType:'touch',clientY:30,button:0})
  fireEvent.pointerUp(grip,{pointerId:1,pointerType:'touch',clientY:180})
  expect(reorder).not.toHaveBeenCalled()
})
