import { useEffect, useState } from 'react'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { Music2, Plus, Trash2, Pencil } from 'lucide-react'
import { useGroupSession } from '../member/Auth'
import { Feedback, Loading } from '../../components/Feedback'
import { Modal } from '../../components/Modal'
import { jukeboxApi, youtubeId, type Track, type PlaylistDetails } from './api'
import { JukeboxPlayer } from './Player'
import './jukebox.css'

export function Jukebox() {
  const { session, key } = useGroupSession()
  const client=useQueryClient()
  const listKey=[...key,'jukebox','playlists']
  const playlists=useQuery({queryKey:listKey,queryFn:()=>jukeboxApi.list(session!)})
  const [selectedId,setSelectedId]=useState<number|null>(null)
  const [createName,setCreateName]=useState('')
  const [url,setUrl]=useState('')
  const [validation,setValidation]=useState('')
  const [addOpen,setAddOpen]=useState(false)
  const [createOpen,setCreateOpen]=useState(false)
  const [editing,setEditing]=useState<Track | null>(null)
  const [editTitle,setEditTitle]=useState('')
  const [editArtist,setEditArtist]=useState('')
  useEffect(() => {
    if (!playlists.data?.length) return
    if (!selectedId || !playlists.data.some(p=>p.playlistId===selectedId))
      setSelectedId((playlists.data.find(p=>p.isDefault) ?? playlists.data[0]).playlistId)
  },[playlists.data,selectedId])
  const details=useQuery({queryKey:[...key,'jukebox','playlist',selectedId],queryFn:()=>jukeboxApi.get(session!,selectedId!),
    enabled:selectedId!==null})
  function updated(playlistId:number) {
    void client.invalidateQueries({queryKey:listKey})
    void client.invalidateQueries({queryKey:[...key,'jukebox','playlist',playlistId]})
  }
  const create=useMutation({mutationFn:()=>jukeboxApi.create(session!,createName),
    onSuccess:async data=>{
      // The list refetch can be slower than the POST response. Seed the new
      // playlist before selecting it, so the selection-repair effect cannot
      // mistake a newly created playlist for a deleted one.
      await client.cancelQueries({queryKey:listKey})
      client.setQueryData<typeof playlists.data>(listKey, previous =>
        previous?.some(item=>item.playlistId===data.playlistId)
          ? previous : [...(previous ?? []),data])
      setCreateName('')
      setCreateOpen(false)
      setSelectedId(data.playlistId)
      void client.invalidateQueries({queryKey:listKey})
    }})
  const rename=useMutation({mutationFn:({playlistId,name}:{playlistId:number;name:string})=>
      jukeboxApi.rename(session!,playlistId,name),
    onSuccess:(_,value)=>updated(value.playlistId)})
  const remove=useMutation({mutationFn:(id:number)=>jukeboxApi.remove(session!,id),
    onSuccess:async (_,id)=>{
      await client.cancelQueries({queryKey:listKey})
      client.setQueryData<typeof playlists.data>(listKey,previous=>previous?.filter(item=>item.playlistId!==id))
      client.removeQueries({queryKey:[...key,'jukebox','playlist',id]})
      setSelectedId(current=>current===id?null:current)
      void client.invalidateQueries({queryKey:listKey})
    }})
  const add=useMutation({mutationFn:({playlistId,videoId}:{playlistId:number;videoId:string})=>
    jukeboxApi.add(session!,playlistId,{videoId}),
    onSuccess:(_,value)=>{setUrl('');setValidation('');setAddOpen(false);updated(value.playlistId)}})
  const edit=useMutation({
    mutationFn:(value:{playlistId:number;trackId:number;title:string;artist:string})=>
      jukeboxApi.editTrack(session!,value.playlistId,value.trackId,{title:value.title,artist:value.artist}),
    onSuccess:(_,value)=>{setEditing(null);updated(value.playlistId)}
  })
  const reorder=useMutation({
    mutationFn:(value:{playlistId:number;orderedTrackIds:number[];expectedOrderVersion:number})=>
      jukeboxApi.reorder(session!,value.playlistId,value.orderedTrackIds,value.expectedOrderVersion),
    onMutate:async value=>{
      const detailKey=[...key,'jukebox','playlist',value.playlistId]
      await client.cancelQueries({queryKey:detailKey})
      const previous=client.getQueryData<PlaylistDetails>(detailKey)
      if(previous && previous.tracks.length===value.orderedTrackIds.length) {
        const byId=new Map(previous.tracks.map(track=>[track.trackId,track]))
        if(new Set(value.orderedTrackIds).size===previous.tracks.length &&
            value.orderedTrackIds.every(id=>byId.has(id))) {
          client.setQueryData<PlaylistDetails>(detailKey,{
            ...previous,
            tracks:value.orderedTrackIds.map((id,index)=>({...byId.get(id)!,position:index}))
          })
        }
      }
      return {detailKey,previous}
    },
    onSuccess:data=>{
      client.setQueryData([...key,'jukebox','playlist',data.playlist.playlistId],data)
      updated(data.playlist.playlistId)
    },
    onError:(_error,_value,context)=>{
      if(context?.previous)client.setQueryData(context.detailKey,context.previous)
      if(context)void client.invalidateQueries({queryKey:context.detailKey})
    }
  })
  const removeTrack=useMutation({mutationFn:({playlistId,trackId}:{playlistId:number;trackId:number})=>
      jukeboxApi.removeTrack(session!,playlistId,trackId),
    onSuccess:(_,value)=>updated(value.playlistId)})
  function submitTrack(event:React.FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (selectedId===null) return
    const id=youtubeId(url)
    if(!id) {
      setValidation('올바른 YouTube 링크를 입력해 주세요.')
      return
    }
    setValidation('')
    add.mutate({playlistId:selectedId,videoId:id})
  }
  return <div className="jukebox-workspace">
    <header className="jukebox-intro"><div><h2><Music2 size={21}/>파티 주크박스</h2>
      <p className="muted">곡 목록은 파티원 모두가 함께 만들고, 음악은 각자 듣습니다.</p></div></header>
    {playlists.isPending && <Loading/>}
    {playlists.error && <Feedback error={playlists.error} retry={()=>void playlists.refetch()}/>}
    {playlists.data && <div className="jukebox-columns">
      <div className="jukebox-toolbar card" aria-label="주크박스 플레이리스트 선택 및 관리">
        <label htmlFor="jukebox-playlist-select"><span className="jukebox-selector-label">플레이리스트</span>
          <select id="jukebox-playlist-select" value={selectedId ?? ''}
            onChange={e=>setSelectedId(Number(e.target.value))} aria-label="플레이리스트 선택">
            {playlists.data.map(p=><option key={p.playlistId} value={p.playlistId}>
              {p.name} ({p.trackCount}곡)
            </option>)}
          </select>
        </label>
        <details className="jukebox-manage-menu"><summary className="button">관리</summary><div className="jukebox-manage-actions">
        <button type="button" className="button jukebox-create-open" disabled={playlists.data.length>=21}
          onClick={()=>setCreateOpen(true)}><Plus size={16}/>새 플레이리스트</button>
        {details.data && !details.data.playlist.isDefault && <div className="jukebox-toolbar-management">
          <button type="button" className="button small" disabled={rename.isPending} onClick={()=>{
            const name=window.prompt('변경할 플레이리스트 이름',details.data!.playlist.name)
            if(name?.trim())rename.mutate({playlistId:details.data!.playlist.playlistId,name:name.trim()})
          }}><Pencil size={14}/>이름 변경</button>
          <button type="button" className="button small" disabled={remove.isPending} onClick={()=>{
            if(window.confirm('이 플레이리스트와 수록된 곡을 모두 삭제할까요?'))remove.mutate(details.data!.playlist.playlistId)
          }}><Trash2 size={14}/>삭제</button>
        </div>}
        </div></details>
      </div>
      {create.error && <Feedback error={create.error}/>}
      {rename.error && <Feedback error={rename.error}/>}
      {remove.error && <Feedback error={remove.error}/>}
      <div className="jukebox-detail">
        {details.isPending && <Loading/>}
        {details.error && <Feedback error={details.error} retry={()=>void details.refetch()}/>}
        {details.data && <JukeboxPlayer key={selectedId} playlistId={selectedId!} tracks={details.data.tracks}
          onAdd={()=>setAddOpen(true)}
          onEdit={track=>{setEditing(track);setEditTitle(track.title);setEditArtist(track.artist)}}
          onReorder={orderedTrackIds=>reorder.mutate({
            playlistId:details.data!.playlist.playlistId,orderedTrackIds,expectedOrderVersion:details.data!.playlist.orderVersion
          })}
          reordering={reorder.isPending}
          onRemove={trackId=>{if(window.confirm('플레이리스트에서 이 곡을 제거할까요?'))
            removeTrack.mutate({playlistId:details.data!.playlist.playlistId,trackId})}}
          removing={removeTrack.isPending}/>}
        {removeTrack.error && <Feedback error={removeTrack.error}/>}
        {reorder.error && <Feedback error={reorder.error}/>}
        {edit.error && <Feedback error={edit.error}/>}
      </div>
    </div>}
    {createOpen && <Modal title="새 플레이리스트" onClose={()=>{if(!create.isPending)setCreateOpen(false)}}>
      <form className="jukebox-create-modal" onSubmit={e=>{e.preventDefault();if(createName.trim())create.mutate()}}>
        <label>플레이리스트 이름<input autoFocus value={createName} required maxLength={80}
          onChange={e=>setCreateName(e.target.value)} placeholder="예: 주말 게임 음악"/></label>
        <div className="jukebox-modal-actions">
          <button type="button" className="button" disabled={create.isPending} onClick={()=>setCreateOpen(false)}>취소</button>
          <button type="submit" className="button primary" disabled={create.isPending||!createName.trim()}>
            {create.isPending?'생성 중…':'플레이리스트 만들기'}</button>
        </div>
      </form>
    </Modal>}
    {addOpen && selectedId !== null && details.data && <Modal title={details.data.playlist.name + ' · 곡 추가'}
      onClose={() => { if (!add.isPending) {setAddOpen(false);setValidation('')} }}>
      <div className="jukebox-add-dialog">
        <p className="jukebox-add-target">추가할 플레이리스트: <strong>{details.data.playlist.name}</strong></p>
        <p className="muted small-text">YouTube 링크만 입력하면 제목과 채널 이름을 자동으로 가져옵니다. 조회할 수 없다면 임시 제목으로 등록되고 나중에 수정할 수 있습니다.</p>
        <form onSubmit={submitTrack} className="jukebox-track-form">
          <label>YouTube 영상 링크<input aria-label="YouTube 영상 링크" autoFocus value={url}
            onChange={e=>{setUrl(e.target.value);setValidation('')}}
            placeholder="https://www.youtube.com/watch?v=..." required/></label>
          {validation&&<p role="alert" className="feedback error">{validation}</p>}
          {add.error&&<Feedback error={add.error}/>}
          <div className="jukebox-modal-actions">
            <button type="button" className="button" disabled={add.isPending}
              onClick={()=>{setAddOpen(false);setValidation('')}}>취소</button>
            <button className="button primary" type="submit" disabled={add.isPending||details.data.tracks.length>=200}>
              <Plus size={16}/>{add.isPending?'추가 중…':'곡 추가'}</button>
          </div>
        </form>
      </div>
    </Modal>}
    {editing && <Modal title="곡 정보 수정" onClose={()=>{if(!edit.isPending)setEditing(null)}}>
      <form className="jukebox-edit-track-modal" onSubmit={event=>{
        event.preventDefault()
        const title=editTitle.trim()
        if(!title || title.length>200 || editArtist.length>120)return
        edit.mutate({playlistId:editing.playlistId,trackId:editing.trackId,title,artist:editArtist.trim()})
      }}>
        <p className="muted small-text">영상 링크는 유지하면서 곡 제목과 아티스트를 수정합니다.</p>
        <label>곡 제목<input aria-label="수정할 곡 제목" autoFocus required maxLength={200}
          value={editTitle} onChange={event=>setEditTitle(event.target.value)}/></label>
        <label>아티스트 (선택)<input aria-label="수정할 아티스트" maxLength={120}
          value={editArtist} onChange={event=>setEditArtist(event.target.value)}/></label>
        <div className="jukebox-modal-actions">
          <button type="button" className="button" disabled={edit.isPending} onClick={()=>setEditing(null)}>취소</button>
          <button type="submit" className="button primary"
            disabled={edit.isPending||!editTitle.trim()||editTitle.trim().length>200||editArtist.length>120}>
            {edit.isPending?'저장 중…':'저장'}</button>
        </div>
      </form>
    </Modal>}
  </div>
}
