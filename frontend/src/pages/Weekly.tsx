import { useEffect, useMemo, useState } from 'react'
import { useSearchParams } from 'react-router-dom'
import { CalendarViewTabs } from '../components/CalendarViewTabs'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { CalendarDays, Save, RotateCcw } from 'lucide-react'
import { api, ApiError, isTemporaryError } from '../api/client'
import { useGroupSession } from '../features/member/Auth'
import { Feedback, Loading } from '../components/Feedback'
import { WeeklySlotEditor } from '../components/SlotEditor'
import { addDays, cellsToSlots, cellsToWeekly, DAY_LABELS, emptyCells, sunday, seoulToday, slotsToCells, weekDates, weekdayIndex, weeklyToCells } from '../utils/schedule'
import { useUnsaved } from '../hooks/useUnsaved'
import type { WeeklySchedule, OverrideSchedule } from '../types/api'

export function Weekly() {
  const { session, key } = useGroupSession()
  const [params] = useSearchParams()
  const mode = params.get('mode') === 'repeating' ? 'repeating' : 'week'
  const [weekStart, setWeekStart] = useState(() => sunday(seoulToday()))
  const [dirty, setDirty] = useState(false)
  const query = useQuery({ queryKey: [...key, 'weekly'], queryFn: () => api.weekly(session!) })
  if (query.isPending) return <Loading />
  if (!query.data || (query.error && !isTemporaryError(query.error)))
    return <Feedback error={query.error} retry={() => void query.refetch()} />
  return (
    <section className="page weekly-page">
      <div className="section-head editor-heading party-page-heading">
        <div><h1><CalendarDays size={27} aria-hidden="true"/>{mode === 'week' ? '주간 일정' : '반복 일정'}</h1><p className="muted">반복 일정과 선택한 한 주의 가능 시간을 설정하세요.</p></div>
        <CalendarViewTabs groupId={session!.groupId} mode={mode}/>
      </div>
      {query.error && <Feedback error={query.error} retry={() => void query.refetch()} />}
      {mode === 'repeating'
        ? <WeeklyEditor key={String(session!.revision) + ':repeating'} initial={query.data} onDirty={setDirty} />
        : <WeekDateEditor key={weekStart} weekStart={weekStart} initial={query.data}
            onDirty={setDirty} onMove={next => {
              if (dirty && !window.confirm('저장하지 않은 변경사항이 있습니다. 다른 주로 이동할까요?')) return
              setDirty(false)
              setWeekStart(next)
            }}/>
      }
    </section>
  )
}
function WeeklyEditor({ initial, onDirty }: { initial: WeeklySchedule; onDirty: (value: boolean) => void }) {
  const { session, key } = useGroupSession()
  const client = useQueryClient()
  const [cells, setCells] = useState(() => weeklyToCells(initial.slots))
  const [saved, setSaved] = useState(() => JSON.stringify(cellsToWeekly(cells)))
  const [success, setSuccess] = useState(false)
  const [revision, setRevision] = useState(initial.revision)
  const latest = useMutation({ mutationFn: () => api.weekly(session!), onSuccess: data => {
    setRevision(data.revision)
    setSaved(JSON.stringify(cellsToWeekly(weeklyToCells(data.slots))))
  } })
  const dirty = saved !== JSON.stringify(cellsToWeekly(cells))
  useUnsaved(dirty)
  useEffect(() => onDirty(dirty), [dirty, onDirty])
  const save = useMutation({
    mutationFn: () => api.saveWeekly(session!, cellsToWeekly(cells), revision),
    onSuccess: async (data) => {
      setSaved(JSON.stringify(data.slots))
      setCells(weeklyToCells(data.slots))
      setRevision(data.revision)
      setSuccess(true)
      await client.invalidateQueries({ queryKey: key })
    },
  })
  const conflict = save.error instanceof ApiError && save.error.code === 'AVAILABILITY_EDIT_CONFLICT'
  return (
    <div className="schedule-setting-panel">
      <div className="schedule-section-intro"><h2>반복 일정 설정</h2>
        <p className="muted">매주 반복되는 기본 가능한 시간을 설정합니다. 특정 주의 변경은 주간 일정 설정에서 관리합니다.</p></div>
      <div className="weekly-layout"><div className="card editor-card">
        <div className="section-head">
          <div>
            <strong>가능한 시간 선택</strong>
            <p className="small-text muted">
              칸을 누르거나 마우스로 이어서 선택하세요. 선택된 칸을 다시 누르면 해제됩니다.
            </p>
          </div>
          <button
            className="button small"
            disabled={save.isPending}
            onClick={() => {
              setCells(Array.from({ length: 7 }, emptyCells))
              setSuccess(false)
            }}
          >
            <RotateCcw size={15} /> 전체 비우기
          </button>
        </div>
        <WeeklySlotEditor
          cells={cells}
          disabled={save.isPending}
          onChange={(next) => {
            setCells(next)
            setSuccess(false)
          }}
        />
        <div className="editor-bottom">
          <span className="small-text muted">
            {dirty ? '아직 저장하지 않은 변경 사항이 있어요.' : '현재 저장된 일정입니다.'}
          </span>
          <button
            className="button primary"
            disabled={save.isPending || latest.isPending || conflict || !dirty}
            onClick={() => save.mutate()}
          >
            <Save size={17} />
            {save.isPending ? '저장 중…' : '반복 일정 저장'}
          </button>
        </div>
        {save.error && <Feedback error={save.error} />}
        {conflict && <button type="button" className="button" disabled={latest.isPending} onClick={() => latest.mutate(undefined, {
          onSuccess: () => save.reset(),
        })}>최신 반복 일정 확인 후 계속 편집</button>}
        {latest.error && <Feedback error={latest.error} />}
        {success && (
          <p role="status" className="feedback success">
            반복 일정을 저장했어요. 그룹 시간표에도 반영됩니다.
          </p>
        )}
      </div>
      <aside className="card weekly-guidance"><h2>반복 일정 적용 안내</h2><p>매주 가능한 시간을 선택하고 저장하세요.</p><p>주간 일정 설정의 예외는 반복 설정을 변경하지 않습니다.</p><p>선택한 시간을 다시 클릭하면 해제됩니다.</p><p className="muted small-text">저장 버튼을 누르면 변경 사항이 적용됩니다.</p></aside></div>
    </div>
  )
}

