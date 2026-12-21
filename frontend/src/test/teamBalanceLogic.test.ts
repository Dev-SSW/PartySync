import {
  BALANCE_LABELS, DIVISIONS, TIERS, balanceRating, calculateTeamAssignments,
  comparableAssignments, needsDivision, playerRankLabel, playerScore,
  teamResultText, validateTeamPlayers, type TeamPlayer,
} from '../features/games/teamBalanceLogic'

const players = (): TeamPlayer[] => Array.from({ length: 10 }, (_, i) => ({
  id: i + 1, name: '참가자 ' + (i + 1), tier: 'GOLD', division: 'IV',
}))

it('아이언~다이아몬드는 IV~I, 마스터 이상은 단계 없는 고정 점수로 계산한다', () => {
  const p = players()[0]
  expect(DIVISIONS).toEqual(['IV','III','II','I'])
  expect(TIERS).toHaveLength(10)
  expect(playerScore({ ...p, tier:'IRON', division:'IV' })).toBe(100)
  expect(playerScore({ ...p, tier:'IRON', division:'I' })).toBe(175)
  expect(playerScore({ ...p, tier:'DIAMOND', division:'I' })).toBe(775)
  expect(playerScore({ ...p, tier:'MASTER', division:null })).toBe(800)
  expect(playerScore({ ...p, tier:'GRANDMASTER', division:null })).toBe(900)
  expect(playerScore({ ...p, tier:'CHALLENGER', division:null })).toBe(1000)
  expect(needsDivision('DIAMOND')).toBe(true)
  expect(needsDivision('MASTER')).toBe(false)
  expect(playerRankLabel({ ...p, tier:'MASTER', division:null })).toBe('마스터')
  expect(() => playerScore({ ...p, tier:'MASTER', division:'I' })).toThrow()
})

it('중복 이름·미입력·단계 오류를 차단하고 정규화된 이름 충돌도 검증한다', () => {
  const values = players()
  expect(validateTeamPlayers(values)).toBeNull()
  expect(validateTeamPlayers(values.slice(0,9))).toMatch(/10명/)
  expect(validateTeamPlayers([{ ...values[0], name:' ' }, ...values.slice(1)])).toMatch(/이름/)
  const duplicates = players()
  duplicates[0].name='가'
  duplicates[1].name='가'
  expect(validateTeamPlayers(duplicates)).toMatch(/중복/)
  const wrongTier = players()
  wrongTier[0] = { ...wrongTier[0], tier:'MASTER', division:'IV' }
  expect(validateTeamPlayers(wrongTier)).toMatch(/마스터 이상/)
})

it('10명에서 서로 대칭인 팀을 제거하여 정확히 126개를 전수 탐색한다', () => {
  const result = calculateTeamAssignments(players())
  expect(result).toHaveLength(126)
  expect(new Set(result.map(row=>row.key)).size).toBe(126)
  for (const row of result) {
    expect(row.blue).toHaveLength(5)
    expect(row.red).toHaveLength(5)
    expect(row.blue.some(p=>p.id===1)).toBe(true)
    expect(new Set([...row.blue,...row.red].map(p=>p.id)).size).toBe(10)
    expect(row.blueTotal + row.redTotal).toBe(4000)
    expect(row.gap).toBe(0)
  }
  expect(comparableAssignments(result)).toHaveLength(126)
  expect(balanceRating(result[0].gapPercent)).toBe('very-good')
})

it('티어 점수 차이를 최소화하고 같은 격차에서는 분포 차이도 비교한다', () => {
  const values=players()
  values[0]={...values[0],tier:'DIAMOND',division:'I'}
  values[1]={...values[1],tier:'PLATINUM',division:'II'}
  values[2]={...values[2],tier:'SILVER',division:'III'}
  values[3]={...values[3],tier:'BRONZE',division:'I'}
  values[4]={...values[4],tier:'EMERALD',division:'I'}
  const combinations=calculateTeamAssignments(values)
  expect(combinations).toHaveLength(126)
  const best=combinations[0]
  expect(combinations.every(x=>x.gap>=best.gap)).toBe(true)
  expect(combinations.filter(x=>x.gap===best.gap).every(x=>x.profileDistance>=best.profileDistance)).toBe(true)
  const alternatives=comparableAssignments(combinations)
  expect(alternatives).toContain(best)
  expect(alternatives.every(x=>x.gap<=best.gap+50 && x.profileDistance<=best.profileDistance+100)).toBe(true)
})

it('어떤 조합도 균형을 맞출 수 없다면 경고 수준을 정확히 판정한다', () => {
  const values: TeamPlayer[] = players().map(p=>({ ...p,tier:'IRON' as const,division:'IV' as const }))
  values[0]={...values[0],tier:'CHALLENGER',division:null}
  const best=calculateTeamAssignments(values)[0]
  expect(best.gap).toBe(900)
  expect(best.gapPercent).toBeGreaterThan(20)
  expect(balanceRating(best.gapPercent)).toBe('poor')
  expect(balanceRating(5)).toBe('very-good')
  expect(balanceRating(10)).toBe('good')
  expect(balanceRating(20)).toBe('caution')
  expect(BALANCE_LABELS.poor).toBe('불균형')
})

it('팀 교환은 구성 점수를 바꾸지 않고 공유 결과의 팀만 맞바꾼다', () => {
  const best=calculateTeamAssignments(players())[0]
  const normal=teamResultText(best)
  const swapped=teamResultText(best,true)
  expect(normal).toContain('블루팀 · 평균')
  expect(normal).toContain('레드팀 · 평균')
  expect(normal.split('\n').filter(line => line.startsWith('• '))).toHaveLength(10)
  expect(swapped).not.toBe(normal)
  const sections = swapped.split('\n\n')
  expect(sections[1]).toContain(best.red[0].name)
  expect(sections[2]).toContain(best.blue[0].name)
  expect(normal.length).toBeLessThanOrEqual(500)
})
