import { useState } from 'react'
import { Link } from 'react-router-dom'
import { ArrowLeft, MessageSquare } from 'lucide-react'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { useGroupSession } from '../member/Auth'
import { usePwaParentLink } from '../pwa/usePwaParentLink'
import { useUnsaved } from '../../hooks/useUnsaved'
import { request } from '../../api/client'
import { Feedback, Loading } from '../../components/Feedback'
import './discord.css'

type Settings = {available:boolean;connected:boolean;plannedEnabled:boolean;instantEnabled:boolean;testStatus:string}

export function PartyDiscordSettings(){
  const {session,me,key}=useGroupSession()
  const parent=usePwaParentLink('/groups/'+session!.groupId+'/manage')
  const path='/groups/'+session!.groupId+'/discord'
  const owner=me.data?.role==='OWNER'
  const query=useQuery({queryKey:[...key,'discord'],queryFn:()=>request<Settings>(path,{auth:session!}),enabled:owner,
    refetchInterval:query=>query.state.data?.available && ['PENDING','LEASED'].includes(query.state.data?.testStatus??'')?3000:false})
  return <section className="page management-page">
    <Link className="back-link" {...parent}><ArrowLeft size={16}/>파티 관리로</Link>
    <h1><MessageSquare size={27}/>Discord 연동</h1>
    {!owner?<p className="card" role="alert">파티장만 Discord 연동을 관리할 수 있습니다.</p>:
      query.isPending?<Loading/>:!query.data?<Feedback error={query.error} retry={()=>void query.refetch()}/> :
      <>{query.error&&<Feedback error={query.error} retry={()=>void query.refetch()}/>}<DiscordForm key={session!.revision}
        settings={query.data}/></>}
  </section>
}

