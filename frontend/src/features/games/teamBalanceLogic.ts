/** PartySync's illustrative tier weights, not Riot MMR or a win-probability model. */
export const TIERS = [
  'IRON', 'BRONZE', 'SILVER', 'GOLD', 'PLATINUM', 'EMERALD',
  'DIAMOND', 'MASTER', 'GRANDMASTER', 'CHALLENGER',
] as const
export type Tier = typeof TIERS[number]
export type Division = 'IV' | 'III' | 'II' | 'I'
export const DIVISIONS: readonly Division[] = ['IV', 'III', 'II', 'I']
export const TIER_LABELS: Record<Tier, string> = {
  IRON: '아이언', BRONZE: '브론즈', SILVER: '실버', GOLD: '골드',
  PLATINUM: '플래티넘', EMERALD: '에메랄드', DIAMOND: '다이아몬드',
  MASTER: '마스터', GRANDMASTER: '그랜드마스터', CHALLENGER: '챌린저',
}

export interface TeamPlayer {
  id: number
  name: string
  tier: Tier
  division: Division | null
}
export interface TeamAssignment {
  /** Blue always contains participant 0; swapping labels is a separate UI action. */
  key: number
  blue: TeamPlayer[]
  red: TeamPlayer[]
  blueTotal: number
  redTotal: number
  gap: number
  gapPercent: number
  profileDistance: number
}
export type BalanceRating = 'very-good' | 'good' | 'caution' | 'poor'

export function needsDivision(tier: Tier): boolean {
  return TIERS.indexOf(tier) < TIERS.indexOf('MASTER')
}
export function playerScore(player: TeamPlayer): number {
  const index = TIERS.indexOf(player.tier)
  if (index < 0) throw new Error('올바른 티어를 선택해 주세요.')
  if (index >= 7) {
    if (player.division !== null) throw new Error('마스터 이상은 단계 없이 티어만 선택해 주세요.')
    return 100 + index * 100
  }
  const step = DIVISIONS.indexOf(player.division as Division)
  if (step < 0) throw new Error('아이언~다이아몬드는 세부 단계를 선택해 주세요.')
  return 100 + index * 100 + step * 25
}
export function validateTeamPlayers(players: TeamPlayer[]): string | null {
  if (players.length !== 10) return '팀 밸런서는 정확히 10명이 필요합니다.'
  const names = players.map(player => player.name.trim().normalize('NFC'))
  if (names.some(name => !name || name.length > 30)) return '참가자 10명의 이름을 각각 1~30자로 입력해 주세요.'
  if (new Set(names.map(name => name.toLocaleLowerCase('ko-KR'))).size !== 10)
    return '중복되지 않는 참가자 이름을 입력해 주세요.'
  if (new Set(players.map(player => player.id)).size !== 10) return '참가자 식별 정보가 중복되었습니다.'
  try { players.forEach(playerScore) } catch (error) {
    return error instanceof Error ? error.message : '티어를 확인해 주세요.'
  }
  return null
}
export function balanceRating(percent: number): BalanceRating {
  if (percent <= 5) return 'very-good'
  if (percent <= 10) return 'good'
  if (percent <= 20) return 'caution'
  return 'poor'
}
export const BALANCE_LABELS: Record<BalanceRating, string> = {
  'very-good': '매우 균형', good: '양호', caution: '다소 불균형', poor: '불균형',
}
export function teamScorePercent(blueTotal: number, redTotal: number): number {
  // Both teams have exactly five players. Denominator: all-player mean.
  return 200 * Math.abs(blueTotal - redTotal) / (blueTotal + redTotal)
}

/** Enumerate all C(10,5)/2 = 126 unique splits, sorted by gap then tier-profile similarity. */
export function calculateTeamAssignments(players: TeamPlayer[]): TeamAssignment[] {
  const validation = validateTeamPlayers(players)
  if (validation) throw new Error(validation)
  const normalized = players.map(player => ({ ...player, name: player.name.trim().normalize('NFC') }))
  const scores = normalized.map(playerScore)
  const overall = scores.reduce((sum, value) => sum + value, 0)
  const result: TeamAssignment[] = []
  for (let mask = 1; mask < (1 << 10); mask += 2) {
    const blueIndices: number[] = [], redIndices: number[] = []
    for (let i = 0; i < 10; i++) {
      if ((mask & (1 << i)) !== 0) blueIndices.push(i)
      else redIndices.push(i)
    }
    if (blueIndices.length !== 5) continue
    const blueTotal = blueIndices.reduce((sum, index) => sum + scores[index], 0)
    const redTotal = overall - blueTotal
    const blueSorted = blueIndices.map(index => scores[index]).sort((a, b) => a - b)
    const redSorted = redIndices.map(index => scores[index]).sort((a, b) => a - b)
    const profileDistance = blueSorted.reduce((sum, score, index) =>
      sum + Math.abs(score - redSorted[index]), 0)
    result.push({
      key: mask,
      blue: blueIndices.map(index => normalized[index]),
      red: redIndices.map(index => normalized[index]),
      blueTotal, redTotal,
      gap: Math.abs(blueTotal - redTotal),
      gapPercent: teamScorePercent(blueTotal, redTotal),
      profileDistance,
    })
  }
  return result.sort((a, b) => a.gap - b.gap ||
    a.profileDistance - b.profileDistance || a.key - b.key)
}

/** Rerolls may trade up to 50 total-score points for another similarly balanced split. */
export function comparableAssignments(assignments: TeamAssignment[]): TeamAssignment[] {
  if (!assignments.length) return []
  const best = assignments[0]
  return assignments.filter(item => item.gap <= best.gap + 50 &&
    item.profileDistance <= best.profileDistance + 100)
}
export function playerRankLabel(player: TeamPlayer): string {
  return TIER_LABELS[player.tier] + (needsDivision(player.tier) ? ' ' + player.division : '')
}
export function teamResultText(assignment: TeamAssignment, swapped = false): string {
  const blue = swapped ? assignment.red : assignment.blue
  const red = swapped ? assignment.blue : assignment.red
  const blueTotal = swapped ? assignment.redTotal : assignment.blueTotal
  const redTotal = swapped ? assignment.blueTotal : assignment.redTotal
  return [
    '[파티 놀이 · 팀 밸런서]',
    '블루팀: ' + blue.map(player => player.name + '(' + playerRankLabel(player) + ')').join(', '),
    '레드팀: ' + red.map(player => player.name + '(' + playerRankLabel(player) + ')').join(', '),
    '평균 점수: ' + (blueTotal / 5).toFixed(0) + ' / ' + (redTotal / 5).toFixed(0),
    '평균 격차: ' + assignment.gapPercent.toFixed(1) + '% (' + BALANCE_LABELS[balanceRating(assignment.gapPercent)] + ')',
    '※ 공식 MMR/승률이 아닌 자체 티어 환산 기준',
  ].join('\n')
}
