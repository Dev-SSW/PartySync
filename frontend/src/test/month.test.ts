import { addDays, summarizeWeek } from '../utils/schedule'
import { monthDates, monthRanges, monthStart, moveMonth, recommendedDates, msUntilNextSeoulMidnight } from '../utils/month'
import type { CommonAvailability } from '../types/api'

describe('KST 날짜 전용 월간 계산', () => {
  it('연말·연초와 윤년 월 이동을 UTC 날짜로 계산한다', () => {
    expect(monthStart('2026-12-31')).toBe('2026-12-01')
    expect(moveMonth('2026-12-01', 1)).toBe('2027-01-01')
    expect(moveMonth('2027-01-01', -1)).toBe('2026-12-01')
    expect(monthDates('2028-02-01')).toContain('2028-02-29')
  })
  it.each(['2026-02-01', '2026-03-01', '2026-12-01', '2027-01-01', '2028-02-01', '2021-02-01'])('%s는 일요일 시작 7열과 최대 6주이며 날짜 누락이 없다', month => {
    const dates = monthDates(month)
    expect([28, 35, 42]).toContain(dates.length)
    expect(new Date(dates[0] + 'T00:00:00Z').getUTCDay()).toBe(0)
    expect(new Date(dates.at(-1)! + 'T00:00:00Z').getUTCDay()).toBe(6)
    expect(new Set(dates).size).toBe(dates.length)
    expect(dates.every((date, index) => index === 0 || date === addDays(dates[index - 1], 1))).toBe(true)
  })
  it('42일도 31+11일로 나누고 겹치거나 빠진 날짜가 없다', () => {
    const ranges = monthRanges('2026-05-01')
    expect(ranges).toHaveLength(2)
    const combined = ranges.flatMap(range => {
      const dates = []
      for (let date = range.from; date <= range.to; date = addDays(date, 1)) dates.push(date)
      expect(dates.length).toBeLessThanOrEqual(31)
      return dates
    })
    expect(combined).toEqual(monthDates('2026-05-01'))
    expect(combined).toHaveLength(42)
  })
})
describe('서울 자정 일정 갱신', () => {
  it('한국시간 자정 직후 즉시 갱신하고 다음 날 재예약한다', () => {
    expect(msUntilNextSeoulMidnight(new Date('2026-12-08T14:59:30.000Z'))).toBe(30_050)
    expect(msUntilNextSeoulMidnight(new Date('2026-12-08T15:00:00.000Z'))).toBe(86_400_050)
    expect(msUntilNextSeoulMidnight(new Date('2026-12-31T14:59:59.950Z'))).toBe(100)
  })
})
describe('시간 교집합·월간 히트맵·추천', () => {
  const common = (ids: number[][], total = 2): CommonAvailability => ({ groupId: 1, days: [{
    date: '2026-12-07', totalMembers: total, timeSlots: ids.map((availableMemberIds, index) => ({
      startMinute: 1080 + index * 30, endMinute: 1110 + index * 30, availableMemberIds,
      availableCount: availableMemberIds.length, allAvailable: total > 0 && availableMemberIds.length === total,
    })),
  }] })
  it('서로 다른 반시간 멤버는 합산하지 않는다', () => {
    const day = summarizeWeek(common([[1], [2]]))[0]
    expect(day.hours[18].count).toBe(0)
    expect(day.peak).toBe(0)
  })
  it('두 반시간 모두 있는 멤버만 한 번 센다', () => {
    const day = summarizeWeek(common([[1, 1, 2], [1]]))[0]
    expect(day.hours[18].ids).toEqual([1])
    expect(day.peak).toBe(1)
  })
  it('회원 5명 중 4명이면 히트맵 최대 비율은 80%다', () => {
    const day = summarizeWeek(common([[1, 2, 3, 4], [1, 2, 3, 4]], 5))[0]
    expect(day.peak / day.totalMembers).toBe(.8)
  })
  it('멤버 0명은 전원 가능으로 취급하지 않는다', () => {
    const day = summarizeWeek(common([[], []], 0))[0]
    expect(day.peak).toBe(0)
    expect(day.hasAll).toBe(false)
    expect(recommendedDates([day], '2026-12-01')).toEqual([])
  })
  it('추천은 날짜별 하나씩 최대 3개이며 서버 배열 순서와 무관하다', () => {
    const day = summarizeWeek(common([[1, 2], [1, 2]]))[0]
    const days = ['2026-12-10', '2026-12-07', '2026-12-08', '2026-12-09'].map(date => ({ ...day, date }))
    const result = recommendedDates(days, '2026-12-01')
    expect(result.map(item => item.date)).toEqual(['2026-12-07', '2026-12-08', '2026-12-09'])
    expect(result.every(item => item.hour === 18)).toBe(true)
  })
  it('어제까지는 제외하고 오늘부터만 TOP 3에 포함한다', () => {
    const day = summarizeWeek(common([[1,2],[1,2]]))[0]
    const candidates = ['2026-12-06','2026-12-07','2026-12-08','2026-12-09','2026-12-10']
      .map((date,index) => ({ ...day, date, peak:index<2?20:1 }))
    expect(recommendedDates(candidates,'2026-12-08').map(item=>item.date))
      .toEqual(['2026-12-08','2026-12-09','2026-12-10'])
    expect(recommendedDates(candidates,'2026-12-11')).toEqual([])
  })
})

it('일요일 시작과 토요일 종료 월은 여분의 주를 추가하지 않는다',()=>{
  const dates=monthDates('2026-02-01')
  expect(dates).toHaveLength(28)
  expect(dates[0]).toBe('2026-02-01')
  expect(dates.at(-1)).toBe('2026-02-28')
  expect(monthDates('2027-01-01')[0]).toBe('2026-12-27')
})
