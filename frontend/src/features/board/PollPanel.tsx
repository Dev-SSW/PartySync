import { useState } from 'react'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { BarChart3, EyeOff } from 'lucide-react'
import { dateOptionLabel } from './boardLabels'
import { deadlineRemaining, useDeadlineClock } from '../../hooks/useDeadlineClock'
import { pollApi } from './pollApi'
import { useGroupSession } from '../member/Auth'
import { ApiError } from '../../api/client'
import { Feedback } from '../../components/Feedback'
import './poll.css'

const date = (value: string) => new Date(value).toLocaleString('ko-KR', {
  timeZone: 'Asia/Seoul', year: 'numeric', month: 'numeric', day: 'numeric',
  hour: '2-digit', minute: '2-digit',
})

export function PollPanel({ postId }: { postId: number }) {
  const { session, key, me } = useGroupSession()
  const client = useQueryClient()
  const now = useDeadlineClock()
  const pollKey = [...key, 'board', 'poll', postId]
  const query = useQuery({
    queryKey: pollKey, queryFn: () => pollApi.get(session!, postId),
    refetchInterval: ({state:{data}}) => {
      if (!data || data.closed) return false
      const remaining = Date.parse(data.closesAt) - Date.now()
      if (!Number.isFinite(remaining)) return false
      return remaining <= 0 ? 5000 : Math.min(2147483000, Math.max(100,remaining+100))
    },
  })
  const [draft, setDraft] = useState<{postId: number; ids: number[]} | null>(null)
  const refreshClosed = (error: Error) => {
    if (error instanceof ApiError && error.status === 409) void client.invalidateQueries({queryKey:pollKey})
  }
  const vote = useMutation({
    mutationFn: (optionIds: number[]) => pollApi.vote(session!, postId, optionIds),
    onSuccess: async result => {
      await client.cancelQueries({queryKey:pollKey})
      client.setQueryData(pollKey,result)
      setDraft(null)
    },
    onError: refreshClosed,
  })
  const close = useMutation({
    mutationFn: () => pollApi.close(session!,postId),
    onSuccess: async result => {
      await client.cancelQueries({queryKey:pollKey})
      client.setQueryData(pollKey,result)
      setDraft(null)
      void client.invalidateQueries({queryKey:[...key,'board','posts']})
    },
    onError: refreshClosed,
  })
  if (query.isPending) return null
  if (query.error) return <div className="card board-poll"><Feedback error={query.error} retry={() => void query.refetch()}/></div>
  if (!query.data) return null
  const poll = query.data
  const selected = draft?.postId === postId ? draft.ids : poll.myOptionIds
  const accepting = !poll.closed && now < Date.parse(poll.closesAt)
  const busy = vote.isPending || close.isPending
  const single = poll.selectionMode === 'SINGLE'
  const anonymous = poll.visibility === 'ANONYMOUS'
  const same = selected.length === poll.myOptionIds.length && selected.every(id => poll.myOptionIds.includes(id))
  const highest = Math.max(0, ...poll.options.map(option => option.voteCount ?? 0))
  const isLeader = (count: number | null) => highest > 0 && count === highest
  const leaders = poll.options.filter(option => isLeader(option.voteCount))
  const otherOptions = poll.options.filter(option => !isLeader(option.voteCount))
  const totalVotes = poll.options.reduce((total, option) => total + (option.voteCount ?? 0), 0)
  const ballotTotal = poll.ballotCount || 0
  const canClose = me.data?.role === 'OWNER' || me.data?.memberId === poll.authorMemberId
  function toggle(id: number) {
    if (busy || !accepting) return
    const ids = single ? [id] : selected.includes(id) ? selected.filter(value => value !== id) : [...selected, id]
    setDraft({postId, ids})
  }
  return <section className="card board-poll" aria-label="게시판 선택지 투표">
    <div className="board-poll-head">
      <h2><BarChart3 size={20}/> 선택지 투표</h2>
      <div className="board-poll-badges">
        <span className="badge">{single ? '단일 선택' : '복수 선택'}</span>
        <span className="badge">{anonymous ? <><EyeOff size={13}/> 익명 투표</> : '공개 투표'}</span>
        <span className="badge">{poll.closed ? '마감' : accepting ? '진행 중' : '마감 확인 중'}</span>
      </div>
    </div>
    <p className="muted small-text">마감: {date(poll.closesAt)}{!poll.closed && ' · ' + deadlineRemaining(poll.closesAt,now)}</p>
    {poll.closed && <h3>투표 결과</h3>}
    {poll.closed && highest === 0 && <p className="muted small-text">득표한 선택지가 없습니다.</p>}
    <div className="board-poll-options">
      {(poll.closed ? leaders : poll.options).map(option => {
        const checked = selected.includes(option.optionId)
        const count = option.voteCount
        const percentage = count === null || totalVotes === 0 ? 0 : (count / totalVotes) * 100
        return <div className={'board-poll-choice' + (poll.resultsVisible && isLeader(count) && (poll.closed || leaders.length === 1) ? ' board-poll-leading' : '')} key={option.optionId}>
          {poll.closed ? <div className="board-poll-result-label">
            <span className="board-poll-choice-name">{dateOptionLabel(option.label)}</span>
            {poll.resultsVisible && <strong>{count ?? 0}표</strong>}
          </div> : <label className={checked ? 'board-poll-selected' : ''}>
            <input type={single ? 'radio' : 'checkbox'} name={'board-poll-'+postId}
              checked={checked} disabled={!accepting || busy}
              onChange={() => toggle(option.optionId)}/>
            <span className="board-poll-choice-name">{dateOptionLabel(option.label)}</span>
            {poll.resultsVisible && <strong>{count ?? 0}표</strong>}
          </label>}
          {poll.resultsVisible &&
            <div className="board-poll-track" aria-hidden="true">
              <span style={{ width: Math.min(100,percentage) + '%' }}/>
            </div>}
          {!anonymous && poll.resultsVisible && option.voters.length > 0 &&
            <p className="muted small-text board-poll-voters">
              응답자: {option.voters.map(voter => voter.nickname).join(', ')}
            </p>}
        </div>
      })}
    </div>
    {poll.closed && otherOptions.length > 0 && <details className="board-poll-closed-options">
      <summary>선택지 보기</summary>
      <ol>{otherOptions.map(option => <li key={option.optionId}>
        <span>{dateOptionLabel(option.label)}</span>{poll.resultsVisible && <strong>{option.voteCount ?? 0}표</strong>}
      </li>)}</ol>
    </details>}
    {anonymous && <p className="muted small-text">응답자 이름을 숨겨요.</p>}
    {poll.resultsVisible && <p className="muted small-text">총 {ballotTotal}명 응답</p>}
    {accepting && <div className="board-poll-actions">
      <button type="button" className="button primary" disabled={busy || !selected.length || same}
        onClick={() => vote.mutate([...selected])}>
        {vote.isPending ? '저장 중…' : poll.myOptionIds.length ? '선택 변경 저장' : '투표하기'}
      </button>
    {canClose &&
      <button type="button" className="button" disabled={busy}
        onClick={() => { if (window.confirm('이 게시판 투표를 마감할까요? 마감 후에는 투표를 변경할 수 없습니다.')) close.mutate() }}>
        {close.isPending ? '마감 중…' : '투표 마감하기'}
      </button>}
    </div>}
    {close.error && <Feedback error={close.error}/>}
    {poll.closed && <p className="feedback">투표가 마감되어 더 이상 응답할 수 없습니다.</p>}
    {vote.isSuccess && !vote.isPending && <p className="feedback success" role="status">투표 응답이 저장되었습니다.</p>}
    {vote.error && <Feedback error={vote.error} retry={accepting && !busy && selected.length ? () => vote.mutate([...selected]) : undefined}/>}
  </section>
}
