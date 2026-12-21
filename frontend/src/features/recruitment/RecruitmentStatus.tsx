import { UsersRound } from 'lucide-react'
import type { Recruitment } from './api'
import './recruitment.css'

const statusLabel: Record<Recruitment['status'], string> = {
  OPEN: '모집 중', FULL: '정원 충족', CLOSED: '투표 마감',
}

function recruitmentStatusText(item: Recruitment) {
  return item.status==='CLOSED'
    ? item.closeReason==='CANCELLED'?'모집 중단':statusLabel[item.status]
    : statusLabel[item.status]
}

export function RecruitmentStatus({ item, capacityOnly = false }: { item: Recruitment; capacityOnly?: boolean }) {
  const confirmed = item.closeReason === 'CONFIRMED'
  const full = capacityOnly || item.status === 'FULL' || confirmed
  return <span className={'recruitment-status recruitment-status--' + (full ? 'full' : item.status.toLowerCase())}>
    {full && <UsersRound size={14} aria-hidden="true" />}
    {confirmed ? '모임 확정' : full ? statusLabel.FULL : recruitmentStatusText(item)}
  </span>
}

export function FullRecruitmentNotice() {
  return <p className="recruitment-full-notice">정원이 찼습니다. 빈자리가 생기면 참여할 수 있습니다.</p>
}
