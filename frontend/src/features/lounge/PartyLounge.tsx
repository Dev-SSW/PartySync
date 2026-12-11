import { useLocation, useSearchParams } from 'react-router-dom'
import { Music2, Dices } from 'lucide-react'
import { isAndroidStandalonePwa } from '../pwa/navigation'
import { Jukebox } from '../jukebox/Jukebox'
import { PartyGames } from '../games/PartyGames'
import './lounge.css'
export function PartyLounge() {
  const [params,setParams]=useSearchParams()
  const location=useLocation()
  const games=params.get('tab')==='games'
  return <section className="page party-lounge">
    <header className="lounge-head"><h1>파티 라운지</h1><p className="muted">음악을 공유하고 파티원들과 가볍게 즐기는 공간입니다.</p></header>
    <div className="lounge-tabs" role="group" aria-label="파티 라운지 메뉴">
      <button type="button" className={!games?'active':''} onClick={()=>setParams({}, {replace:isAndroidStandalonePwa(),state:location.state})}><Music2 size={18}/>주크박스</button>
      <button type="button" className={games?'active':''} onClick={()=>setParams({tab:'games'}, {replace:isAndroidStandalonePwa(),state:location.state})}><Dices size={18}/>파티 놀이</button>
    </div>
    {games?<PartyGames/>:<Jukebox/>}
  </section>
}
