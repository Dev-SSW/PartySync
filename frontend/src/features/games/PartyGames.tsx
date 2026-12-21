import { useEffect, useRef, useState } from 'react'
import { Check, Dices, RotateCw, Send, Trash2, Plus, ListTree, UsersRound } from 'lucide-react'
import { useMutation, useQueryClient } from '@tanstack/react-query'
import { useGroupSession } from '../member/Auth'
import { chatApi } from '../chat/api'
import { Feedback } from '../../components/Feedback'
import { generateLadder, ladderPath, randomBelow, shareText, wheelTarget, type Ladder } from './logic'
import { TeamBalancer } from './TeamBalancer'
import './games.css'

type GameMode = 'wheel'|'ladder'
export type PartyGameMode=GameMode|'balance'
interface HistoryRow { id:string; mode: GameMode; summary: string; at: string }
const palette=['#805ad5','#2d9ca5','#a56da8','#ca8e56','#628bc5','#65a47e','#ad707c','#6479a8','#ad926d','#8b6fba','#58a0a8','#ad6898']
function editable(items:string[], set:(value:string[])=>void, min:number,max:number,base:string,disabled:boolean) {
  return <div className="game-options">{items.map((v,i)=><div key={i} className="game-option">
    <label>{base} {i+1}<input aria-label={base+' '+(i+1)} value={v} maxLength={60} disabled={disabled}
      onChange={event=>set(items.map((x,j)=>j===i?event.target.value:x))}/></label>
    <button type="button" className="button small" aria-label={base+' '+(i+1)+' 삭제'}
      disabled={items.length<=min||disabled} onClick={()=>set(items.filter((_,j)=>i!==j))}><Trash2 size={15}/></button>
  </div>)}
  <button type="button" className="button small" disabled={items.length>=max||disabled} onClick={()=>set([...items,''])}>
    <Plus size={15}/>{base} 추가 ({items.length}/{max})</button></div>
}

