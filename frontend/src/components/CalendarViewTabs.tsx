import { CalendarDays, CalendarRange, Repeat2 } from 'lucide-react'
import { Link } from 'react-router-dom'

export function CalendarViewTabs({ groupId, mode }: { groupId: number; mode: 'available' | 'week' | 'repeating' }) {
  const base = '/groups/' + groupId
  const tabs = [
    { mode: 'available', label: '가능 시간', Icon:CalendarDays, to: base + '/calendar' },
    { mode: 'week', label: '주간 일정', Icon:CalendarRange, to: base + '/schedule/weekly' },
    { mode: 'repeating', label: '반복 일정', Icon:Repeat2, to: base + '/schedule/weekly?mode=repeating' },
  ]
  return <nav className="calendar-view-tabs" aria-label="캘린더 보기 선택">
    {tabs.map(tab => <Link key={tab.mode} to={tab.to} className={mode === tab.mode ? 'active' : ''}
      aria-current={mode === tab.mode ? 'page' : undefined}><tab.Icon size={16} aria-hidden="true"/>{tab.label}</Link>)}
  </nav>
}
