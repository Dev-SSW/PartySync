import { canPopPwaDetail, isAndroidStandalonePwa, isPwaDetailDrilldown, planAndroidPwaTab, pwaReturnPath } from '../features/pwa/navigation'

const origin=(pathname:string,search='',state:unknown=null,historyIndex=0)=>({pathname,search,state,historyIndex})
it('상세 상단 복귀는 직전 목록 기록이 유효한 경우에만 POP한다', () => {
  vi.spyOn(navigator,'userAgent','get').mockReturnValue('Android Chrome/144')
  vi.stubGlobal('matchMedia',(query:string)=>({matches:query==='(display-mode: standalone)'}))
  const state={partySyncPwaDetailOrigin:{path:'/groups/1/posts?page=2',index:1}}
  expect(canPopPwaDetail(origin('/groups/1/posts/9','',state,2),'/groups/1/posts?page=2')).toBe(true)
  expect(canPopPwaDetail(origin('/groups/1/posts/9','',state,3),'/groups/1/posts?page=2')).toBe(false)
  expect(canPopPwaDetail(origin('/groups/1/posts/9','',state,2),'/groups/1/posts')).toBe(false)
})
it('상세에서 다른 모바일 탭으로 이동하면 상세만 교체하고 직전 목록을 보존한다', () => {
  const state={partySyncPwaDetailOrigin:{path:'/groups/1/posts?page=3',index:1}}
  const detail=origin('/groups/1/posts/9','',state,2)
  expect(planAndroidPwaTab(1,detail,'/groups/1/posts',true)).toMatchObject({back:true})
  expect(planAndroidPwaTab(1,detail,'/groups/1/lounge',true))
    .toMatchObject({back:false,replace:true})
  const calendarOrigin={partySyncPwaDetailOrigin:{path:'/groups/1?view=recruitment',index:0}}
  expect(planAndroidPwaTab(1,origin('/groups/1/recruitments/9','',calendarOrigin,1),'/groups/1',true))
    .toMatchObject({back:true,replace:false})
  expect(planAndroidPwaTab(1,detail,'/groups/1/lounge',false)).toMatchObject({back:false,replace:false})
})
it('상세 진입과 수정은 부모 페이지 복귀를 우선하고 무관한 이동은 압축한다', () => {
  expect(isPwaDetailDrilldown('/groups/1/posts','/groups/1/posts/9')).toBe(true)
  expect(isPwaDetailDrilldown('/groups/1/posts','/groups/1/recruitments/9')).toBe(true)
  expect(isPwaDetailDrilldown('/groups/1','/groups/1/recruitments/9')).toBe(true)
  expect(isPwaDetailDrilldown('/groups/1/posts/9','/groups/1/posts/9/edit')).toBe(true)
  expect(isPwaDetailDrilldown('/groups/1/posts/9','/groups/1/lounge')).toBe(false)
  expect(isPwaDetailDrilldown('/groups/2/posts','/groups/1/posts/9')).toBe(false)
  expect(isPwaDetailDrilldown('/groups/1/posts','/groups/1/posts/new')).toBe(false)
})

describe('설치형 PWA 주요 탭 탐색 결정',()=>{
  it('첫 이동은 기존 화면을 보존하고 이후 이동은 탭 기록 하나만 사용한다',()=>{
    const first=planAndroidPwaTab(3,origin('/groups/3','?view=recruitment'),'/groups/3/posts',true)
    expect(first).toMatchObject({replace:false,back:false,state:{partySyncPwaTabAnchor:{
      version:2,groupId:3,path:'/groups/3?view=recruitment',tabHistoryIndex:1
    }}})
    const subsequent=planAndroidPwaTab(3,origin('/groups/3/posts','',first.state,1),'/groups/3/lounge',true)
    expect(subsequent).toMatchObject({replace:true,back:false,state:first.state})
    expect(planAndroidPwaTab(3,origin('/groups/3/lounge','',subsequent.state,1),'/groups/3',true)).toMatchObject({back:true})
  })
  it('직접 진입과 다른 파티의 상태를 구분하며 상세 페이지의 이력을 지우지 않는다',()=>{
    const fresh=planAndroidPwaTab(4,origin('/groups/4/posts','?page=2'),'/groups/4/lounge',true)
    expect(fresh.state?.partySyncPwaTabAnchor.path).toBe('/groups/4/posts?page=2')
    expect(planAndroidPwaTab(5,origin('/groups/5/posts','',fresh.state),'/groups/5/lounge',true)).toMatchObject({replace:false,back:false})
    expect(planAndroidPwaTab(4,origin('/groups/4/posts/10','',fresh.state),'/groups/4/lounge',true)).toMatchObject({replace:false,back:false})
  })
  it('브라우저 환경을 변경하지 않고 설치된 Android에서만 활성화한다',()=>{
    vi.spyOn(navigator,'userAgent','get').mockReturnValue('Android Chrome')
    vi.stubGlobal('matchMedia',(query:string)=>({matches:query==='(display-mode: standalone)'}))
    expect(isAndroidStandalonePwa()).toBe(true)
    vi.spyOn(navigator,'userAgent','get').mockReturnValue('iPhone Safari')
    expect(isAndroidStandalonePwa()).toBe(false)
    expect(planAndroidPwaTab(1,origin('/groups/1'),'/groups/1/posts',false)).toMatchObject({replace:false,back:false})
  })
})

