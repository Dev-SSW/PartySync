import { useMutation } from '@tanstack/react-query'
import { Check, Plus, Star, UsersRound } from 'lucide-react'
import { Link, useNavigate } from 'react-router-dom'
import { AdaptivePanel } from '../../components/AdaptivePanel'
import { Feedback, Loading } from '../../components/Feedback'
import { useAccount } from '../account/AccountAuth'
import { useDefaultParty } from './defaultPartyStorage'
import { usePartyEntry } from './usePartyEntry'
import { accessDenied, usePartyList, type Party } from './usePartyList'

export function PartySwitcher({ groupId, anchor, onClose }: {
  groupId: number; anchor: HTMLElement | null; onClose: () => void
}) {
  const list = usePartyList(), enter = usePartyEntry(), account = useAccount(), navigate = useNavigate()
  const defaults = useDefaultParty(account.account?.user.userId, !account.restoring && (!account.account || account.ready))
  const entry = useMutation({ mutationFn: (party: Party) => enter(party),
    onSuccess: id => { onClose(); navigate(`/groups/${id}`) },
    onError: error => { if (accessDenied(error)) list.retry() } })
  return <AdaptivePanel title="파티 선택" anchor={anchor} onClose={() => { if (!entry.isPending) onClose() }}>
    <p className="small-text muted">참여 중인 파티로 이동</p>
    {list.waiting && <Loading />}
    {list.error && <Feedback error={list.error} retry={list.retry} />}
    {entry.error && <Feedback error={entry.error} />}
    <div className="party-switch-list" aria-label="참여 중인 파티">
      {[...list.parties].sort((a, b) => Number(b.groupId === groupId) - Number(a.groupId === groupId)).map(party => <button type="button" key={party.groupId} className={`party-choice ${party.groupId === groupId ? 'current' : ''}`}
        aria-current={party.groupId === groupId ? 'true' : undefined} disabled={entry.isPending}
        onClick={() => { if (party.groupId === groupId) onClose(); else entry.mutate(party) }}>
        <span className="party-icon"><UsersRound size={24} /></span>
        <span className="party-choice-copy"><strong>{party.name}</strong><span>{party.nickname} · {party.role === 'OWNER' ? '파티장' : '멤버'}{party.kind === 'guest' && ' · 비회원 참여'}</span>
          {defaults.id === party.groupId && <span className="default-badge"><Star size={12} />기본 파티</span>}</span>
        {party.groupId === groupId && <Check size={20} aria-label="현재 파티" />}
      </button>)}
      {!list.waiting && !list.error && !list.parties.length && <p className="muted">참여 중인 파티가 없습니다.</p>}
    </div>
    <div className="panel-footer">
      <Link to="/groups/new" onClick={onClose}><Plus size={18} />새 파티 만들기</Link>
      <Link to="/account/groups" onClick={onClose}><UsersRound size={18} />전체 파티 관리</Link>
      <p className="small-text muted">파티를 전환해도 기본 파티 설정은 변경되지 않습니다.</p>
    </div>
  </AdaptivePanel>
}
