import { useSearchParams } from 'react-router-dom'
import { Music2, Dices } from 'lucide-react'
import { Jukebox } from '../jukebox/Jukebox'
import './lounge.css'
export function PartyLounge() {
  const [params,setParams]=useSearchParams()
  const games=params.get('tab')==='games'
  return <section className="page party-lounge">
    <header className="lounge-head"><h1>파티 라운지</h1><p className="muted">음악을 공유하고 파티원들과 가볍게 즐기는 공간입니다.</p></header>
    <div className="lounge-tabs" role="group" aria-label="파티 라운지 메뉴">
      <button type="button" className={!games?'active':''} onClick={()=>setParams({})}><Music2 size={18}/>주크박스</button>
      <button type="button" className={games?'active':''} onClick={()=>setParams({tab:'games'})}><Dices size={18}/>파티 놀이</button>
    </div>
    {games?<div className="card lounge-upcoming"><h2>파티 놀이</h2><p className="muted">돌림판과 사다리 타기 기능이 추가될 예정입니다.</p></div>:<Jukebox/>}
  </section>
}