it('상세 화면에서 목록으로 새로 PUSH된 후 오래된 앵커로 POP하지 않는다',()=>{
  const first=planAndroidPwaTab(1,origin('/groups/1'),'/groups/1/posts',true)
  const backFromDetail=origin('/groups/1/posts','',first.state,3)
  const action=planAndroidPwaTab(1,backFromDetail,'/groups/1',true)
  expect(action).toMatchObject({back:false,replace:false})
  expect(action.state?.partySyncPwaTabAnchor).toMatchObject({
    version:2,groupId:1,path:'/groups/1/posts',tabHistoryIndex:4,
  })
})
it('동일 엔트리의 필터 변경은 허용하지만 다른 인덱스·잘못된 인덱스는 앵커로 사용하지 않는다',()=>{
  const first=planAndroidPwaTab(1,origin('/groups/1','?view=recruitment',null,4),'/groups/1/posts',true)
  expect(first.state?.partySyncPwaTabAnchor.tabHistoryIndex).toBe(5)
  expect(planAndroidPwaTab(1,origin('/groups/1/posts','?page=3',first.state,5),'/groups/1',true).back).toBe(true)
  expect(planAndroidPwaTab(1,origin('/groups/1/posts','',first.state,6),'/groups/1',true).back).toBe(false)
  expect(planAndroidPwaTab(1,origin('/groups/1/posts','',first.state,-1),'/groups/1',true)).toMatchObject({back:false,replace:false})
})

it('작성 및 수정 복귀는 실제 인접 부모의 필터와 상세 쿼리를 보존한다', () => {
  vi.spyOn(navigator,'userAgent','get').mockReturnValue('Android Chrome/144')
  vi.stubGlobal('matchMedia',(query:string)=>({matches:query==='(display-mode: standalone)'}))
  const list={partySyncPwaDetailOrigin:{path:'/groups/1/posts?page=2',index:1}}
  expect(pwaReturnPath(origin('/groups/1/posts/new','',list,2),'/groups/1/posts')).toBe('/groups/1/posts?page=2')
  expect(pwaReturnPath(origin('/groups/1/posts/new','',list,3),'/groups/1/posts')).toBe('/groups/1/posts')
  expect(pwaReturnPath(origin('/groups/2/posts/new','',list,2),'/groups/2/posts')).toBe('/groups/2/posts')
  const detail={partySyncPwaDetailOrigin:{path:'/groups/1/posts/9?comment=1',index:2}}
  expect(pwaReturnPath(origin('/groups/1/posts/9/edit','',detail,3),'/groups/1/posts/9')).toBe('/groups/1/posts/9?comment=1')
})

it('상세에서 나온 뒤 탭을 100회 전환해도 부모가 보존되고 추가 기록을 생성하지 않는다', () => {
  const parent={partySyncPwaDetailOrigin:{path:'/groups/1/posts?page=3',index:7}}
  const leave=planAndroidPwaTab(1,origin('/groups/1/posts/9','',parent,8),'/groups/1/lounge',true)
  expect(leave).toMatchObject({replace:true,back:false,state:{partySyncPwaTabAnchor:{version:2,groupId:1,path:'/groups/1/posts?page=3',tabHistoryIndex:8}}})
  let path='/groups/1/lounge', state=leave.state
  for(let i=0;i<100;i++){
    const target=['/groups/1/manage','/groups/1/schedule/weekly','/groups/1/lounge'][i%3]
    const action=planAndroidPwaTab(1,origin(path,'',state,8),target,true)
    expect(action).toMatchObject({replace:true,back:false,state:leave.state})
    path=target;state=action.state
  }
  expect(planAndroidPwaTab(1,origin(path,'',state,8),'/groups/1/posts',true)).toMatchObject({back:true})
})
it('관리 세부 및 작성 화면에서도 확인된 부모 탭으로만 POP한다',()=>{
  const parent={partySyncPwaDetailOrigin:{path:'/groups/1/manage',index:5}}
  expect(planAndroidPwaTab(1,origin('/groups/1/members','',parent,6),'/groups/1/manage',true)).toMatchObject({back:true})
  expect(planAndroidPwaTab(1,origin('/groups/1/members','',parent,9),'/groups/1/manage',true)).toMatchObject({back:false,replace:false})
  const form={partySyncPwaDetailOrigin:{path:'/groups/1/posts?page=2',index:3}}
  expect(planAndroidPwaTab(1,origin('/groups/1/posts/polls/new','',form,4),'/groups/1/posts',true)).toMatchObject({back:true})
})
