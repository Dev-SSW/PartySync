import { useEffect, useRef, useState, type FormEvent } from 'react'
import { useInfiniteQuery, useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { MessageSquare, Send, Trash2 } from 'lucide-react'
import { boardApi } from '../../api/board'
import { Feedback, Loading } from '../../components/Feedback'
import { useGroupSession } from '../member/Auth'
import type { PostComment } from './types'
import { postDate } from './queries'
import { TextWithLinks } from './TextWithLinks'
import { TargetReportDialog } from '../support/TargetReportDialog'

export function Comments({ postId, targetCommentId }: { postId: number; targetCommentId?: number }) {
  const { session, me, key } = useGroupSession(), client = useQueryClient()
  const queryKey = [...key, 'board', 'comments', postId]
  const [content, setContent] = useState(''), [validation, setValidation] = useState('')
  const [reportComment,setReportComment] = useState<{id:number;nickname:string}|null>(null)
  const [replyTo,setReplyTo]=useState<PostComment|null>(null)
  const [reply,setReply]=useState('')
  const guard = useRef(false)
  const [confirmedReplies,setConfirmedReplies] = useState<PostComment[]>([])
  const confirmedRepliesRef = useRef(confirmedReplies)
  useEffect(() => { confirmedRepliesRef.current = confirmedReplies }, [confirmedReplies])
  const query = useInfiniteQuery({ queryKey, initialPageParam: 0, queryFn: ({ pageParam }) => boardApi.comments(session!, postId, pageParam), getNextPageParam: last => last.hasNext ? last.nextAfter : undefined })
  const targetId = targetCommentId && Number.isSafeInteger(targetCommentId) && targetCommentId > 0 ? targetCommentId : null
  const targeted = useQuery({
    queryKey: [...queryKey, 'target', targetId],
    enabled: targetId !== null,
    queryFn: async () => {
      const id = targetId!
      const lookup = async (commentId: number) => {
        const page = await boardApi.comments(session!, postId, commentId - 1, 1)
        return page.content.find(item => item.commentId === commentId)
      }
      const comment = await lookup(id)
      if (!comment) return []
      if (comment.parentCommentId == null) return [comment]
      const parent = await lookup(comment.parentCommentId)
      return parent ? [parent,comment] : []
    },
  })
  const refresh = () => client.invalidateQueries({ queryKey })
  const add = useMutation({
    mutationFn: (input: {content:string;parentCommentId?:number}) => boardApi.createComment(session!, postId, input.content, input.parentCommentId),
    onSuccess: async (saved, input) => {
      if(input.parentCommentId){
        // The server returns the committed reply, which can lie beyond the
        // loaded cursor pages. Display it without advancing the server cursor.
        setConfirmedReplies(previous => [...previous.filter(item => item.commentId !== saved.commentId), saved])
        setReply('');setReplyTo(null)
      }else setContent('')
      await refresh()
    }, onSettled: () => { guard.current = false },
  })
  const remove = useMutation({ mutationFn: (id: number) => boardApi.deleteComment(session!, postId, id),
    onSuccess: (_, id) => {
      setConfirmedReplies(previous => previous.filter(item => item.commentId !== id))
      return refresh()
    },
  })
  // Once the refreshed server pages cover a reply, they are authoritative
  // (including deletion). Keep only confirmed replies beyond the loaded cursor.
  useEffect(() => {
    const last = query.data?.pages.at(-1)
    if (!last) return
    setConfirmedReplies(previous => {
      const next = previous.filter(item => last.hasNext && item.commentId > last.nextAfter)
      return next.length === previous.length ? previous : next
    })
  }, [query.data])
  // A locally confirmed reply may be beyond the loaded cursor window. Recheck
  // its exact ID whenever the server pages are refreshed: an administrator in
  // another session may have deleted it. A cursor starting immediately before
  // the ID returns that reply if and only if it still exists in this post.
  const pages = query.data?.pages
  useEffect(() => {
    if (!pages?.length) return
    const loadedIds = new Set(pages.flatMap(page => page.content.map(item => item.commentId)))
    const last = pages[pages.length - 1]
    const outside = confirmedRepliesRef.current.filter(item =>
      !loadedIds.has(item.commentId) && last.hasNext && item.commentId > last.nextAfter)
    if (!outside.length) return
    let cancelled = false
    void Promise.all(outside.map(async item => {
      try {
        const page = await boardApi.comments(session!, postId, item.commentId - 1)
        return [item.commentId, page.content.find(value => value.commentId === item.commentId) ?? null] as const
      } catch {
        // A transient lookup failure must not erase a successfully saved reply.
        return [item.commentId, undefined] as const
      }
    })).then(results => {
      if (cancelled) return
      const verified = new Map<number, PostComment | null | undefined>(results)
      setConfirmedReplies(previous => previous.flatMap(item => {
        if (!verified.has(item.commentId)) return [item]
        const current = verified.get(item.commentId)
        return current === null ? [] : [current ?? item]
      }))
    })
    return () => { cancelled = true }
  }, [pages, query.dataUpdatedAt, postId, session])

  const loaded = query.data?.pages.flatMap(page => page.content || []) || []
  const byId = new Map(confirmedReplies.map(item => [item.commentId,item]))
  for (const item of targeted.data ?? []) byId.set(item.commentId,item)
  for (const item of loaded) byId.set(item.commentId,item)
  const items = [...byId.values()].sort((a,b) => a.commentId-b.commentId)
  const targetRow = useRef<HTMLElement>(null)
  const canFocusTarget = targetId !== null && byId.has(targetId) && !query.isPending && !query.error
  useEffect(() => {
    if (!canFocusTarget) return
    targetRow.current?.focus({preventScroll:true})
    targetRow.current?.scrollIntoView?.({block:'center'})
  }, [targetId,canFocusTarget])
  const replies = new Map<number,PostComment[]>()
  for(const item of items) if(item.parentCommentId!=null) {
    const list=replies.get(item.parentCommentId)??[]
    list.push(item);replies.set(item.parentCommentId,list)
  }
  function submitReply(event:FormEvent) {
    event.preventDefault()
    if(!replyTo||!reply.trim()||reply.length>500||guard.current)return
    guard.current=true;add.mutate({content:reply.trim(),parentCommentId:replyTo.commentId})
  }
  function row(item:PostComment, nested=false) {
    const highlighted = item.commentId === targetId
    const focusProps = highlighted ? {ref:targetRow,tabIndex:-1} : {}
    if(item.deleted)return <article className={'comment comment-deleted' + (highlighted ? ' comment-target' : '')} key={item.commentId} {...focusProps}><p className="muted">삭제된 댓글입니다.</p></article>
    return <article className={'comment '+(nested?'comment-reply':'')+(highlighted?' comment-target':'')} key={item.commentId} {...focusProps}>
      <span className="comment-avatar" aria-hidden="true">{item.authorNickname.slice(0, 1)}</span>
      <div className="comment-main">
      {nested && <span className="comment-reply-label"><span aria-hidden="true">↳</span> 답글</span>}
        <div className="comment-meta"><strong>{item.authorNickname}</strong><time>{postDate(item.createdAt)}</time></div><TextWithLinks content={item.content} />
        {!nested&&<button className="comment-reply-action" type="button" disabled={add.isPending} onClick={()=>{if(replyTo?.commentId===item.commentId)return;if(reply.trim()&&!window.confirm('작성 중인 답글을 취소할까요?'))return;setReplyTo(item);setReply('');add.reset()}}>답글</button>}
      </div>
      <div className="comment-tools">
      <button type="button" className="button small" aria-label={item.authorNickname+' 댓글 신고'} onClick={()=>setReportComment({id:item.commentId,nickname:item.authorNickname})}>신고</button>
      {(item.authorId === me.data!.memberId || me.data!.role === 'OWNER') && <button type="button" className="button small danger" aria-label={item.authorNickname+' 댓글 삭제'} disabled={remove.isPending} onClick={() => { if (window.confirm('이 댓글을 삭제할까요?')) remove.mutate(item.commentId) }}><Trash2 size={16} /><span className="sr-only">삭제</span></button>}
      </div>
    </article>
  }
  return <section className="card comments" aria-label="댓글"><h2><MessageSquare size={23} /> 댓글 {query.data?.pages[0]?.totalElements || 0}개</h2>
    {targetId !== null && targeted.isPending && !canFocusTarget && <p className="muted small-text" role="status">알림의 댓글을 불러오는 중이에요.</p>}
    {targeted.error && !canFocusTarget && <Feedback error={targeted.error} retry={()=>void targeted.refetch()}/>}
    {targeted.data?.length===0 && !canFocusTarget && <p className="muted small-text" role="status">알림의 댓글을 찾을 수 없어요.</p>}
    <div className="comment-scroll" tabIndex={0} aria-label="댓글 목록">
      {query.isPending ? <Loading /> : query.error ? <Feedback error={query.error} retry={() => void query.refetch()} /> : items.length ? items.filter(item=>item.parentCommentId==null).map(item=><div className="comment-thread" key={item.commentId}>
        {row(item)}
        {(replies.get(item.commentId)??[]).map(child=>row(child,true))}
        {!item.deleted&&replyTo?.commentId===item.commentId&&<form className="comment-reply-form" onSubmit={submitReply}>
          <label>답글 내용<textarea value={reply} maxLength={500} rows={2} onChange={event=>setReply(event.target.value)} disabled={add.isPending}/></label>
          <div className="comment-submit"><button type="button" className="button small" disabled={add.isPending} onClick={()=>{if(reply.trim()&&!window.confirm('작성 중인 답글을 취소할까요?'))return;setReplyTo(null);setReply('');add.reset()}}>취소</button><button className="button primary small" disabled={add.isPending||!reply.trim()}>답글 등록</button></div>
          {add.error&&<Feedback error={add.error}/>}
        </form>}
      </div>) : <p className="board-empty">아직 댓글이 없습니다. 첫 댓글을 남겨 주세요.</p>}
      {query.hasNextPage && <button className="button small" disabled={query.isFetchingNextPage} onClick={() => void query.fetchNextPage()}>댓글 더 보기</button>}
    </div>
    {remove.error && <Feedback error={remove.error} />}
    <form className="comment-form" onSubmit={event => { event.preventDefault(); if (!content.trim() || content.length > 500) { setValidation('댓글은 1~500자로 입력해 주세요.'); return } if (!guard.current) { guard.current = true; setValidation(''); add.mutate({content:content.trim()}) } }}>
      <label htmlFor="comment-content" className="sr-only">댓글 내용</label><textarea id="comment-content" placeholder="댓글을 입력하세요…" maxLength={500} rows={3} value={content} onChange={event => setContent(event.target.value)} disabled={add.isPending} />
      <div className="comment-submit"><span className="small-text muted">{content.length} / 500</span><button className="button primary" disabled={add.isPending || !content.trim()}><Send size={17} />{add.isPending ? '등록 중…' : '댓글 등록'}</button></div>
      {validation && <p role="alert">{validation}</p>}{add.error && !add.variables?.parentCommentId && <Feedback error={add.error} />}
    </form>
    {reportComment&&<TargetReportDialog targetType="COMMENT" targetId={reportComment.id} targetLabel={`${reportComment.nickname}님의 댓글`} onClose={()=>setReportComment(null)}/>}
  </section>
}