export function PartyGames({mode:controlledMode,onModeChange}:{mode?:PartyGameMode;onModeChange?:(mode:PartyGameMode)=>void}={}) {
  const {session,key}=useGroupSession()
  const client=useQueryClient()
  const [localMode,setLocalMode]=useState<PartyGameMode>('wheel')
  const mode=controlledMode??localMode
  function setMode(next:PartyGameMode){
    if(next===mode)return
    if(onModeChange)onModeChange(next)
    else setLocalMode(next)
  }
  const [wheelItems,setWheelItems]=useState(['첫 번째 선택지','두 번째 선택지','세 번째 선택지','네 번째 선택지'])
  const [names,setNames]=useState(['참가자 1','참가자 2','참가자 3','참가자 4'])
  const [outcomes,setOutcomes]=useState(['당첨','다음 기회','간식 담당','면제'])
  const [angle,setAngle]=useState(0)
  const angleRef=useRef(0)
  const timer=useRef<ReturnType<typeof setTimeout>|null>(null)
  const [spinning,setSpinning]=useState(false)
  const [wheelResult,setWheelResult]=useState<string|null>(null)
  const [ladder,setLadder]=useState<Ladder|null>(null)
  const [chosen,setChosen]=useState<number|null>(null)
  const [ladderDrawing,setLadderDrawing]=useState(false)
  const [ladderComplete,setLadderComplete]=useState(false)
  const [ladderBusy,setLadderBusy]=useState(false)
  const revealed=useRef<Set<number>>(new Set())
  const ladderTimers=useRef<ReturnType<typeof setTimeout>[]>([])
  const [history,setHistory]=useState<HistoryRow[]>([])
  const [shared,setShared]=useState<string[]>([])
  const [error,setError]=useState('')
  useEffect(()=>()=>{if(timer.current)clearTimeout(timer.current)
    ladderTimers.current.forEach(clearTimeout)
  },[])
  function clearLadderAnimation() {
    ladderTimers.current.forEach(clearTimeout)
    ladderTimers.current=[]
    setLadderDrawing(false)
    setLadderComplete(false)
    setLadderBusy(false)
  }
  function record(kind:GameMode,summary:string) {
    setHistory(previous=>[{id:crypto.randomUUID(),mode:kind,summary,at:new Date().toISOString()},...previous].slice(0,20))
  }
  function spin() {
    if(spinning||wheelItems.length<2||wheelItems.length>12||wheelItems.some(x=>!x.trim())) {
      setError('돌림판 선택지를 2~12개, 각각 1자 이상 입력해 주세요.');return
    }
    setError('');setWheelResult(null);setSpinning(true)
    const selected=randomBelow(wheelItems.length)
    const end=wheelTarget(angleRef.current,selected,wheelItems.length)
    angleRef.current=end;setAngle(end)
    const value=wheelItems[selected].trim()
    timer.current=setTimeout(()=>{
      setSpinning(false);setWheelResult(value);record('wheel','돌림판 결과: '+value);timer.current=null
    },4200)
  }
  function generate() {
    if(names.length<2||names.length>8||names.length!==outcomes.length||
       names.some(x=>!x.trim())||outcomes.some(x=>!x.trim())||
       new Set(names.map(x=>x.trim().toLowerCase())).size!==names.length) {
      setError('사다리는 서로 다른 참가자 2~8명과 같은 수의 결과를 입력해 주세요.');return
    }
    setError('')
    clearLadderAnimation()
    setLadder(generateLadder(names.map(x=>x.trim()),outcomes.map(x=>x.trim())))
    revealed.current.clear()
    setChosen(null)
  }
  function reveal(index:number) {
    if(!ladder || ladderBusy)return
    if(chosen===index && ladderComplete)return
    clearLadderAnimation()
    setChosen(index)
    setLadderBusy(true)
    const reduceMotion=typeof window.matchMedia==='function' &&
      window.matchMedia('(prefers-reduced-motion: reduce)').matches
    const finish=()=>{
      setLadderComplete(true)
      setLadderBusy(false)
      if (!revealed.current.has(index)) {
        revealed.current.add(index)
        const summary=ladder.participants[index]+' → '+ladder.outcomes[ladder.endColumns[index]]
        record('ladder','사다리 결과: '+summary)
      }
    }
    if(reduceMotion){setLadderDrawing(true);finish();return}
    ladderTimers.current=[
      setTimeout(()=>setLadderDrawing(true),30),
      setTimeout(finish,1750),
    ]
  }
  const send=useMutation({
    mutationFn:(row:HistoryRow)=>chatApi.send(session!,shareText(row.mode,row.summary),row.id),
    onSuccess:(_message,row)=>{setShared(previous=>[...previous,row.id]);void client.invalidateQueries({queryKey:[...key,'chat']})},
  })
  const sector=360/wheelItems.length
  const gradient='conic-gradient('+wheelItems.map((_,i)=>palette[i%palette.length]+' '+(i*sector)+'deg '+((i+1)*sector)+'deg').join(',')+')'
  return <section className="party-games">
    <header className="party-page-heading"><div className="games-intro"><h2><Dices size={21}/>파티 놀이</h2></div>
    <div className="games-mode" role="group" aria-label="파티 놀이 선택">
      <button type="button" className={mode==='wheel'?'active':''} onClick={()=>{setMode('wheel');setError('')}}><RotateCw size={16} aria-hidden="true"/>돌림판</button>
      <button type="button" className={mode==='ladder'?'active':''} onClick={()=>{setMode('ladder');setError('')}}><ListTree size={16} aria-hidden="true"/>사다리 타기</button>
      <button type="button" className={mode==='balance'?'active':''} onClick={()=>{setMode('balance');setError('')}}><UsersRound size={16} aria-hidden="true"/>팀 밸런서</button>
    </div></header>
    {mode==='wheel'?<div className="game-layout">
      <section className="card game-editor"><h3>돌림판 선택지</h3>
        <p className="muted small-text">2~12개 선택지를 같은 확률로 추첨합니다.</p>
        {editable(wheelItems,v=>{setWheelItems(v);setWheelResult(null)},2,12,'선택지',spinning)}
        <button className="button primary" disabled={spinning} onClick={spin}>
          <RotateCw size={16}/>{spinning?'돌리는 중…':'돌림판 시작'}
        </button>
      </section>
      <section className="card game-visual" aria-label="돌림판">
        <div className="wheel-pointer" aria-hidden="true"/>
        <div className="wheel-face" style={{background:gradient,transform:'rotate('+angle+'deg)',
          transition:spinning?'transform 4.2s cubic-bezier(.11,.77,.13,1)':'none'}}
          aria-hidden="true"><span className="wheel-center"/></div>
        <ol className="game-legend">{wheelItems.map((label,i)=><li key={i}>
          <span style={{background:palette[i%palette.length]}}/><span>{label || '선택지 '+(i+1)}</span></li>)}</ol>
        <p className="game-outcome" role="status">{spinning?'추첨 중…':wheelResult?'결과: '+wheelResult:'돌림판을 돌려 결과를 확인하세요.'}</p>
      </section>
    </div>:mode==='ladder'?<div className="game-layout ladder-layout">
      <section className="card game-editor game-ladder-editor" aria-label="사다리 설정">
        <h3>사다리 참가자·결과 설정</h3><p className="muted small-text">참가자와 결과를 각각 2~8개로 맞춰 주세요.</p>
        <div className="game-paired-edit"><div>{editable(names,v=>{clearLadderAnimation();setNames(v);setLadder(null);setChosen(null)},2,8,'참가자',false)}</div>
          <div>{editable(outcomes,v=>{clearLadderAnimation();setOutcomes(v);setLadder(null);setChosen(null)},2,8,'결과',false)}</div></div>
        <button type="button" className="button primary" onClick={generate}><RotateCw size={16}/>시작</button>
      </section>
      <section className="card game-visual ladder-card" aria-label="사다리 화면">
        {ladder?<><div className="ladder-labels" style={{gridTemplateColumns:'repeat('+ladder.participants.length+',minmax(0,1fr))'}}>
          {ladder.participants.map((v,i)=><button type="button" key={i} className={chosen===i?'active':''}
            aria-label={v+' 결과 확인'} disabled={ladderBusy} onClick={()=>reveal(i)}>{v}</button>)}</div>
          <svg className="ladder-svg" viewBox="0 0 1000 600" role="img" aria-label="랜덤 사다리 연결">
            {ladder.participants.map((_,i)=><line key={'line'+i}
              x1={(i+1)*1000/(ladder.participants.length+1)} y1="60"
              x2={(i+1)*1000/(ladder.participants.length+1)} y2="540"
              stroke="#8d7ba2" strokeWidth="4"/>)}
            {ladder.rungs.flatMap((rungs,row)=>rungs.map(col=><line key={row+'-'+col}
              x1={(col+1)*1000/(ladder.participants.length+1)}
              x2={(col+2)*1000/(ladder.participants.length+1)}
              y1={80+row*420/ladder.rungs.length} y2={80+row*420/ladder.rungs.length}
              stroke="#b5a0cc" strokeWidth="5"/>))}
            {chosen!==null&&(()=>{
              const points=ladderPath(ladder,chosen)
              const total=points.slice(1).reduce((sum,p,i)=>sum+
                Math.hypot(p.x-points[i].x,p.y-points[i].y),0)
              return <polyline className="ladder-highlight-path" fill="none" stroke="#ca8cff" strokeWidth="12"
                strokeLinecap="round" strokeLinejoin="round"
                strokeDasharray={total+' '+total}
                strokeDashoffset={ladderDrawing?0:total}
                style={{transition:ladderDrawing?'stroke-dashoffset 1.7s linear':'none'}}
                points={points.map(v=>v.x+','+v.y).join(' ')}/>
            })()}
          </svg>
          <div className="ladder-labels results" style={{gridTemplateColumns:'repeat('+ladder.outcomes.length+',minmax(0,1fr))'}}>
            {ladder.outcomes.map((v,i)=><span key={i}>{v}</span>)}</div>
          <p className="game-outcome" role="status">{chosen===null?'상단 참가자를 눌러 사다리 경로를 따라가 보세요.':
            ladderComplete ? ladder.participants[chosen]+' → '+ladder.outcomes[ladder.endColumns[chosen]] :
              '경로를 따라 결과 확인 중…'}</p>
          <details className="ladder-all"><summary>전체 결과 보기 (즉시)</summary><ul>{ladder.participants.map((name,i)=>
            <li key={i}>{name} → {ladder.outcomes[ladder.endColumns[i]]}</li>)}</ul></details>
        </>:<p className="muted">사다리를 생성하면 참가자별 경로와 결과를 확인할 수 있습니다.</p>}
      </section>
    </div>:<TeamBalancer/>}
    {error&&<p className="feedback error" role="alert">{error}</p>}
    {mode!=='balance' && <section className="card game-history"><div className="game-history-heading"><h3>결과 기록</h3>
      <button type="button" className="button small" disabled={!history.length} onClick={()=>{setHistory([]);setShared([])}}>기록 비우기</button></div>
      <p className="small-text muted">결과는 현재 화면에만 저장되며 새로고침하면 사라집니다.</p>
      {history.length===0?<p className="muted">아직 실행한 게임이 없습니다.</p>:<ul>{history.map(row=><li key={row.id}>
        <span><strong>{row.summary}</strong><time dateTime={row.at}>{new Date(row.at).toLocaleTimeString('ko-KR')}</time></span>
        <button type="button" className="button small" disabled={send.isPending||shared.includes(row.id)}
          onClick={()=>send.mutate(row)}>{shared.includes(row.id)?<><Check size={15}/>공유됨</>:<><Send size={15}/>채팅에 공유</>}</button>
      </li>)}</ul>}
      {send.error&&<Feedback error={send.error}/>}
      {send.isSuccess&&<p className="feedback success" role="status">파티 공용 대화방에 결과를 공유했습니다.</p>}
    </section>}
  </section>
}
