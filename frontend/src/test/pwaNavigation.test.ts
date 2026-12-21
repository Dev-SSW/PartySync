import { canPopPwaDetail, isAndroidStandalonePwa, partyRouteChain, planPartyHistory, pwaReturnPath, readPartyHistory, type PartyHistory } from '../features/pwa/navigation'

const history=(paths:string[],baseIndex=0):PartyHistory=>({version:3,baseIndex,paths})
const root='/groups/1'
const origin=(pathname:string,search='',state:unknown=null,historyIndex=0)=>({pathname,search,state,historyIndex})
it('주요 메뉴는 동급이고 이전 메뉴의 필터나 상세 화면을 남기지 않는다',()=>{
  const current=history([root,root+'/posts?page=2',root+'/posts/9',root+'/posts/9/edit'])
  expect(planPartyHistory(current,3,root+'/manage',null)).toMatchObject([
    {action:'POP',path:root+'/posts?page=2',index:1,delta:-2},
    {action:'REPLACE',path:root+'/manage',index:1,paths:[root,root+'/manage']},
  ])
  expect(planPartyHistory(history([root,root+'/manage',root+'/members']),2,root,null)).toMatchObject([{action:'POP',path:root,index:0,delta:-2}])
})
it('동급 메뉴를 100회 바꿔도 홈과 현재 메뉴만 유지한다',()=>{
  let current=history([root,root+'/posts?page=2'])
  for(let i=0;i<100;i++){
    const target=[root+'/manage',root+'/lounge',root+'/calendar'][i%3]
    const steps=planPartyHistory(current,1,target,null)!
    expect(steps).toMatchObject([{action:'REPLACE',index:1,paths:[root,target]}])
    current=history(steps[0].paths)
  }
  expect(planPartyHistory(current,1,root,null)).toMatchObject([{action:'POP',index:0,delta:-1}])
})
it('상세와 수정은 실제 상위 목록의 필터만 유지한다',()=>{
  const current=history([root,root+'/posts?page=2'])
  const detail=planPartyHistory(current,1,root+'/posts/9?comment=3',null)!
  expect(detail).toMatchObject([{action:'PUSH',index:2,paths:[root,root+'/posts?page=2',root+'/posts/9?comment=3']}])
  expect(partyRouteChain(root+'/posts/9/edit',null,detail[0].paths)).toEqual([...detail[0].paths,root+'/posts/9/edit'])
  expect(partyRouteChain(root+'/posts/9',null,[root,root+'/manage'])).toEqual([root,root+'/posts',root+'/posts/9'])
})
it('알림 직접 진입과 파티 전환도 정해진 계층을 구성한다',()=>{
  expect(partyRouteChain(root+'/notification-settings',null)).toEqual([root,root+'/notifications',root+'/notification-settings'])
  expect(partyRouteChain(root+'/recruitments/9',null)).toEqual([root,root+'/recruitments/9'])
  expect(partyRouteChain(root+'/recruitments/9',{fromBoard:true},[root,root+'/posts?page=2'])).toEqual([root,root+'/posts?page=2',root+'/recruitments/9'])
  expect(planPartyHistory(history([root,root+'/manage',root+'/members']),2,'/groups/2',null)).toMatchObject([{action:'POP',index:0,delta:-2},{action:'REPLACE',path:'/groups/2',index:0,paths:['/groups/2']}])
})
it('채팅·모임 모달은 같은 화면 위에 독립 이력을 생성한다',()=>{
  expect(partyRouteChain(root+'?date=2030-01-01&meetingDate=2030-01-01',null)).toEqual([root,root+'/calendar?date=2030-01-01',root+'/calendar?date=2030-01-01&meetingDate=2030-01-01'])
  expect(partyRouteChain(root+'/posts?page=2&chat=1',null)).toEqual([root,root+'/posts?page=2',root+'/posts?page=2&chat=1'])
})
it('기록 검증 실패는 추측 POP를 하지 않고 현재 엔트리부터 계층을 구성한다',()=>{
  expect(readPartyHistory(root+'/posts',5,history([root,root+'/posts']))).toBeNull()
  expect(readPartyHistory(root+'/posts',1,history([root,root+'/posts']))).toEqual(history([root,root+'/posts']))
  expect(planPartyHistory(null,5,root+'/manage',null)).toMatchObject([{action:'REPLACE',index:5,path:root},{action:'PUSH',index:6,path:root+'/manage'}])
  expect(partyRouteChain('//evil.example/groups/1/posts',null)).toBeNull()
})
it('직전 목록 경로와 인덱스가 유효한 경우에만 명시적 POP를 허용한다',()=>{
  vi.spyOn(navigator,'userAgent','get').mockReturnValue('Android Chrome')
  vi.stubGlobal('matchMedia',()=>({matches:true}))
  const state={partySyncPwaDetailOrigin:{path:root+'/posts?page=2',index:1}}
  expect(canPopPwaDetail(origin(root+'/posts/9','',state,2),root+'/posts?page=2')).toBe(true)
  expect(pwaReturnPath(origin(root+'/posts/9','',state,2),root+'/posts')).toBe(root+'/posts?page=2')
  expect(pwaReturnPath(origin(root+'/posts/9','',state,3),root+'/posts')).toBe(root+'/posts')
  vi.spyOn(navigator,'userAgent','get').mockReturnValue('iPhone Safari')
  expect(isAndroidStandalonePwa()).toBe(false)
})