function WeekDateEditor({weekStart, initial, onDirty, onMove}: {
  weekStart: string; initial: WeeklySchedule; onDirty: (value:boolean)=>void;
  onMove: (value:string)=>void
}) {
  const {session,key}=useGroupSession()
  const [saving, setSaving] = useState(false)
  const days=useMemo(()=>weekDates(weekStart),[weekStart])
  const overrides=useQuery({queryKey:[...key,'overrides','week',weekStart],
    queryFn:()=>api.overrides(session!,days[0],days[6],true)})
  return <div className="schedule-setting-panel">
    <div className="schedule-section-intro"><h2>주간 일정 설정</h2>
      <p className="muted">이 주에만 적용되는 날짜별 일정을 한꺼번에 편집합니다. 반복 일정은 변경되지 않습니다.</p>
    </div>
    <div className="schedule-week-navigation">
      <button type="button" className="button" disabled={saving} onClick={()=>onMove(addDays(weekStart,-7))}>이전 주</button>
      <strong>{days[0]} ~ {days[6]}</strong>
      <button type="button" className="button" disabled={saving} onClick={()=>onMove(addDays(weekStart,7))}>다음 주</button>
    </div>
    {overrides.error && overrides.data &&
      <Feedback error={overrides.error} retry={()=>void overrides.refetch()}/>}
    {overrides.isPending?<Loading/>:overrides.error && !overrides.data?
      <Feedback error={overrides.error} retry={()=>void overrides.refetch()}/>:
      <WeekDateGrid key={weekStart} days={days} overrides={overrides.data ?? []}
        weekly={initial} onDirty={onDirty} onSaving={setSaving}/>}
  </div>
}
function WeekDateGrid({days,overrides,weekly,onDirty,onSaving}:{
  days:string[];overrides:OverrideSchedule[];weekly:WeeklySchedule;onDirty:(value:boolean)=>void;onSaving:(value:boolean)=>void
}) {
  const {session,key}=useGroupSession()
  const client=useQueryClient()
  const weeklyCells=useMemo(()=>{
    const canonical=weeklyToCells(weekly.slots)
    return days.map(date=>canonical[weekdayIndex(date)])
  },[days,weekly.slots])
  const baseline=useMemo(()=>days.map((date,i)=>{
    const override=overrides.find(row=>row.date===date)
    return override && override.present !== false ? slotsToCells(override.slots) : [...weeklyCells[i]]
  }),[days,overrides,weeklyCells])
  const [cells,setCells]=useState<boolean[][]>(()=>baseline.map(day=>[...day]))
  const [saved,setSaved]=useState<boolean[][]>(()=>baseline.map(day=>[...day]))
  const [success,setSuccess]=useState(false)
  const [partial, setPartial] = useState<{ saved: string[]; failed: string; unattempted: string[] } | null>(null)
  const [versions, setVersions] = useState(() => Object.fromEntries(overrides.map(row => [row.date, row])))
  const latest = useMutation({ mutationFn: (date: string) => api.overrides(session!, date, date, true), onSuccess: ([row], date) => {
    const index = days.indexOf(date)
    setVersions(previous => ({ ...previous, [date]: row }))
    setSaved(previous => previous.map((day, i) => i !== index ? day : row && row.present !== false ? slotsToCells(row.slots) : weeklyCells[i]))
  } })
  const changedDays=days.filter((_,i)=>JSON.stringify(cells[i])!==JSON.stringify(saved[i]))
  const dirty=changedDays.length>0
  useUnsaved(dirty)
  useEffect(()=>onDirty(dirty),[dirty,onDirty])
  const copyPreviousWeek=useMutation({
    mutationFn:()=>api.overrides(session!,addDays(days[0],-7),addDays(days[6],-7)),
    onSuccess: previous=>{
      const copied=days.map((date,i)=>{
        const old=previous.find(entry=>entry.date===addDays(date,-7))
        return old?slotsToCells(old.slots):[...weeklyCells[i]]
      })
      setCells(copied)
      setSuccess(false)
    },
  })
  const save=useMutation({
    mutationFn:async(changes: { date: string; index: number; draft: boolean[]; useRecurring: boolean; previous?: OverrideSchedule }[])=>{
      const committed: string[] = []
      for (const [position, change] of changes.entries()) {
        try {
          const revision = change.previous?.revision
          let updated: OverrideSchedule
          if (change.useRecurring) {
            await api.deleteOverride(session!, change.date, revision)
            updated = { date: change.date, slots: [], present: false,
              revision: revision === undefined || change.previous?.present === false ? revision : revision + 1 }
          } else updated = await api.saveOverride(session!, change.date, cellsToSlots(change.draft), revision)
          setVersions(previous => ({ ...previous, [change.date]: updated }))
        } catch (error) {
          setPartial({ saved: committed, failed: change.date, unattempted: changes.slice(position + 1).map(item => item.date) })
          throw error
        }
        committed.push(change.date)
        setSaved(previous => previous.map((day, index) => index === change.index ? change.draft : day))
      }
    },
    onSuccess:()=>setSuccess(true),
    onSettled:async()=>{
      await Promise.all([
        client.invalidateQueries({queryKey:[...key,'overrides']}),
        client.invalidateQueries({queryKey:[...key,'availability']}),
        client.invalidateQueries({queryKey:[...key,'common']}),
        client.invalidateQueries({queryKey:[...key,'attendance']}),
      ])
      onSaving(false)
    },
  })
  function saveWeek() {
    setSuccess(false)
    setPartial(null)
    onSaving(true)
    save.mutate(changedDays.map(date => {
      const index = days.indexOf(date)
      const draft = [...cells[index]]
      return { date, index, draft, previous: versions[date], useRecurring: JSON.stringify(cellsToSlots(draft)) === JSON.stringify(cellsToSlots(weeklyCells[index])) }
    }))
  }
  const conflict = save.error instanceof ApiError && save.error.code === 'AVAILABILITY_EDIT_CONFLICT'
  return <div className="card editor-card schedule-week-editor">
    <div className="section-head schedule-week-editor-head">
      <div><strong>선택한 주의 가능 시간</strong>
        <p className="small-text muted">날짜별 시간 칸을 클릭하거나 드래그해 편집하세요.</p></div>
      <div className="schedule-week-import-actions">
        <button type="button" className="button small" disabled={save.isPending||copyPreviousWeek.isPending} onClick={()=>{
          setCells(weeklyCells.map(day=>[...day]));setSuccess(false)
        }}><RotateCcw size={15}/>반복 일정 불러오기</button>
        <button type="button" className="button small" disabled={save.isPending||copyPreviousWeek.isPending}
          onClick={()=>{
            if(window.confirm('지난주 시간표를 가져오면 현재 화면의 미저장 편집 내용이 덮어써집니다. 가져온 결과는 저장 전까지 실제 일정에 반영되지 않습니다. 계속할까요?')) copyPreviousWeek.mutate()
          }}>지난주 일정 가져오기</button>
      </div>
    </div>
    <WeeklySlotEditor cells={cells} disabled={save.isPending||copyPreviousWeek.isPending}
      headings={days.map(date=>date.slice(8)+' '+DAY_LABELS[weekdayIndex(date)])}
      onChange={next=>{setCells(next);setSuccess(false)}}/>
    <div className="editor-bottom"><span className="small-text muted">
        {dirty ? changedDays.length+'개 날짜에 저장하지 않은 변경사항이 있습니다.' : '저장된 주간 일정입니다.'}
      </span>
      <button type="button" className="button primary" disabled={save.isPending||latest.isPending||conflict||copyPreviousWeek.isPending||!dirty}
        onClick={saveWeek}><Save size={17}/>
        {save.isPending?'저장 중…':'주간 일정 저장'}</button>
    </div>
    {copyPreviousWeek.error&&<Feedback error={copyPreviousWeek.error}/>}
    {partial && <p className="feedback error" role="alert">
      {partial.saved.length > 0 && `저장 완료 ${partial.saved.join(', ')}. `}
      {`저장 실패 ${partial.failed}. `}
      {partial.unattempted.length > 0 && `저장 대기 ${partial.unattempted.join(', ')}. `}
      남은 날짜의 변경사항을 다시 저장할 수 있습니다.
    </p>}
    {conflict && partial && <button type="button" className="button" disabled={latest.isPending} onClick={() => latest.mutate(partial.failed, {
      onSuccess: () => { setPartial(null); save.reset() },
    })}>해당 날짜의 최신 일정 확인 후 계속 편집</button>}
    {latest.error && <Feedback error={latest.error} />}
    {success&&<p className="feedback success" role="status">선택한 주의 변경사항이 저장되었습니다.</p>}
  </div>
}
