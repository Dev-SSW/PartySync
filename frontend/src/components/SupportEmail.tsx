import { useState } from 'react'
import './supportEmail.css'

const ADDRESS = 'partysync2@gmail.com'

/** Copyable contact detail for users whose device has no configured mail handler. */
export function SupportEmail() {
  const [status, setStatus] = useState<'idle'|'copied'|'failed'>('idle')
  const copy = async () => {
    try {
      await navigator.clipboard.writeText(ADDRESS)
      setStatus('copied')
    } catch {
      setStatus('failed')
    }
  }
  return <div className="support-email-contact">
    <div className="support-email-row">
      <input aria-label="문의 이메일 주소" value={ADDRESS} readOnly onFocus={e=>e.currentTarget.select()}/>
      <button type="button" className="button small" onClick={()=>void copy()}>주소 복사</button>
    </div>
    {status==='copied'&&<p role="status" className="muted small-text">이메일 주소를 복사했습니다.</p>}
    {status==='failed'&&<p role="alert" className="muted small-text">자동 복사가 불가능합니다. 주소를 직접 선택해 복사해 주세요.</p>}
    <p className="muted small-text">이메일로 보낸 내용은 서비스 내 문의 내역에 자동 등록되지 않습니다.</p>
  </div>
}