it('전역 화면도 동급 메뉴와 상위 계층을 구분한다',()=>{
  const base=history([root,root+'/posts?page=2'])
  expect(planPartyHistory(base,1,'/admin/tickets',null)).toMatchObject([
    {action:'REPLACE',path:'/admin',index:1},{action:'PUSH',path:'/admin/tickets',index:2}
  ])
  expect(partyRouteChain('/admin/appeals',null,[root,'/admin','/admin/members'])).toEqual([root,'/admin','/admin/members','/admin/appeals'])
  expect(partyRouteChain('/account/groups',null,[root,'/account'])).toEqual([root,'/account/groups'])
  expect(partyRouteChain('/groups/new',null,[root,'/account/groups'])).toEqual([root,'/account/groups','/groups/new'])
  expect(partyRouteChain('/notification-settings',null)).toEqual(['/','/notifications','/notification-settings'])
  expect(partyRouteChain('/support/12?groupId=1',null)).toEqual([root,'/support?groupId=1','/support/12?groupId=1'])
  expect(partyRouteChain('/legal/terms?groupId=1',null)).toEqual([root,'/service-info?groupId=1','/legal/terms?groupId=1'])
  expect(partyRouteChain('/unknown',null)).toEqual(['/','/unknown'])
  expect(partyRouteChain('/launch',null)).toBeNull()
})
it('인증과 복구 코드 경로는 이전 보호 페이지 또는 일회성 페이지를 부모로 남기지 않는다',()=>{
  expect(partyRouteChain('/login',null,[root,'/account'])).toEqual(['/','/login'])
  expect(partyRouteChain('/recover?returnTo=%2Fjoin',null)).toEqual(['/','/join','/login?returnTo=%2Fjoin','/recover?returnTo=%2Fjoin'])
  expect(partyRouteChain('/register?returnTo=%2Fjoin&policy=terms',null)).toEqual(['/','/join','/register?returnTo=%2Fjoin','/register?returnTo=%2Fjoin&policy=terms'])
  const welcome=history(['/','/account','/account/recovery/welcome'])
  const issued=planPartyHistory(welcome,2,'/account/recovery/issued',{initial:true,codes:['secret']})!
  expect(issued).toMatchObject([{action:'REPLACE',index:2,paths:['/','/account','/account/recovery/issued']}])
  const scrub=planPartyHistory(history(issued[0].paths),2,'/account/recovery/issued',null)!
  expect(scrub[0].state).not.toHaveProperty('codes')
  expect(scrub[0].state).not.toHaveProperty('initial')
  expect(readPartyHistory('/account/recovery/issued',2,history(issued[0].paths))).not.toBeNull()
})

