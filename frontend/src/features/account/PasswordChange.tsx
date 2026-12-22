import { validPassword } from '../../utils/accountInput'
import { useState, type FormEvent } from 'react'
import { useMutation } from '@tanstack/react-query'
import { useNavigate } from 'react-router-dom'
import { useAccount } from './AccountAuth'
import { Modal } from '../../components/Modal'
import { Feedback } from '../../components/Feedback'

export function PasswordChange() {
  const [open, setOpen] = useState(false)
  return <><button className="button" onClick={() => setOpen(true)}>비밀번호 변경</button>{open && <PasswordDialog onClose={() => setOpen(false)} />}</>
}
function PasswordDialog({ onClose }: { onClose: () => void }) {
  const [current, setCurrent] = useState(''), [next, setNext] = useState(''), [confirm, setConfirm] = useState(''), [validation, setValidation] = useState('')
  const account = useAccount(), navigate = useNavigate()
  const save = useMutation({ mutationFn: async () => { await account.changePassword(current, next); setCurrent(''); setNext(''); setConfirm('') },
    onSuccess: () => navigate('/login?passwordChanged=1', { replace: true }) })
  function submit(event: FormEvent) {
    event.preventDefault()
    if (save.isPending) return
    if (next !== confirm) { setValidation('새 비밀번호 확인 값이 일치하지 않습니다.'); return }
    if (!validPassword(next)) {
      setValidation('새 비밀번호는 6자 이상, UTF-8 72바이트 이하로 입력해 주세요. 제어문자는 사용할 수 없습니다.'); return
    }
    if (current === next) { setValidation('기존 비밀번호와 다른 새 비밀번호를 입력해 주세요.'); return }
    setValidation(''); save.mutate()
  }
  return <Modal title="비밀번호 변경" onClose={() => { if (!save.isPending) onClose() }}>
    <p className="muted small-text">현재 비밀번호를 확인한 뒤 새 비밀번호로 변경합니다.<br />변경하면 모든 기기에서 로그아웃됩니다. 파티와 비회원 참여 정보는 유지됩니다.</p>
    <form className="password-form" onSubmit={submit}>
      <label>현재 비밀번호<input type="password" autoComplete="current-password" required maxLength={72} value={current} onChange={e => setCurrent(e.target.value)} disabled={save.isPending} /></label>
      <label>새 비밀번호<input type="password" autoComplete="new-password" required minLength={6} maxLength={72} value={next} onChange={e => setNext(e.target.value)} disabled={save.isPending} /></label>
      <label>새 비밀번호 확인<input type="password" autoComplete="new-password" required maxLength={72} value={confirm} onChange={e => setConfirm(e.target.value)} disabled={save.isPending} /></label>
      <p className="muted small-text">6자 이상, UTF-8 최대 72바이트입니다. 서비스 관리자는 12자 이상이어야 합니다.</p>
      {validation && <p role="alert" className="feedback error">{validation}</p>}{save.error && <Feedback error={save.error} />}
      <div className="actions password-change-actions"><button type="button" className="button" disabled={save.isPending} onClick={onClose}>취소</button><button type="submit" className="button primary" disabled={save.isPending}>{save.isPending ? '변경 중…' : '변경 저장'}</button></div>
    </form>
  </Modal>
}
