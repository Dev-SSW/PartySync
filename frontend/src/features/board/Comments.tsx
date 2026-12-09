import { useRef, useState } from 'react'
import { useInfiniteQuery, useMutation, useQueryClient } from '@tanstack/react-query'
import { MessageSquare, Send, Trash2 } from 'lucide-react'
import { boardApi } from '../../api/board'
import { Feedback, Loading } from '../../components/Feedback'
import { useGroupSession } from '../member/Auth'
import { postDate } from './queries'
import { TextWithLinks } from './TextWithLinks'
import { TargetReportDialog } from '../support/TargetReportDialog'

export function Comments({ postId }: { postId: number }) {
  const { session, me, key } = useGroupSession(), client = useQueryClient()
  const queryKey = [...key, 'board', 'comments', postId]
  const [content, setContent] = useState(''), [validation, setValidation] = useState('')
  const [reportComment,setReportComment] = useState<{id:number;nickname:string}|null>(null)
  const guard = useRef(false)
  const query = useInfiniteQuery({ queryKey, initialPageParam: 0, queryFn: ({ pageParam }) => boardApi.comments(session!, postId, pageParam), getNextPageParam: last => last.hasNext ? last.nextAfter : undefined })
  const refresh = () => client.invalidateQueries({ queryKey })
  const add = useMutation({ mutationFn: () => boardApi.createComment(session!, postId, content.trim()), onSuccess: async () => { setContent(''); await refresh() }, onSettled: () => { guard.current = false } })
  const remove = useMutation({ mutationFn: (id: number) => boardApi.deleteComment(session!, postId, id), onSuccess: refresh })
  const items = query.data?.pages.flatMap(page => page.content || []) || []
  return <section className="card comments" aria-label="댓글"><h2><MessageSquare size={23} /> 댓글 {query.data?.pages[0]?.totalElements || 0}개</h2>
    <div className="comment-scroll" tabIndex={0} aria-label="댓글 목록">
      {query.isPending ? <Loading /> : query.error ? <Feedback error={query.error} retry={() => void query.refetch()} /> : items.length ? items.map(item => <article className="comment" key={item.commentId}>
        <span className="comment-avatar" aria-hidden="true">{item.authorNickname.slice(0, 1)}</span><div className="comment-main"><div className="comment-meta"><strong>{item.authorNickname}</strong><time>{postDate(item.createdAt)}</time></div><TextWithLinks content={item.content} /></div>
        <button type="button" className="button small" aria-label={`${item.authorNickname} 댓글 신고`} onClick={()=>setReportComment({id:item.commentId,nickname:item.authorNickname})}>신고</button>
        {(item.authorId === me.data!.memberId || me.data!.role === 'OWNER') && <button type="button" className="button small danger" aria-label={`${item.authorNickname} 댓글 삭제`} disabled={remove.isPending} onClick={() => { if (window.confirm('이 댓글을 삭제할까요?')) remove.mutate(item.commentId) }}><Trash2 size={16} /><span className="sr-only">삭제</span></button>}
      </article>) : <p className="board-empty">아직 댓글이 없습니다. 첫 댓글을 남겨 주세요.</p>}
      {query.hasNextPage && <button className="button small" disabled={query.isFetchingNextPage} onClick={() => void query.fetchNextPage()}>댓글 더 보기</button>}
    </div>
    {remove.error && <Feedback error={remove.error} />}
    <form className="comment-form" onSubmit={event => { event.preventDefault(); if (!content.trim() || content.length > 500) { setValidation('댓글은 1~500자로 입력해 주세요.'); return } if (!guard.current) { guard.current = true; setValidation(''); add.mutate() } }}>
      <label htmlFor="comment-content" className="sr-only">댓글 내용</label><textarea id="comment-content" placeholder="댓글을 입력하세요…" maxLength={500} rows={3} value={content} onChange={event => setContent(event.target.value)} disabled={add.isPending} />
      <div className="comment-submit"><span className="small-text muted">{content.length} / 500</span><button className="button primary" disabled={add.isPending || !content.trim()}><Send size={17} />{add.isPending ? '등록 중…' : '댓글 등록'}</button></div>
      {validation && <p role="alert">{validation}</p>}{add.error && <Feedback error={add.error} />}
    </form>
    {reportComment&&<TargetReportDialog targetType="COMMENT" targetId={reportComment.id} targetLabel={`${reportComment.nickname}님의 댓글`} onClose={()=>setReportComment(null)}/>}
  </section>
}
