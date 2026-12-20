import { UsersRound } from 'lucide-react'
import type { Recruitment } from './api'
import './recruitment.css'

const statusLabel: Record<Recruitment['status'], string> = {
  OPEN: '모집 중', FULL: '정원 충족', CLOSED: '투표 종료',
}

function recruitmentStatusText(item: Recruitment) {
  return item.status==='CLOSED'
    ? item.closeReason==='CANCELLED'?'모집 중단':item.closeReason==='MANUAL'?'수동 종료':item.closeReason==='DEADLINE'?'기간 마감':statusLabel[item.status]
    : statusLabel[item.status]
}

export function RecruitmentStatus({ item }: { item: Recruitment }) {
  return <span className={'recruitment-status recruitment-status--' + item.status.toLowerCase()}>
    {item.status === 'FULL' && <UsersRound size={14} aria-hidden="true" />}
    {recruitmentStatusText(item)}
  </span>
}

export function FullRecruitmentNotice() {
  return <p className="recruitment-full-notice">정원이 찼습니다. 빈자리가 생기면 참여할 수 있습니다.</p>
}
