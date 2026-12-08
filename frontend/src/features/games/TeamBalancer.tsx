import { useMemo, useState } from 'react'
import { useMutation, useQueryClient } from '@tanstack/react-query'
import { AlertTriangle, ArrowLeft, ArrowLeftRight, Check, Copy, RotateCcw, Send, Shuffle, UsersRound } from 'lucide-react'
import { useGroupSession } from '../member/Auth'
import { chatApi } from '../chat/api'
import { Feedback } from '../../components/Feedback'
import {
  BALANCE_LABELS, DIVISIONS, TIER_LABELS, TIERS, balanceRating,
  calculateTeamAssignments, comparableAssignments, needsDivision, playerRankLabel,
  teamResultText, validateTeamPlayers, type Division, type TeamAssignment, type TeamPlayer, type Tier,
} from './teamBalanceLogic'
import './teamBalancer.css'

const emptyPlayers = (): TeamPlayer[] => Array.from({ length: 10 }, (_, index) => ({
  id: index + 1, name: '', tier: 'GOLD', division: 'IV',
}))
const examplePlayers = (): TeamPlayer[] => {
  const ranks: { tier: Tier; division: Division | null }[] = [
    { tier: 'EMERALD', division: 'IV' }, { tier: 'PLATINUM', division: 'II' },
    { tier: 'GOLD', division: 'I' }, { tier: 'SILVER', division: 'II' },
    { tier: 'BRONZE', division: 'I' }, { tier: 'PLATINUM', division: 'I' },
    { tier: 'GOLD', division: 'II' }, { tier: 'GOLD', division: 'IV' },
    { tier: 'SILVER', division: 'I' }, { tier: 'BRONZE', division: 'II' },
  ]
  return ranks.map((rank, index) => ({ id: index + 1, name: '참가자 ' + (index + 1), ...rank }))
}
function TeamCard({ title, variant, roster, total }: {
  title: string; variant: 'blue' | 'red'; roster: TeamPlayer[]; total: number
}) {
  return <section className={'card team-roster ' + variant} aria-label={title}>
    <header><div className="team-roster-heading"><span className="team-roster-icon" aria-hidden="true"><UsersRound size={19}/></span>
      <h4>{title}</h4></div><div className="team-roster-meta"><span className="team-size">5명</span><strong>평균 {(total / 5).toFixed(0)}점</strong></div></header>
    <ol>{roster.map((player, index) => <li key={player.id}>
      <span className="team-roster-number">{index + 1}</span>
      <strong>{player.name}</strong>
      <span className="team-rank" data-tier={player.tier}>{playerRankLabel(player)}</span>
    </li>)}</ol>

  </section>
}
export function TeamBalancer() {
  const { session, key } = useGroupSession()
  const client = useQueryClient()
  const [players, setPlayers] = useState<TeamPlayer[]>(emptyPlayers)
  const [assignments, setAssignments] = useState<TeamAssignment[]>([])
  const [index, setIndex] = useState(0)
  const [swapped, setSwapped] = useState(false)
  const [error, setError] = useState('')
  const [copyNotice, setCopyNotice] = useState('')
  const [shared, setShared] = useState(false)
  const [shareId, setShareId] = useState(() => crypto.randomUUID())
  const choices = useMemo(() => comparableAssignments(assignments), [assignments])
  const selected = choices[index] || null
  const filled = players.filter(player => player.name.trim()).length
  const rating = selected ? balanceRating(selected.gapPercent) : null
  const share = useMutation({
    mutationFn: ({ text, id }: { text: string; id: string }) => chatApi.send(session!, text, id),
    onSuccess: () => {
      setShared(true)
      void client.invalidateQueries({ queryKey: [...key, 'chat'] })
    },
  })
  function clearShareStatus() {
    setShared(false)
    setCopyNotice('')
    setShareId(crypto.randomUUID())
    share.reset()
  }
  function changePlayer(id: number, patch: Partial<TeamPlayer>) {
    setPlayers(old => old.map(player => player.id === id ? { ...player, ...patch } : player))
    setError('')
  }
  function generate() {
    const problem = validateTeamPlayers(players)
    if (problem) { setError(problem); return }
    setAssignments(calculateTeamAssignments(players))
    setIndex(0)
    setSwapped(false)
    setError('')
    clearShareStatus()
  }
  function reroll() {
    if (choices.length <= 1 || share.isPending) return
    setIndex(previous => (previous + 1) % choices.length)
    setSwapped(false)
    clearShareStatus()
  }
  async function copy() {
    if (!selected) return
    try {
      await navigator.clipboard.writeText(teamResultText(selected, swapped))
      setCopyNotice('팀 구성 결과를 복사했습니다.')
    } catch {
      setCopyNotice('복사에 실패했습니다. 브라우저의 클립보드 권한을 확인해 주세요.')
    }
  }
  const blue = selected && (swapped ? selected.red : selected.blue)
  const red = selected && (swapped ? selected.blue : selected.red)
  return <section className="team-balancer" aria-label="팀 밸런서">
    {!selected && <div className="team-balancer-heading"><div><h3>팀 밸런서</h3>
      <p className="muted small-text">티어를 기준으로 참가자 10명을 두 팀으로 균형 있게 나눕니다. 포지션은 고려하지 않습니다.</p></div>
      <span className="team-mode-badge">10명 · 5:5</span></div>}
    {!selected ? <div className="team-input-layout">
      <section className="card team-player-editor" aria-label="참가자 입력">
        <div className="team-editor-header"><div><h4>참가자 입력</h4>
          <p className="muted small-text">이름과 티어를 입력해 주세요. <strong>{filled}/10명</strong> 입력</p></div>
          <div className="team-editor-tools"><button type="button" className="button small" onClick={() => { setPlayers(examplePlayers()); setError('') }}>예시 입력</button>
            <button type="button" className="button small" onClick={() => { setPlayers(emptyPlayers()); setError('') }}><RotateCcw size={15}/>입력 초기화</button></div></div>
        <div className="team-player-grid">{players.map((player, position) => <div className="team-player-row" key={player.id}>
          <span className="team-player-index">{String(position + 1).padStart(2, '0')}</span>
          <label className="team-player-name">이름<input aria-label={`참가자 ${position + 1} 이름`}
            value={player.name} maxLength={20} placeholder={`참가자 ${position + 1}`}
            onChange={event => changePlayer(player.id, { name: event.target.value })}/></label>
          <label className="team-player-tier">티어<select aria-label={`참가자 ${position + 1} 티어`}
            value={player.tier} onChange={event => {
              const tier = event.target.value as Tier
              changePlayer(player.id, { tier, division: needsDivision(tier) ? (player.division || 'IV') : null })
            }}>{TIERS.map(tier => <option key={tier} value={tier}>{TIER_LABELS[tier]}</option>)}</select></label>
          <label className="team-player-division">단계<select aria-label={`참가자 ${position + 1} 단계`}
            disabled={!needsDivision(player.tier)} value={player.division || ''}
            onChange={event => changePlayer(player.id, { division: event.target.value as Division })}>
            {!needsDivision(player.tier) ? <option value="">없음</option> :
              DIVISIONS.map(division => <option key={division} value={division}>{division}</option>)}</select></label>
        </div>)}</div>
        {error && <p className="feedback error" role="alert">{error}</p>}
        <div className="team-editor-footer"><p className="muted small-text">이름과 티어는 이 화면에서만 사용하며 서버에 저장하지 않습니다.</p>
          <button type="button" className="button primary" onClick={generate}><Shuffle size={17}/>팀 자동 구성하기</button></div>
      </section>
      <aside className="card team-guide" aria-label="팀 밸런서 이용 안내"><h4>이용 방법</h4>
        <ol><li><strong>참가자 10명 입력</strong><span>이름, 티어와 세부 단계를 설정합니다.</span></li>
          <li><strong>팀 자동 구성</strong><span>126개 조합의 두 팀 점수 차이를 비교합니다.</span></li>
          <li><strong>결과 확인·공유</strong><span>다시 나누거나 파티 채팅에 공유할 수 있습니다.</span></li></ol>
        <div className="team-guide-rule"><h4>티어 점수 기준</h4><p>아이언~다이아몬드는 IV~I 단계를 반영합니다. 마스터 이상은 각 티어의 고정 점수를 사용합니다.</p>
          <p className="muted small-text">공식 MMR이나 승률 예측이 아닌 자체 참고 점수입니다.</p></div>
        <div className="team-guide-rule"><h4>밸런스 평가</h4><p><span className="team-dot very-good"/>0~5% 매우 균형</p>
          <p><span className="team-dot good"/>5~10% 양호</p><p><span className="team-dot caution"/>10~20% 다소 불균형</p>
          <p><span className="team-dot poor"/>20% 초과 불균형</p></div>
      </aside>
    </div> : <div className="team-results">
      <div className="team-result-title"><div><h4>팀 구성 결과</h4></div>
        <span className={'team-rating ' + rating}>{BALANCE_LABELS[rating!]}</span></div>
      <div className="team-results-grid">
        <TeamCard title="블루팀" variant="blue" roster={blue!} total={swapped ? selected.redTotal : selected.blueTotal}/>
        <TeamCard title="레드팀" variant="red" roster={red!} total={swapped ? selected.blueTotal : selected.redTotal}/>
      </div>
      <section className={'card team-summary ' + rating} aria-label="팀 밸런스 평가" role="status">
        <div className="team-summary-top"><span>팀 평균 점수 격차</span><strong>{selected.gapPercent.toFixed(1)}%</strong></div>
        <div className="team-summary-track" aria-hidden="true"><span style={{ width: Math.min(100, selected.gapPercent * 5) + '%' }}/></div>
        <p>팀 합계 차이 {selected.gap}점 · {BALANCE_LABELS[rating!]} · 비교한 전체 조합 126개</p>
        {rating === 'very-good' || rating === 'good' ? <p>두 팀의 평균 점수가 비슷합니다. 실제 경기 실력과 결과는 다를 수 있습니다.</p> : null}
        <small>이 수치는 자체 티어 환산 점수로, 공식 MMR·실제 승률이 아닙니다.</small>
      </section>
      {(rating === 'poor' || rating === 'caution') && <div className="team-warning-banner" role="alert"><AlertTriangle size={18}/>
        {rating === 'poor' ? '가능한 조합을 비교했지만 균형 기준을 충족하지 못했습니다. 참가자 또는 티어를 조정해 보세요.' : '두 팀의 점수 차이가 있습니다. 구성 결과를 확인해 주세요.'}
      </div>}
      <div className="team-result-actions"><button type="button" className="button" disabled={choices.length <= 1 || share.isPending} onClick={reroll}><Shuffle size={16}/>다시 나누기</button>
        <button type="button" className="button" disabled={share.isPending} onClick={() => { setSwapped(value => !value); clearShareStatus() }}><ArrowLeftRight size={16}/>팀 교환</button>
        <button type="button" className="button" onClick={() => void copy()}><Copy size={16}/>결과 복사</button>
        <button type="button" className="button primary" disabled={share.isPending || shared} onClick={() => {
          share.mutate({ text: teamResultText(selected, swapped).slice(0, 500), id: shareId })
        }}>{shared ? <><Check size={16}/>공유됨</> : <><Send size={16}/>{share.isPending ? '공유 중…' : '채팅에 공유'}</>}</button>
        <button type="button" className="button" disabled={share.isPending}
          onClick={() => { setAssignments([]); setIndex(0); setError(''); clearShareStatus() }}><ArrowLeft size={16}/>참가자 수정</button></div>
      {choices.length <= 1 && <p className="muted small-text">현재 허용 범위에서 다른 균형 조합이 없습니다. 참가자나 티어를 조정해 주세요.</p>}
      {copyNotice && <p className="muted small-text" role="status">{copyNotice}</p>}
      {share.error && <Feedback error={share.error}/>}
      {shared && <p className="feedback success" role="status">파티 공용 대화방에 팀 구성을 공유했습니다.</p>}
      <p className="muted small-text">팀 구성 결과는 새로고침 시 사라집니다. 필요한 경우 복사하거나 채팅에 공유하세요.</p>
    </div>}
  </section>
}
