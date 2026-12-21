import { useLocation, useSearchParams } from 'react-router-dom'
import { Music2, Dices } from 'lucide-react'
import { isAndroidStandalonePwa } from '../pwa/navigation'
import { Jukebox } from '../jukebox/Jukebox'
import { PartyGames, type PartyGameMode } from '../games/PartyGames'
import './lounge.css'
export function PartyLounge() {
  const [params,setParams]=useSearchParams()
  const location=useLocation()
  const games=params.get('tab')==='games'
  const android=isAndroidStandalonePwa()
  const game=params.get('game')
  const mode:PartyGameMode=game==='ladder'||game==='balance'?game:'wheel'
  function selectGame(next:PartyGameMode){
    const updated=new URLSearchParams({tab:'games'})
    if(next!=='wheel')updated.set('game',next)
    setParams(updated,{state:location.state})
  }
  return <section className="page party-lounge">
    <header className="lounge-head party-page-heading"><div><h1><Music2 size={27} aria-hidden="true"/>파티 라운지</h1><p className="muted">음악을 공유하고 파티 놀이를 즐기세요.</p></div>
    <div className="lounge-tabs" role="group" aria-label="파티 라운지 메뉴">
      <button type="button" className={!games?'active':''} onClick={()=>setParams({}, {replace:isAndroidStandalonePwa(),state:location.state})}><Music2 size={18}/>주크박스</button>
      <button type="button" className={games?'active':''} onClick={()=>setParams({tab:'games'}, {replace:isAndroidStandalonePwa(),state:location.state})}><Dices size={18}/>파티 놀이</button>
    </div></header>
    {games?<PartyGames mode={android?mode:undefined} onModeChange={android?selectGame:undefined}/>:<Jukebox/>}
  </section>
}
