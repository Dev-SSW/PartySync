import { addDays, monday, seoulToday, summarizeWeek, type ScheduleDay } from './schedule'
import type { CommonAvailability } from '../types/api'

export const monthStart = (date: string) => date.slice(0, 7) + '-01'
/** Seoul is UTC+09:00 year-round; schedule a refresh just after the next Korean midnight. */
export function msUntilNextSeoulMidnight(now: Date = new Date()) {
  const DAY_MS = 86_400_000, KST_OFFSET_MS = 9 * 60 * 60 * 1000
  const elapsed = ((now.getTime() + KST_OFFSET_MS) % DAY_MS + DAY_MS) % DAY_MS
  return DAY_MS - elapsed + 50
}
export function moveMonth(month: string, delta: number) {
  const date = new Date(month + 'T00:00:00Z')
  date.setUTCMonth(date.getUTCMonth() + delta)
  return date.toISOString().slice(0, 10)
}
export function monthDates(month: string) {
  const first = monthStart(month), last = addDays(moveMonth(first, 1), -1)
  const from = monday(first), to = addDays(monday(last), 6)
  const dates: string[] = []
  for (let date = from; date <= to; date = addDays(date, 1)) dates.push(date)
  return dates
}
/** 월간 35/42칸도 각 요청은 서버의 양 끝 포함 31일 제한을 지킨다. */
export function monthRanges(month: string) {
  const dates = monthDates(month)
  return Array.from({ length: Math.ceil(dates.length / 31) }, (_, index) => ({
    from: dates[index * 31], to: dates[Math.min(index * 31 + 30, dates.length - 1)],
  }))
}
export function monthSummary(common: CommonAvailability, month: string) {
  return summarizeWeek(common).filter(day => day.date.slice(0, 7) === month.slice(0, 7))
}
/** 기존 인원 우선·날짜/시간 순의 안정 정렬을 유지하고 날짜별 최고 시간 하나만 표시한다. */
export function recommendedDates(days: ScheduleDay[], today = seoulToday()) {
  // ISO-only KST dates sort chronologically; past dates must be excluded before ranking.
  return days.filter(day => day.date >= today && day.peak > 0).map(day => ({
    date: day.date, hour: day.hours.findIndex(hour => hour.count === day.peak),
    count: day.peak, total: day.totalMembers,
  })).sort((a, b) => b.count - a.count || a.date.localeCompare(b.date) || a.hour - b.hour).slice(0, 3)
}
