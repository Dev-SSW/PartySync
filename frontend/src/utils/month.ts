import { addDays, sunday } from './schedule'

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
  const from = sunday(first), to = addDays(sunday(last), 6)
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
