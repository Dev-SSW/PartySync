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
it('동급 메뉴를 100회 바꿔도 캘린더와 현재 메뉴만 유지한다',()=>{
  let current=history([root,root+'/posts?page=2'])
  for(let i=0;i<100;i++){
    const target=[root+'/manage',root+'/lounge',root+'/schedule/weekly'][i%3]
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
  expect(partyRouteChain(root+'/recruitments/9',null)).toEqual([root+'?view=recruitment',root+'/recruitments/9'])
  expect(partyRouteChain(root+'/recruitments/9',{fromBoard:true},[root,root+'/posts?page=2'])).toEqual([root,root+'/posts?page=2',root+'/recruitments/9'])
  expect(planPartyHistory(history([root,root+'/manage',root+'/members']),2,'/groups/2',null)).toMatchObject([{action:'POP',index:0,delta:-2},{action:'REPLACE',path:'/groups/2',index:0,paths:['/groups/2']}])
})
it('채팅·모임 모달은 같은 화면 위에 독립 이력을 생성한다',()=>{
  expect(partyRouteChain(root+'?date=2030-01-01&meetingDate=2030-01-01',null)).toEqual([root+'?date=2030-01-01',root+'?date=2030-01-01&meetingDate=2030-01-01'])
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