it('초대 경로 인증 및 파티 생성 약관 모달은 해당 부모를 보존한다',()=>{
  expect(partyRouteChain('/login?returnTo=%2Fjoin%2Fabc',null)).toEqual(['/','/join/abc','/login?returnTo=%2Fjoin%2Fabc'])
  expect(partyRouteChain('/login?returnTo=https%3A%2F%2Fevil.example',null)).toEqual(['/','/login?returnTo=https%3A%2F%2Fevil.example'])
  expect(partyRouteChain('/groups/new?policy=terms',null,[root,'/account/groups'])).toEqual([root,'/account/groups','/groups/new','/groups/new?policy=terms'])
})

it('캘린더·일정·라운지 내부 탭은 각 기본 화면 아래 계층으로 복귀한다',()=>{
  expect(partyRouteChain(root+'?view=recruitment',null)).toEqual([root,root+'?view=recruitment'])
  const weekly=root+'/schedule/weekly'
  expect(partyRouteChain(weekly+'?mode=repeating',null)).toEqual([root,root+'/calendar',weekly+'?mode=repeating'])
  expect(partyRouteChain(root+'/calendar?date=2030-01-01&meetingDate=2030-01-01',null)).toEqual([root,root+'/calendar?date=2030-01-01',root+'/calendar?date=2030-01-01&meetingDate=2030-01-01'])
  expect(partyRouteChain(root+'/recruitments/9',{fromHome:true})).toEqual([root,root+'/recruitments/9'])
  expect(partyRouteChain(root+'/recruitments/9/edit',{fromHome:true})).toEqual([root,root+'/recruitments/9',root+'/recruitments/9/edit'])
  const lounge=root+'/lounge',games=lounge+'?tab=games'
  expect(partyRouteChain(games+'&game=balance',null)).toEqual([root,lounge,games,games+'&game=balance'])
  expect(planPartyHistory(history([root,lounge,games,games+'&game=balance']),3,games+'&game=ladder',null)).toMatchObject([{action:'REPLACE',index:3,paths:[root,lounge,games,games+'&game=ladder']}])
  expect(planPartyHistory(history([root,lounge,games,games+'&game=balance']),3,games,null)).toMatchObject([{action:'POP',index:2,delta:-1}])
  expect(partyRouteChain(games+'&game=ladder&chat=1',null)).toEqual([root,lounge,games,games+'&game=ladder',games+'&game=ladder&chat=1'])
})

 it('이전 캘린더 딥링크는 파티 홈을 최상위 부모로 유지한다',()=>{
  expect(partyRouteChain(root+'?date=2030-01-01',null)).toEqual([root,root+'/calendar?date=2030-01-01'])
  expect(partyRouteChain(root+'/calendar?date=2030-01-01',null)).toEqual([root,root+'/calendar?date=2030-01-01'])
  expect(partyRouteChain(root+'/posts/9',null,[root,root+'/calendar?date=2030-01-01'])).toEqual([root,root+'/posts',root+'/posts/9'])
  expect(partyRouteChain(root+'/schedule/weekly',null,[root,root+'/calendar?date=2030-01-01'])).toEqual([root,root+'/calendar?date=2030-01-01',root+'/schedule/weekly'])
})

it('주간 일정과 반복 일정은 동급이며 캘린더로 복귀한다',()=>{
  const calendar=root+'/calendar?date=2030-01-01', weekly=root+'/schedule/weekly', repeating=weekly+'?mode=repeating'
  expect(planPartyHistory(history([root,calendar,weekly]),2,repeating,null)).toMatchObject([{action:'REPLACE',index:2,paths:[root,calendar,repeating]}])
  expect(planPartyHistory(history([root,calendar,repeating]),2,weekly,null)).toMatchObject([{action:'REPLACE',index:2,paths:[root,calendar,weekly]}])
  expect(planPartyHistory(history([root,calendar,repeating]),2,calendar,null)).toMatchObject([{action:'POP',index:1,delta:-1}])
})
