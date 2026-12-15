import { useEffect, useState, type FormEvent } from 'react'
import { createPortal } from 'react-dom'
import { useMutation, useQueryClient } from '@tanstack/react-query'
import { useNavigate } from 'react-router-dom'
import { Modal } from '../../components/Modal'
import { Feedback } from '../../components/Feedback'
import { request } from '../../api/client'
import { useGroupSession } from '../member/Auth'
import { useUnsaved } from '../../hooks/useUnsaved'

export type ReportTargetType = 'POST' | 'COMMENT' | 'CHAT' | 'MEMBER'
const targetNames: Record<ReportTargetType,string> = {
  POST: '게시글', COMMENT: '댓글', CHAT: '채팅 메시지', MEMBER: '파티원'
}

export function TargetReportDialog({ targetType, targetId, targetLabel, onClose, historyManaged = false }: {
  targetType: ReportTargetType
  targetId: number
  targetLabel?: string
  onClose: () => void
  historyManaged?: boolean
}) {
  const { session } = useGroupSession()
  const groupId = session!.groupId
  const client = useQueryClient()
  const navigate = useNavigate()
  const [title,setTitle] = useState('')
  const [content,setContent] = useState('')
  const [destination,setDestination] = useState<string | null>(null)
  const message = '작성 중인 대상 신고 내용이 저장되지 않았습니다. 이동할까요?'
  const dirty = !destination && (title.length > 0 || content.length > 0)
  useUnsaved(dirty, message)
  useEffect(() => {
    if (!destination) return
    onClose()
    navigate(destination)
  }, [destination, navigate, onClose])
  const mutation = useMutation({
    mutationFn: () => request<{id:number}>('/service/tickets', {
      auth: session!,
      method: 'POST',
      body: {kind:'REPORT',category:'ABUSE',title:title.trim(),content:content.trim(),groupId,targetType,targetId}
    }),
    onSuccess: ticket => {
      void client.invalidateQueries({queryKey:['support','mine']})
      // Disable the navigation blocker before unmounting a submitted draft.
      setDestination('/support/'+ticket.id+'?groupId='+groupId)
    }
  })
  const close = () => {
    if (mutation.isPending || destination) return
    if (dirty && !window.confirm(message)) return
    onClose()
  }
  return createPortal(
    <Modal historyManaged={historyManaged} title={targetNames[targetType]+' 신고'} onClose={close} className="support-compose-modal">
      <p className="muted">신고 대상: <strong>{targetLabel || targetNames[targetType]+' #'+targetId}</strong></p>
      <p className="muted small-text">해당 대상을 신고합니다. 다른 파티나 다른 콘텐츠로 접수되지 않습니다.</p>
      <form className="desk-form" onSubmit={(event:FormEvent)=>{event.preventDefault();if (!mutation.isPending) mutation.mutate()}}>
        <label>신고 제목<input required maxLength={120} autoFocus value={title} onChange={e=>setTitle(e.target.value)} placeholder="신고 사유를 간단히 작성해 주세요."/></label>
        <label>신고 사유 및 설명<textarea required rows={5} maxLength={4000} value={content} onChange={e=>setContent(e.target.value)} placeholder="문제가 발생한 상황을 설명해 주세요. 비밀번호와 인증 토큰은 입력하지 마세요."/></label>
        <p className="muted small-text">신고는 운영자가 검토합니다. 신고 접수만으로 자동 제재되거나 콘텐츠가 삭제되지는 않습니다.</p>
        {mutation.error&&<Feedback error={mutation.error}/>}
        <div className="desk-actions"><button type="button" className="button" disabled={mutation.isPending} onClick={close}>취소</button>
          <button className="button primary" disabled={!title.trim()||!content.trim()||mutation.isPending}>{mutation.isPending?'접수 중…':'신고 제출'}</button></div>
      </form>
    </Modal>, document.body)
}
