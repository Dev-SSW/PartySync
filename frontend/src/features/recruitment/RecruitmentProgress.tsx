import type { Recruitment } from './api'
import './recruitment.css'

export function RecruitmentProgress({ item }: { item: Recruitment }) {
  return <span className="recruitment-progress">
    <span>{item.participatingCount}/{item.capacity}명</span>
    <progress aria-label="참여 정원" max={item.capacity} value={item.participatingCount}/>
  </span>
}
