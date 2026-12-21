import type { Session } from '../member/storage'
import { useEffect, useState } from 'react'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { Bell, ChevronDown } from 'lucide-react'
import { pushApi, type PushCategory, type PushEvent, type QuietHours } from '../../api/push'
import { useGroupSession } from '../member/Auth'
import { applicationServerKey, pushSupport, readyServiceWorker } from './push'
import { Modal } from '../../components/Modal'
import './notificationCategories.css'
import { InstallHint } from '../../components/InstallHint'
import { InstallGuide } from '../../components/InstallGuide'
import { readNotificationChoice, reconnectDismissKey, saveNotificationChoice, type NotificationChoice } from './notificationChoice'

/** 알림 권한은 사용자가 버튼을 눌렀을 때만 요청한다. 구독은 기기·파티별로 관리한다. */
interface Presentation { memberId: number; promptOnly?: boolean; promptFirstVisit?: boolean }
export function PartyNotifications(props: Presentation) {
  const { session, key } = useGroupSession()
  return <PartyNotificationControl {...props} session={session!} cacheKey={key} />
}

/** Same subscription flow, also usable for an already authenticated party in the settings overview. */
export function PartyNotificationControl({ memberId, session, cacheKey: key, promptOnly = false, promptFirstVisit = true }: Presentation & { session: Session; cacheKey: readonly unknown[] }) {
  const support = pushSupport()
  const client = useQueryClient()
  const [message, setMessage] = useState('')
  const [quietDraft,setQuietDraft] = useState<{start:string;end:string}|null>(null)
  const [quietEditing,setQuietEditing] = useState(false)
  const [expandedGroups,setExpandedGroups] = useState<Record<string,boolean>>({})
  const [choice, setChoice] = useState(() => readNotificationChoice(memberId))
  const [installGuide, setInstallGuide] = useState(false)
  // Only an earlier explicit opt-in may be restored. An explicit OFF is never re-enabled.
  const [restoreState,setRestoreState] = useState<'idle' | 'checking' | 'restored' | 'manual'>('idle')
  const [reconnectDismissed,setReconnectDismissed] = useState(() => {
    try { return sessionStorage.getItem(reconnectDismissKey(memberId)) === '1' }
    catch { return false }
  })
  function dismissReconnect() {
    setReconnectDismissed(true)
    try { sessionStorage.setItem(reconnectDismissKey(memberId), '1') }
    catch { /* The reminder can still be dismissed for this render. */ }
  }
  function choose(value: NotificationChoice) {
    saveNotificationChoice(memberId, value)
    setChoice(value)
  }
  const preferences = useQuery({
    queryKey: [...key, 'push-preferences'], enabled: support === 'ready' && !promptOnly,
    queryFn: () => pushApi.preferences(session!),
    retry: false,
  })
  const changePreference = useMutation({
    mutationFn: ({ categories, enabled }: { categories: PushCategory[]; enabled: boolean }) =>
      Promise.all(categories.map(category=>pushApi.setPreference(session!, category, enabled))),
    // A multi-category update may partially succeed; reload even if one call fails.
    onSettled: () => client.invalidateQueries({ queryKey: [...key, 'push-preferences'] }),
  })
  const eventNames: Record<PushEvent,string> = {
    INSTANT_RECRUITMENT:'즉석 모집 생성·정원·성사·취소',RECRUITMENT_CREATED:'새 모임 모집',RECRUITMENT_CHANGED:'참여 중인 모임 시간 변경',
    RECRUITMENT_FULL:'모임 정원 충족',RECRUITMENT_CLOSED:'모임 모집 마감',
    RECRUITMENT_START:'모임 시작 1시간 전',RECRUITMENT_UNANSWERED:'모임 투표 미응답 · 마감 24시간 전',
    SCHEDULE_CHANGED:'파티원 일정 변경',WEEKLY_CHECK:'월요일 이번 주 일정 확인',
    NOTICE_NEW:'새 공지',COMMENT_NEW:'내 게시글의 새 댓글',
    BOARD_POLL_CREATED:'새 게시판 투표',BOARD_POLL_CLOSED:'게시판 투표 마감',
  }
  const eventCategory: Record<PushEvent,PushCategory> = {
    INSTANT_RECRUITMENT:'RECRUITMENT',RECRUITMENT_CREATED:'RECRUITMENT',RECRUITMENT_CHANGED:'RECRUITMENT',
    RECRUITMENT_FULL:'RECRUITMENT',RECRUITMENT_CLOSED:'RECRUITMENT',
    RECRUITMENT_START:'RECRUITMENT',RECRUITMENT_UNANSWERED:'RECRUITMENT',
    SCHEDULE_CHANGED:'SCHEDULE',WEEKLY_CHECK:'SCHEDULE',
    NOTICE_NEW:'NOTICE',COMMENT_NEW:'COMMENT',
    BOARD_POLL_CREATED:'BOARD_POLL',BOARD_POLL_CLOSED:'BOARD_POLL',
  }
  const groups: {label:string;categories:PushCategory[];events:PushEvent[]}[] = [
    {label:'모임',categories:['RECRUITMENT'],events:['INSTANT_RECRUITMENT','RECRUITMENT_CREATED','RECRUITMENT_CHANGED','RECRUITMENT_START','RECRUITMENT_UNANSWERED','RECRUITMENT_FULL','RECRUITMENT_CLOSED']},
    {label:'일정',categories:['SCHEDULE'],events:['SCHEDULE_CHANGED','WEEKLY_CHECK']},
    {label:'게시판',categories:['NOTICE','COMMENT','BOARD_POLL'],events:['NOTICE_NEW','COMMENT_NEW','BOARD_POLL_CREATED','BOARD_POLL_CLOSED']},
  ]
  const eventSettings=useQuery({queryKey:[...key,'push-event-preferences'],enabled:support==='ready'&&!promptOnly,
    queryFn:()=>pushApi.events(session!),retry:false})
  const changeEvent=useMutation({mutationFn:({event,enabled}:{event:PushEvent;enabled:boolean})=>pushApi.setEvent(session!,event,enabled),
    onSuccess:()=>client.invalidateQueries({queryKey:[...key,'push-event-preferences']})})
  const quiet=useQuery({queryKey:[...key,'push-quiet-hours'],enabled:support==='ready'&&!promptOnly,
    queryFn:()=>pushApi.quietHours(session!),retry:false})
  const changeQuiet=useMutation({
    mutationFn:({hours}:{hours:QuietHours;finishEdit:boolean})=>pushApi.setQuietHours(session!,hours),
    onSuccess:async(_result,request)=>{
      await client.invalidateQueries({queryKey:[...key,'push-quiet-hours']})
      // Changing the enable switch never silently commits or discards an unsaved time draft.
      if(request.finishEdit){setQuietDraft(null);setQuietEditing(false)}
    }})
  const quietStart=quietDraft?.start??quiet.data?.start??'22:00'
  const quietEnd=quietDraft?.end??quiet.data?.end??'08:00'
  const quietDirty=!!quiet.data && (quietStart!==quiet.data.start||quietEnd!==quiet.data.end)
  const quietValid=/^([01]\d|2[0-3]):[0-5]\d$/.test(quietStart)
    && /^([01]\d|2[0-3]):[0-5]\d$/.test(quietEnd) && quietStart!==quietEnd
  const query = useQuery({
    queryKey: [...key, 'push'], enabled: support === 'ready', retry: false,
    queryFn: async () => {
      const config = await pushApi.configuration(session!)
      if (!config.enabled) return { ...config, subscribed: false }
      const registration = await navigator.serviceWorker.getRegistration('/')
      const subscription = await registration?.pushManager.getSubscription()
      const status = subscription ? await pushApi.status(session!, subscription.endpoint) : { subscribed: false }
      return { ...config, subscribed: status.subscribed }
    },
  })
  const missingEarlierSubscription = choice === 'enabled' && support === 'ready'
    && query.isSuccess && query.data.enabled && !query.data.subscribed
  useEffect(() => {
    if (!missingEarlierSubscription) return
    if (Notification.permission !== 'granted') {
      setRestoreState('manual')
      return
    }
    let cancelled = false
    setRestoreState('checking')
    void (async () => {
      // Reuse only an existing browser subscription. Creating a new subscription or
      // requesting notification permission needs an explicit user action.
      const registration = await readyServiceWorker()
      const subscription = await registration.pushManager.getSubscription()
      if (!subscription) { if (!cancelled) setRestoreState('manual'); return }
      const publicKey = applicationServerKey(query.data!.publicKey)
      const subscribedKey = subscription.options.applicationServerKey
      if (subscribedKey) {
        const actual = new Uint8Array(subscribedKey)
        if (actual.length !== publicKey.length || !actual.every((v,i) => v === publicKey[i])) {
          if (!cancelled) setRestoreState('manual')
          return
        }
      }
      if (cancelled || readNotificationChoice(memberId) !== 'enabled') {
        if (!cancelled) setRestoreState('manual')
        return
      }
      await pushApi.subscribe(session, subscription.toJSON())
      if (cancelled) return
      setRestoreState('restored')
      await client.invalidateQueries({ queryKey: [...key, 'push'] })
    })().catch(() => { if (!cancelled) setRestoreState('manual') })
    return () => { cancelled = true }
  // Session/status changes may cancel an earlier attempt. Do not gate on its
  // previous checking state, which would strand the replacement attempt.
  }, [missingEarlierSubscription, query.data?.publicKey, query.dataUpdatedAt, memberId, session.revision, client])
  const reconnectRequired = missingEarlierSubscription && restoreState === 'manual'
  const action = useMutation({
    mutationFn: async () => {
      setMessage('')
      if (query.data?.subscribed) {
        const registration = await navigator.serviceWorker.getRegistration('/')
        const subscription = await registration?.pushManager.getSubscription()
        if (subscription) await pushApi.unsubscribe(session!, subscription.endpoint)
        // 다른 파티도 같은 브라우저 구독을 사용하므로 브라우저 구독 자체는 유지한다.
        setMessage('이 기기에서 이 파티의 알림을 껐습니다.')
        return 'disabled' as const
      }
      // Avoid re-prompting when permission has already been granted.
      const permission = Notification.permission === 'granted' ? 'granted' : await Notification.requestPermission()
      if (permission !== 'granted') { setMessage('알림 권한이 허용되지 않았어요. 기기의 앱·브라우저 설정에서 알림을 허용해 주세요.'); return 'denied' as const }
      const registration = await readyServiceWorker()
      let subscription = await registration.pushManager.getSubscription()
      const serverKey = applicationServerKey(query.data!.publicKey)
      if (subscription?.options.applicationServerKey && !new Uint8Array(subscription.options.applicationServerKey).every((value, index) => value === serverKey[index])) {
        await subscription.unsubscribe(); subscription = null
      }
      subscription ??= await registration.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: serverKey })
      await pushApi.subscribe(session!, subscription.toJSON())
      setMessage('이 기기에서 이 파티의 알림을 받습니다.')
      return 'enabled' as const
    },
    onSuccess: async result => {
      if (result === 'enabled') {
        choose('enabled')
        setRestoreState('restored')
        setReconnectDismissed(false)
        try { sessionStorage.removeItem(reconnectDismissKey(memberId)) } catch { /* ignore */ }
      }
      if (result === 'disabled') choose('disabled')
      if (result === 'denied' && choice !== 'enabled') choose('later')
      await client.invalidateQueries({ queryKey: [...key, 'push'] })
    },
  })
  const firstVisit = choice === null || (choice === 'install' && support === 'ready')
  const asking = installGuide || (promptFirstVisit && !reconnectDismissed &&
    (reconnectRequired || (firstVisit && (support === 'install' ||
      (support === 'ready' && query.isSuccess && query.data.enabled && !query.data.subscribed)))))
  function dismiss() {
    if (action.isPending) return
    if (installGuide) setInstallGuide(false)
    else if (reconnectRequired) dismissReconnect()
    else choose('later')
  }
  const feedback = <>
    {message && <p className="feedback" role="status">{message}</p>}
    {action.error && <p className="feedback error" role="alert">알림을 설정하지 못했어요. 연결과 기기의 알림 권한을 확인한 뒤 다시 시도해 주세요.</p>}
  </>
  return <>{!promptOnly && <section className="card party-push-control" aria-label="파티 푸시 알림">
    <div className="push-v2-subscription-head">
      <div><h2><Bell size={18} /> 파티 알림</h2>
        <p className="small-text muted">{support!=='ready' ? '기기에서 설정 필요' : query.isPending ? '푸시 수신 상태 확인 중' : !query.data?.enabled ? '푸시 서비스 준비 중' : query.data.subscribed ? '이 기기에서 수신 중' : restoreState==='checking' ? '이전 알림 연결 복구 중' : reconnectRequired ? '알림 연결 끊김 · 재연결 필요' : '이 기기에서 수신 꺼짐'}</p>
      </div>
    </div>
    <details className="push-v2-help">
      <summary>푸시 수신·개인정보 안내 <ChevronDown size={15} aria-hidden="true"/></summary>
      <p className="small-text muted">브라우저 권한: {typeof Notification === 'undefined' ? '미지원' : Notification.permission === 'granted' ? '허용' : Notification.permission === 'denied' ? '차단' : '선택 전'}</p>
      <p className="muted small-text">파티원의 일정 변경, 모임 모집·마감, 게시판 투표, 공지·댓글을 이 기기로 알려드립니다. 알림 종류와 조용한 시간은 아래에서 변경할 수 있습니다.</p>
      <p className="muted small-text">알림을 켜면 기기에 따라 Google·Apple·Mozilla·Microsoft 등의 푸시 중계 서버로 구독 정보와 암호화된 알림이 전달됩니다. <a href="/legal/privacy" target="_blank" rel="noopener noreferrer">개인정보 처리방침</a>을 확인해 주세요.</p>
      <p className="small-text muted">게시판 투표 생성은 푸시와 대화방 시스템 메시지로 안내합니다. 채팅 메시지는 미읽음 숫자로 확인하며 채팅 푸시는 현재 지원하지 않습니다.</p>
    </details>
    {support === 'install' ? <p className="muted small-text">앱을 홈 화면에 설치한 뒤 PartySync 아이콘으로 실행해 알림을 켜 주세요. iPhone은 iOS 16.4 이상에서 지원합니다.</p>
      : support === 'unsupported' ? <p className="muted small-text">이 환경에서는 푸시 알림을 지원하지 않습니다. 최신 브라우저에서 앱을 설치해 주세요.</p>
        : query.isPending ? <p className="muted small-text">알림 설정 확인 중…</p>
          : query.error ? <div><p className="feedback error">알림 설정을 불러오지 못했어요.</p><button className="button small" onClick={() => void query.refetch()}>알림 설정 다시 확인</button></div>
            : !query.data?.enabled ? <p className="muted small-text">아직 알림 서비스를 준비 중입니다.</p>
              : <button className="button small" disabled={action.isPending || (missingEarlierSubscription && restoreState === 'checking')} onClick={() => action.mutate()}>{action.isPending ? '알림 설정 중…' : query.data.subscribed ? '이 파티 알림 끄기' : '이 파티 알림 켜기'}</button>}
    {reconnectRequired && !promptOnly && <p className="feedback" role="status">
      이전에 허용한 이 기기의 푸시 연결이 끊어졌습니다. '이 파티 알림 켜기'를 눌러 다시 연결해 주세요.
    </p>}
    {!asking && feedback}
    <div className="party-push-categories" aria-label="알림 종류별 설정">
      <h3>알림 종류별 푸시 설정</h3>
      <p className="small-text muted">항목을 펼쳐 세부 알림을 설정할 수 있습니다. 인앱 기록은 별도로 유지됩니다.</p>
      {support === 'ready' && preferences.isPending && <p className="small-text muted">알림 설정 확인 중…</p>}
      {support === 'ready' && preferences.error && <p className="feedback error">알림 종류별 설정을 불러오지 못했어요.</p>}
      {support !== 'ready' && <p className="small-text muted">지원되는 기기·브라우저에서만 종류별 푸시를 설정할 수 있습니다.</p>}
      {groups.map(group=>{
        const entries=preferences.data?.filter(p=>group.categories.includes(p.category)) || []
        const categoryOn=entries.length===group.categories.length && entries.every(p=>p.enabled)
        const isExpanded=!!expandedGroups[group.label]
        const enabledEvents=group.events.filter(event=>eventSettings.data?.some(p=>p.event===event&&p.enabled)).length
        const eventId='push-v2-events-'+memberId+'-'+group.label
        return <div key={group.label} className="push-category-group push-v2-category">
          <div className="push-v2-group-head">
            <button type="button" className="push-v2-expand" aria-expanded={isExpanded} aria-controls={eventId}
              onClick={()=>setExpandedGroups(value=>({...value,[group.label]:!value[group.label]}))}>
              <strong>{group.label}</strong>
              <small>{eventSettings.data ? enabledEvents+' / '+group.events.length+'종 선택' : group.events.length+'종 알림'}</small>
              <ChevronDown size={17} aria-hidden="true"/>
            </button>
            <label className="push-v2-group-toggle"><span>{group.label}</span>
              <input type="checkbox" role="switch" checked={categoryOn}
                disabled={changePreference.isPending||!preferences.data}
                onChange={event=>changePreference.mutate({categories:group.categories,enabled:event.target.checked})}/>
            </label>
          </div>
          {isExpanded && <div id={eventId} className="push-category-events">
            {group.events.map(event=>{
              const current=eventSettings.data?.find(p=>p.event===event)
              const categoryEnabled=entries.some(p=>p.category===eventCategory[event]&&p.enabled)
              return <label key={event} className="push-category-option">
                <span>{eventNames[event]}</span>
                <input type="checkbox" role="switch" checked={current?.enabled??false}
                  disabled={!categoryEnabled||changeEvent.isPending||!current}
                  onChange={e=>changeEvent.mutate({event,enabled:e.target.checked})}/>
              </label>
            })}
          </div>}
        </div>
      })}
      <div className="push-category-group push-v2-quiet">
        <div className="push-v2-group-head">
          <div className="push-v2-quiet-summary"><h4>조용한 시간</h4>
            <small>{quiet.data ? quiet.data.enabled ? quiet.data.start+' ~ '+quiet.data.end : '사용 안 함' : '설정 확인 중'}</small>
          </div>
          <label className="push-v2-group-toggle"><span>조용한 시간 사용</span>
            <input type="checkbox" role="switch" checked={quiet.data?.enabled??false}
              disabled={!quiet.data||changeQuiet.isPending}
              onChange={e=>changeQuiet.mutate({hours:{enabled:e.target.checked,start:quiet.data!.start,end:quiet.data!.end},finishEdit:false})}/>
          </label>
        </div>
        {quiet.data && <button type="button" className="push-v2-edit-quiet"
          aria-expanded={quietEditing} onClick={()=>setQuietEditing(value=>!value)}>
          {quietEditing?'시간 편집 접기':'시간 변경'} <ChevronDown size={14} aria-hidden="true"/>
        </button>}
        {quietEditing&&quiet.data && <div className="push-quiet-inputs">
          <label>시작 <input type="time" value={quietStart} disabled={changeQuiet.isPending}
            onChange={e=>setQuietDraft({start:e.target.value,end:quietEnd})}/></label>
          <label>종료 <input type="time" value={quietEnd} disabled={changeQuiet.isPending}
            onChange={e=>setQuietDraft({start:quietStart,end:e.target.value})}/></label>
          <div className="push-v2-quiet-actions">
            <button type="button" className="button small" disabled={changeQuiet.isPending}
              onClick={()=>{setQuietDraft(null);setQuietEditing(false)}}>취소</button>
            <button type="button" className="button small" disabled={changeQuiet.isPending||!quietDirty||!quietValid}
              onClick={()=>changeQuiet.mutate({hours:{enabled:quiet.data!.enabled,start:quietStart,end:quietEnd},finishEdit:true})}>시간 저장</button>
          </div>
        </div>}
      </div>
      {(changePreference.error||changeEvent.error||changeQuiet.error)&&<p className="feedback error">설정을 저장하지 못했어요.</p>}
    </div>
  </section>}
    {asking && <Modal title={installGuide ? '앱 설치 후 알림을 켜 주세요' : reconnectRequired ? '파티 알림 연결이 끊겼습니다' : `${session!.name}의 파티 알림을 받을까요?`} onClose={dismiss}>
      <p>{reconnectRequired
        ? '이전에 허용한 푸시 수신이 현재 연결되지 않았습니다. 알림을 계속 받으려면 이 기기에서 다시 연결해 주세요. 기존 알림 종류별 설정은 유지됩니다.'
        : '모임 모집·시작, 다른 멤버의 일정 변경, 공지·댓글 등 파티 활동 알림을 받을 수 있습니다. 종류별 수신 여부는 알림 설정에서 변경할 수 있습니다.'}</p>
      <p className="muted small-text">푸시 알림 이용 시 브라우저가 정하는 외부 푸시 서비스(Google·Apple·Mozilla·Microsoft 등)로 암호화된 알림이 전송됩니다. <a href="/legal/privacy" target="_blank" rel="noopener noreferrer">개인정보 처리방침</a></p>
      {installGuide ? <>
        <p className="muted">앱을 설치한 뒤 PartySync 아이콘으로 실행해 이 파티에 입장하면 알림 수신 여부를 다시 안내합니다. 비회원 참여 정보는 다른 브라우저나 설치된 앱으로 자동 이전되지 않을 수 있으므로 초대 링크를 보관해 주세요. 설치만으로 알림이 켜지지는 않으며, 앱에서 권한을 허용해야 해요.</p>
        {/KAKAOTALK/i.test(navigator.userAgent) ? <InstallHint path={'/groups/' + session!.groupId} /> : <InstallGuide />}
        <button type="button" className="button" onClick={dismiss}>설치 후 설정할게요</button>
      </> : <>
        <p className="muted">{support === 'install' ? '알림 받기를 누르면 기기에 맞는 설치 방법을 안내합니다. 설치 후 PartySync 앱에서 알림 권한을 허용해 주세요.' : '알림 받기를 누른 뒤 기기의 알림 권한도 허용해 주세요.'} 나중에 알림함의 ‘알림 설정’에서 변경할 수 있어요.</p>
        <div className="actions wrap">
          <button type="button" className="button primary" disabled={action.isPending} onClick={() => {
            if (support === 'install') { choose('install'); setInstallGuide(true) }
            else action.mutate()
          }}>{action.isPending ? '알림 설정 중…' : reconnectRequired ? '알림 다시 연결' : '알림 받기'}</button>
          <button type="button" className="button" disabled={action.isPending} onClick={dismiss}>나중에</button>
        </div>
        {feedback}
      </>}
    </Modal>}
  </>
}
