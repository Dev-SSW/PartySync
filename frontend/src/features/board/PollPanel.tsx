import { useEffect, useState } from 'react'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { BarChart3, EyeOff } from 'lucide-react'
import { pollApi } from './pollApi'
import { useGroupSession } from '../member/Auth'
import { Feedback } from '../../components/Feedback'
import './poll.css'

const date = (value: string) => new Date(value).toLocaleString('ko-KR', {
  timeZone: 'Asia/Seoul', year: 'numeric', month: 'numeric', day: 'numeric',
  hour: '2-digit', minute: '2-digit',
})

export function PollPanel({ postId }: { postId: number }) {
  const { session, key } = useGroupSession()
  const client = useQueryClient()
  const pollKey = [...key, 'board', 'poll', postId]
  const query = useQuery({ queryKey: pollKey, queryFn: () => pollApi.get(session!, postId) })
  const [selected, setSelected] = useState<number[]>([])
  useEffect(() => {
    if (query.data?.myOptionIds) setSelected(query.data.myOptionIds)
  }, [query.data])
  const vote = useMutation({
    mutationFn: (optionIds: number[]) => pollApi.vote(session!, postId, optionIds),
    onSuccess: result => { client.setQueryData(pollKey, result) },
  })
  if (query.isPending) return null
  if (query.error) return <div className="card board-poll"><Feedback error={query.error} retry={() => void query.refetch()}/></div>
  if (!query.data) return null
  const poll = query.data
  const single = poll.selectionMode === 'SINGLE'
  const anonymous = poll.visibility === 'ANONYMOUS'
  const same = selected.length === poll.myOptionIds.length && selected.every(id => poll.myOptionIds.includes(id))
  const ballotTotal = poll.ballotCount || 0
  function toggle(id: number) {
    if (vote.isPending || poll.closed) return
    setSelected(previous => single ? [id] : previous.includes(id) ? previous.filter(x => x !== id) : [...previous, id])
  }
  return <section className="card board-poll" aria-label="게시판 선택지 투표">
    <div className="board-poll-head">
      <h2><BarChart3 size={20}/> 선택지 투표</h2>
      <div className="board-poll-badges">
        <span className="badge">{single ? '단일 선택' : '복수 선택'}</span>
        <span className="badge">{anonymous ? <><EyeOff size={13}/> 익명 투표</> : '공개 투표'}</span>
        <span className="badge">{poll.closed ? '마감' : '진행 중'}</span>
      </div>
    </div>
    <p className="muted small-text">마감: {date(poll.closesAt)} · 마감 전까지 선택을 변경할 수 있습니다.</p>
    <div className="board-poll-options">
      {poll.options.map(option => {
        const checked = selected.includes(option.optionId)
        const count = option.voteCount
        const percentage = count === null || ballotTotal === 0 ? 0 : (count / ballotTotal) * 100
        return <div className="board-poll-choice" key={option.optionId}>
          <label className={checked ? 'board-poll-selected' : ''}>
            <input type={single ? 'radio' : 'checkbox'} name={'board-poll-'+postId}
              checked={checked} disabled={poll.closed || vote.isPending}
              onChange={() => toggle(option.optionId)}/>
            <span className="board-poll-choice-name">{option.label}</span>
            {poll.resultsVisible && <strong>{count ?? 0}표</strong>}
          </label>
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
    {!poll.resultsVisible && <p className="muted small-text">
      익명 투표 결과는 마감 시각 이후 공개됩니다. 다른 응답자의 선택은 공개되지 않습니다.
    </p>}
    {poll.resultsVisible && <p className="muted small-text">총 {ballotTotal}명 응답</p>}
    {!poll.closed &&
      <button type="button" className="button primary" disabled={vote.isPending || !selected.length || same}
        onClick={() => vote.mutate([...selected])}>
        {vote.isPending ? '저장 중…' : poll.myOptionIds.length ? '선택 변경 저장' : '투표하기'}
      </button>}
    {poll.closed && <p className="feedback">투표가 마감되어 더 이상 응답할 수 없습니다.</p>}
    {vote.isSuccess && !vote.isPending && <p className="feedback success" role="status">투표 응답이 저장되었습니다.</p>}
    {vote.error && <Feedback error={vote.error} retry={() => selected.length && vote.mutate([...selected])}/>}
  </section>
}
