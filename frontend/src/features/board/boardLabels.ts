const weekdays = ['일','월','화','수','목','금','토']

export function dateOptionLabel(value: string) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) return value
  const day = new Date(value + 'T00:00:00Z')
  return Number.isFinite(day.getTime()) && day.toISOString().startsWith(value)
    ? value + ' (' + weekdays[day.getUTCDay()] + ')'
    : value
}

export function categoryLabel(value: string) {
  return value === '공통' ? '자유' : value
}
