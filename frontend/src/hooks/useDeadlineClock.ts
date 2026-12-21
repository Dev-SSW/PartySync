import { useEffect, useState } from 'react'

export function useDeadlineClock() {
  const [now, setNow] = useState(Date.now)
  useEffect(() => {
    const tick = window.setInterval(() => setNow(Date.now()), 15_000)
    return () => window.clearInterval(tick)
  }, [])
  return now
}

export function deadlineRemaining(value: string, now: number) {
  const remaining = Date.parse(value) - now
  if (!Number.isFinite(remaining) || remaining <= 0) return '마감'
  if (remaining < 3_600_000) return `마감까지 ${Math.ceil(remaining / 60_000)}분`
  const hours = Math.floor(remaining / 3_600_000)
  const days = Math.floor(hours / 24)
  return days ? `마감까지 ${days}일 ${hours % 24}시간` : `마감까지 ${hours}시간`
}