function DiscordForm({settings}:{settings:Settings}){
  const {session,key}=useGroupSession(),client=useQueryClient()
  const path='/groups/'+session!.groupId+'/discord',cacheKey=[...key,'discord']
  const [draft,setDraft]=useState<{base: Settings; url: string; planned: boolean; instant: boolean} | null>(null)
  const current = draft ?? { base: settings, url: '', planned: settings.plannedEnabled, instant: settings.instantEnabled }
  const { url, planned, instant } = current
  const [notice,setNotice]=useState('')
  const dirty=!!url.trim()||planned!==current.base.plannedEnabled||instant!==current.base.instantEnabled
  const conflict=dirty && (settings.connected!==current.base.connected || settings.plannedEnabled!==current.base.plannedEnabled || settings.instantEnabled!==current.base.instantEnabled)
  function editDraft(next: typeof current) {
    setDraft(next.url || next.planned !== next.base.plannedEnabled || next.instant !== next.base.instantEnabled ? next : null)
  }
  useUnsaved(dirty,'저장하지 않은 Discord 연결 설정이 있습니다. 이동할까요?')
  const save=useMutation({mutationFn:()=>request<Settings>(path,{auth:session!,method:'PUT',body:{
    webhookUrl:url.trim()||null,plannedEnabled:planned,instantEnabled:instant}}),
    onSuccess:data=>{setDraft(null);setNotice('연동 설정을 저장했습니다.');client.setQueryData(cacheKey,data)}})
  const disconnect=useMutation({mutationFn:()=>request<void>(path,{auth:session!,method:'DELETE'}),
    onSuccess:()=>{setDraft(null);setNotice('연동을 해제했습니다.');client.setQueryData<Settings>(cacheKey,{...settings,connected:false,plannedEnabled:true,instantEnabled:true,testStatus:'NONE'})}})
  const test=useMutation({mutationFn:()=>request<Settings>(path+'/test',{auth:session!,method:'POST'}),
    onSuccess:data=>{setNotice('테스트 전송을 요청했습니다.');client.setQueryData(cacheKey,data)}})
  const busy=save.isPending||disconnect.isPending||test.isPending
  const waiting=['PENDING','LEASED'].includes(settings.testStatus)
  const testLabel:Record<string,string>={NONE:'테스트 전송 없음',PENDING:'전송 대기 중',LEASED:'전송 중',IDLE:'테스트 전송 성공',
    FAILED:'테스트 전송 실패 · 웹훅과 채널 권한을 확인해 주세요.',AMBIGUOUS:'전송 결과를 확인할 수 없습니다. Discord 채널을 확인해 주세요.'}
  return <div className="discord-settings-grid">
    <form className="card discord-settings-card party-edit-form" onSubmit={e=>{e.preventDefault();if(!busy&&!conflict&&settings.available&&(settings.connected||url.trim()))save.mutate()}}>
      <div className="section-head"><h2>웹훅 연결</h2><span className={'badge '+(settings.connected?'discord-connected':'')}>{settings.connected?'연결됨':'미연결'}</span></div>
      {!settings.available&&<p className="feedback" role="status">서버에서 Discord 연동을 사용할 수 없습니다.</p>}
      <label htmlFor="discord-webhook">Webhook URL
        <input id="discord-webhook" type="password" autoComplete="new-password" spellCheck={false} maxLength={300}
          placeholder={settings.connected?'변경할 URL 입력 (선택)':'https://discord.com/api/webhooks/…'}
          disabled={busy||!settings.available} value={url} onChange={e=>editDraft({...current,url:e.target.value})}/>
      </label>
      <p className="muted small-text">저장한 웹훅 주소는 숨겨집니다. 주소를 바꾸면 기존 메시지 갱신이 중단됩니다.</p>
      <h3>자동 전송</h3>
      <label className="discord-toggle"><span>일반 모임 투표</span><input role="switch" type="checkbox" checked={planned} disabled={busy||!settings.available} onChange={e=>editDraft({...current,planned:e.target.checked})}/></label>
      <label className="discord-toggle"><span>즉석 모임 모집</span><input role="switch" type="checkbox" checked={instant} disabled={busy||!settings.available} onChange={e=>editDraft({...current,instant:e.target.checked})}/></label>
      <p className="muted small-text">새 모임만 자동 게시합니다. 전송을 끄면 해당 유형의 기존 게시물 갱신도 중단됩니다.</p>
      {save.error&&<Feedback error={save.error}/>}
      {conflict && <div className="feedback" role="alert">
        <p>다른 곳에서 연동 설정을 변경했습니다. 입력 중인 내용은 그대로입니다.</p>
        <div className="actions wrap">
          <button type="button" className="button" onClick={() => editDraft({
            base: settings, url,
            planned: planned === current.base.plannedEnabled ? settings.plannedEnabled : planned,
            instant: instant === current.base.instantEnabled ? settings.instantEnabled : instant,
          })}>최신 설정으로 계속 편집</button>
          <button type="button" className="button" onClick={() => setDraft(null)}>초안 취소</button>
        </div>
      </div>}
      <div className="actions">
        <button className="button primary" type="submit" disabled={busy||conflict||!settings.available||!dirty||(!settings.connected&&!url.trim())}>{save.isPending?'저장 중…':'저장'}</button>
        {settings.connected&&<button className="button danger" type="button" disabled={busy} onClick={()=>{if(window.confirm('Discord 연동을 해제할까요? 이미 게시된 메시지는 자동 삭제되지 않습니다.'))disconnect.mutate()}}>연동 해제</button>}
      </div>
      {disconnect.error&&<Feedback error={disconnect.error}/>}
    </form>
    <div className="card discord-settings-card">
      <h2>연결 테스트</h2>
      <p role="status">{testLabel[settings.testStatus]??'테스트 전송 없음'}</p>
      <button className="button" disabled={busy||dirty||waiting||!settings.available||!settings.connected} onClick={()=>test.mutate()}>테스트 전송</button>
      {test.error&&<Feedback error={test.error}/>}
      {notice&&<p role="status" className="small-text">{notice}</p>}
      <h3>공유 정보</h3>
      <p className="muted small-text">제목, 예정·마감 시간, 참여 인원, 상태와 상세 링크를 게시합니다. 개인 일정과 응답은 공유하지 않습니다.</p>
      <p className="muted small-text">Discord 채널에 게시된 정보는 연동 해제나 파티 삭제 후에도 자동 삭제되지 않을 수 있습니다. 채널에서 직접 관리해 주세요.</p>
    </div>
  </div>
}
