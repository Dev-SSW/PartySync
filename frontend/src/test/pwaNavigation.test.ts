import { isAndroidStandalonePwa, planAndroidPwaTab } from '../features/pwa/navigation'

const origin=(pathname:string,search='',state:unknown=null)=>({pathname,search,state})
describe('설치형 PWA 주요 탭 탐색 결정',()=>{
  it('첫 이동은 기존 화면을 보존하고 이후 이동은 탭 기록 하나만 사용한다',()=>{
    const first=planAndroidPwaTab(3,origin('/groups/3','?view=recruitment'),'/groups/3/posts',true)
    expect(first).toMatchObject({replace:false,back:false,state:{partySyncPwaTabAnchor:{
      version:1,groupId:3,path:'/groups/3?view=recruitment'
    }}})
    const subsequent=planAndroidPwaTab(3,origin('/groups/3/posts','',first.state),'/groups/3/lounge',true)
    expect(subsequent).toMatchObject({replace:true,back:false,state:first.state})
    expect(planAndroidPwaTab(3,origin('/groups/3/lounge','',subsequent.state),'/groups/3',true)).toMatchObject({back:true})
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
