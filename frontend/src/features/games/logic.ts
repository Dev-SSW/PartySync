/** Secure, unbiased random selection for small party games. No cross-user synchronization. */
export function randomBelow(max: number): number {
  if (!Number.isSafeInteger(max) || max < 1 || max > 1000) throw new Error('Invalid random range')
  const range = 0x100000000
  const limit = Math.floor(range / max) * max
  const buffer = new Uint32Array(1)
  let sample: number
  do { crypto.getRandomValues(buffer); sample = buffer[0] } while (sample >= limit)
  return sample % max
}

export interface Ladder {
  participants: string[]
  outcomes: string[]
  rungs: number[][] // Each value connects adjacent columns (i,i+1).
  endColumns: number[]
}
export interface LadderPoint { x: number; y: number }
export function generateLadder(participants: string[], outcomes: string[]): Ladder {
  if (participants.length < 2 || participants.length > 8 || participants.length !== outcomes.length ||
      participants.some(x => !x.trim()) || outcomes.some(x => !x.trim()))
    throw new Error('사다리 타기는 참가자와 결과를 각각 2~8개 입력해야 합니다.')
  const n = participants.length
  const rowCount = Math.max(10, n * 3)
  const rungs: number[][] = []
  for (let row = 0; row < rowCount; row++) {
    const connected: number[] = []
    for (let col = 0; col < n - 1; col++) {
      if (connected.includes(col - 1)) continue
      if (randomBelow(3) === 0) connected.push(col)
    }
    // Empty rows are valid. For two participants, forcing a connection in
    // every one of the ten rows always yields the identity permutation.
    rungs.push(connected)
  }
  const endColumns = participants.map((_, start) => {
    let col = start
    for (const row of rungs) {
      if (row.includes(col)) col++
      else if (row.includes(col - 1)) col--
    }
    return col
  })
  return { participants: [...participants], outcomes: [...outcomes], rungs, endColumns }
}
export function ladderPath(ladder: Ladder, start: number): LadderPoint[] {
  if (start < 0 || start >= ladder.participants.length) throw new Error('Invalid ladder start')
  const n=ladder.participants.length
  const x=(col:number)=>((col+1)*1000)/(n+1)
  const y=(row:number)=>80+row*420/ladder.rungs.length
  let col=start
  const points:LadderPoint[]=[{x:x(col),y:60}]
  for(let row=0;row<ladder.rungs.length;row++) {
    points.push({x:x(col),y:y(row)})
    if(ladder.rungs[row].includes(col))col++
    else if(ladder.rungs[row].includes(col-1))col--
    points.push({x:x(col),y:y(row)})
  }
  points.push({x:x(col),y:540})
  return points
}
export function wheelTarget(current: number, index: number, total: number): number {
  if(index<0||index>=total||total<2||total>12)throw new Error('Invalid wheel choice')
  const center = (index + .5) * 360 / total
  const target = (360 - center) % 360
  return current + 360 * (5 + randomBelow(3)) + (target - current % 360 + 360) % 360
}
export function shareText(kind:'wheel'|'ladder',result:string):string {
  const prefix=kind==='wheel'?'[파티 놀이 · 돌림판] ':'[파티 놀이 · 사다리] '
  return (prefix+result).slice(0,500)
}
