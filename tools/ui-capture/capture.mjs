import { chromium } from 'playwright';
import { mkdir, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { mockApi, user, group } from './mock-api.mjs';

const base = process.env.CAPTURE_BASE_URL || 'http://localhost:5173';
const out = process.env.CAPTURE_OUTPUT || 'ui-capture-output';
const onlyScreens = process.env.CAPTURE_SCREENS?.split(',');
const onlyViewports = process.env.CAPTURE_VIEWPORTS?.split(',');
const revision = process.env.GITHUB_SHA || process.env.CAPTURE_REVISION || 'local';
const exp = '2035-12-31T00:00:00Z';
const focusedScreens = [
 'A-01-login','A-02-register','G-03-create-party-member','G-04-join',
 'B-02-new-post','B-03-new-poll','B-07-new-poll-custom','B-date-poll','B-comment-reply',
 'P-00-party-home','P-01-calendar','P-03-recruitments','R-01-recruitment-create','R-recruitment-create-modal','R-recruitment-modal','R-recruitment-schedule-pickers',
 'R-instant-recruitment-modal','R-instant-recruitment-detail','R-full-recruitment-detail','R-03-recruitment-detail','R-04-recruitment-edit','M-06-discord',
 'L-01-jukebox','L-04-team-result','I-install-pc','I-install-android','I-install-iphone'
];
const setups = [
 {id:'desktop',width:1440,height:900},
 {id:'mobile',width:390,height:844,isMobile:true,hasTouch:true},
 {id:'desktop-1000',width:1000,height:900,focusOnly:focusedScreens},
 {id:'desktop-999',width:999,height:900,focusOnly:focusedScreens},
 {id:'desktop-761',width:761,height:900,focusOnly:focusedScreens},
 {id:'mobile-760',width:760,height:900,isMobile:true,hasTouch:true,focusOnly:focusedScreens},
 {id:'mobile-320',width:320,height:800,isMobile:true,hasTouch:true,focusOnly:focusedScreens}
];
const pages = [
 ['G-01-home','/','public','.home-hero'],
 ['A-01-login','/login','public','input[type="password"]'],
 ['A-02-register','/register','public','input[type="password"]'],
 ['A-03-recover','/recover','public','h1'],
 ['G-03-create-party','/groups/new','public','.party-empty-card'],
 ['G-03-create-party-member','/groups/new','owner','.create-scene .party-entry-form'],
 ['G-04-join','/join','public','h1'],
 ['G-07-not-found','/does-not-exist','public','h1'],
 ['A-password-change','/account','owner','.password-change-actions','', 'password-change'],
 ['B-date-poll','/groups/1/posts/polls/new','owner','.board-poll-date-selection','', 'date-poll'],
 ['A-07-account','/account','owner','.account-page'],
 ['A-08-parties','/account/groups','owner','h1'],
 ['A-06-recovery','/account/recovery','owner','h1'],
 ['N-01-notifications','/notifications','owner','.inbox-page'],
 ['N-02-notification-settings','/notification-settings','owner','.push-display-settings'],
 ['P-00-party-home','/groups/1','owner','.party-home-page'],
 ['P-01-calendar','/groups/1/calendar','owner','[aria-label="월간 캘린더"]'],
 ['P-03-recruitments','/groups/1?view=recruitment','owner','.recruitment-workspace'],
 ['S-01-schedule','/groups/1/schedule/weekly','owner','.weekly-page'],
 ['R-01-recruitment-create','/groups/1/recruitments/new','owner','.recruitment-form-compact'],
 ['R-03-recruitment-detail','/groups/1/recruitments/1','owner','h1'],
 ['R-full-recruitment-detail','/groups/1/recruitments/2','member','.recruitment-full-notice'],
 ['R-instant-recruitment-detail','/groups/1/recruitments/9','member','.recruitment-results'],
 ['R-04-recruitment-edit','/groups/1/recruitments/1/edit','owner','h1'],
 ['B-01-board','/groups/1/posts','owner','.board-page'],
 ['B-02-new-post','/groups/1/posts/new','owner','.board-composer'],
 ['B-03-new-poll','/groups/1/posts/polls/new','owner','.post-poll-create-form'],
 ['B-07-new-poll-custom','/groups/1/posts/polls/new','owner','.ps-datetime-fields','', 'poll-custom'],
 ['B-04-post-detail','/groups/1/posts/1','owner','.post-detail'],
 ['B-05-edit-post','/groups/1/posts/1/edit','owner','.board-page'],
 ['B-06-categories','/groups/1/categories','owner','h1'],
 ['L-01-jukebox','/groups/1/lounge','owner','h1'],
 ['L-02-games','/groups/1/lounge?tab=games','owner','h1'],
 ['L-03-team-balancer','/groups/1/lounge?tab=games','owner','.team-player-editor','', 'team-balancer'],
 ['L-04-team-result','/groups/1/lounge?tab=games','owner','.team-results','', 'team-result'],
 ['M-01-management','/groups/1/manage','owner','.management-page'],
 ['M-02-members','/groups/1/members','owner','.management-page'],
 ['M-03-invite','/groups/1/invite','owner','.management-page'],
 ['M-04-settings','/groups/1/settings','owner','.management-page'],
 ['M-06-discord','/groups/1/discord','owner','.discord-settings-grid'],
 ['M-06-discord-empty','/groups/1/discord','owner','.discord-settings-grid','empty'],
 ['M-05-help','/groups/1/help','owner','.management-page'],
 ['N-03-party-notifications','/groups/1/notifications','owner','.inbox-page'],
 ['N-04-party-notification-settings','/groups/1/notification-settings','owner','.push-display-settings'],
 ['M-02-members-role','/groups/1/members','member','.management-page'],
 ['M-04-settings-role','/groups/1/settings','member','.management-page'],
 ['B-01-board-empty','/groups/1/posts','owner','.board-page','empty'],
 ['P-03-recruitments-empty','/groups/1?view=recruitment','owner','.recruitment-workspace','empty'],
];
const overlays = [
 {id:'G-profile-menu',url:'/',mode:'owner',ready:'[role="dialog"]',action:'profile'},
 {id:'P-party-switcher',url:'/groups/1',mode:'owner',ready:'[role="dialog"]',action:'switcher'},
 {id:'P-calendar-day',url:'/groups/1/calendar',mode:'owner',ready:'.day-hour-row',action:'date'},
 {id:'R-calendar-create',url:'/groups/1/calendar',mode:'owner',ready:'.recruitment-embedded-form .ps-datetime-fields',action:'calendar-create'},
 {id:'L-ladder',url:'/groups/1/lounge?tab=games',mode:'owner',ready:'.ladder-layout',action:'ladder'},
 {id:'B-comment-reply',url:'/groups/1/posts/1',mode:'owner',ready:'.comment-reply-form',action:'comment-reply'},
 {id:'R-recruitment-modal',url:'/groups/1/calendar',mode:'owner',ready:'.recruitment-modal-detail .recruitment-facts',action:'recruitment'},
 {id:'R-instant-recruitment-modal',url:'/groups/1',mode:'owner',ready:'.instant-recruitment-form',action:'instant-recruitment-create'},
 {id:'R-recruitment-schedule-pickers',url:'/groups/1/recruitments/new',mode:'owner',ready:'.ps-datetime-calendar-grid',action:'recruitment-schedule-pickers'},
 {id:'R-recruitment-create-modal',url:'/groups/1',mode:'owner',ready:'.recruitment-embedded-form .ps-datetime-fields',action:'recruitment-create'},
 {id:'S-week-tab',url:'/groups/1/schedule/weekly',mode:'owner',ready:'.schedule-week-editor',expectedText:'이 주에만 적용되는 날짜별 일정을 한꺼번에 편집합니다.'},
 {id:'S-repeating-tab',url:'/groups/1/schedule/weekly?mode=repeating',mode:'owner',ready:'.schedule-setting-panel',expectedText:'반복 일정 적용 안내'},
 {id:'A-recovery-panel',url:'/account',mode:'owner',ready:'#recovery-account-panel',action:'recovery'},
 {id:'P-chat-panel',url:'/groups/1',mode:'owner',ready:'[role="dialog"], .party-chat-panel',action:'chat'},
 {id:'M-member-transfer',url:'/groups/1/members',mode:'owner',ready:'[role="dialog"]',action:'transfer'}
];
const installScenarios = [
 {id:'I-install-pc',url:'/',mode:'public',ready:'.install-guide-content',action:'install-desktop'},
 {id:'I-install-android',url:'/',mode:'public',ready:'.install-guide-content',action:'install-android'},
 {id:'I-install-iphone',url:'/',mode:'public',ready:'.install-guide-content',action:'install-ios'},
 {id:'I-install-fallback',url:'/',mode:'public',ready:'[role="status"]',action:'install-unavailable'},
 {id:'G-04-join-guest',url:'/join',mode:'public',ready:'.policy-acceptance',action:'join-guest'},
 {id:'I-kakao-invite',url:'/join/CAPTURE-CODE',mode:'public',ready:'.kakao-invite-guidance',action:'kakao',mobileOnly:true,userAgent:'Mozilla/5.0 (Linux; Android 14) AppleWebKit/537.36 Chrome/144.0 Mobile Safari/537.36 KAKAOTALK'},
];
const policyScreens = [
 {id:'O-01-service-info',url:'/service-info',mode:'public',ready:'.policy-page h1',expectedText:'서비스 정보'},
 {id:'O-02-terms',url:'/legal/terms',mode:'public',ready:'.policy-page h1',expectedText:'서비스 이용약관'},
 {id:'O-03-privacy',url:'/legal/privacy',mode:'public',ready:'.policy-page h1',expectedText:'개인정보 처리방침'},
 {id:'O-04-community',url:'/legal/community',mode:'public',ready:'.policy-page h1',expectedText:'커뮤니티 운영정책'},
 {id:'O-05-help',url:'/help',mode:'public',ready:'.faq-list',expectedText:'도움말'},
 {id:'O-06-support-public',url:'/support',mode:'public',ready:'.service-desk-page',expectedText:'인증정보가 있어야 내역을 확인할 수 있습니다'},
 {id:'O-07-support-member',url:'/support',mode:'owner',ready:'.desk-list',expectedText:'파티 이용 문의'},
 {id:'O-08-support-compose',url:'/support/new',mode:'owner',ready:'.support-compose-modal',expectedText:'문의 작성'},
 {id:'O-09-support-privacy',url:'/support/new?kind=privacy',mode:'owner',ready:'.support-compose-modal',expectedText:'개인정보 요청'},
 {id:'O-10-support-report',url:'/support/report',mode:'owner',ready:'.support-compose-modal',expectedText:'신고 작성'},
 {id:'O-11-support-detail',url:'/support/1',mode:'owner',ready:'.desk-detail-view',expectedText:'파티 이용 문의'},
 {id:'O-12-restricted-normal',url:'/restricted',mode:'owner',ready:'.service-desk-page .card',expectedText:'현재 이용 제한이 없습니다'},
 {id:'O-13-restricted-active',url:'/restricted',mode:'restricted',ready:'.desk-restriction-alert',expectedText:'서비스 이용이 제한되었습니다'},
 {id:'O-14-post-report',url:'/groups/1/report?targetType=POST&targetId=1',mode:'owner',ready:'.support-compose-modal',expectedText:'게시글 신고'},
 {id:'O-15-support-public-compose',url:'/support/new',mode:'public',ready:'.support-compose-modal',expectedText:'계정 로그인 또는 기존 파티 참여'},
 {id:'O-16-support-privacy-public',url:'/support/new?kind=privacy',mode:'public',ready:'.support-compose-modal',expectedText:'삭제·정정 대상의 파티명'},
 {id:'O-17-support-report-public',url:'/support/report',mode:'public',ready:'.support-compose-modal',expectedText:'신고하려면 계정 로그인'},
];
const adminScreens = [
 {id:'AD-00-access-denied',url:'/admin',mode:'owner',ready:'.service-desk-page',expectedText:'접근 권한 없음'},
 {id:'AD-01-dashboard',url:'/admin',mode:'admin',ready:'.admin-v1-page .desk-list',expectedText:'관리자 설정'},
 {id:'AD-02-tickets',url:'/admin/tickets',mode:'admin',ready:'.desk-list',expectedText:'파티 이용 문의'},
 {id:'AD-03-notices',url:'/admin/notices',mode:'admin',ready:'.desk-admin-notice-editor',expectedText:'서비스 공지 작성'},
 {id:'AD-04-audit',url:'/admin/audit',mode:'admin',ready:'.desk-audit',expectedText:'문의 처리 상태를 검토했습니다'},
 {id:'AD-05-members',url:'/admin/members',mode:'admin',ready:'.desk-members-list',expectedText:'capture_member'},
 {id:'AD-06-appeals',url:'/admin/appeals',mode:'admin',ready:'.desk-members-list',expectedText:'capture_member'},
 {id:'AD-07-ticket-review',url:'/admin/tickets',mode:'admin',ready:'.desk-edit-panel',expectedText:'처리 저장',action:'admin-ticket-review'},
 {id:'AD-08-member-detail',url:'/admin/members',mode:'admin',ready:'.desk-history',expectedText:'제재 이력',action:'admin-member-detail'},
 {id:'AD-09-member-restrict',url:'/admin/members',mode:'admin',ready:'[role="dialog"][aria-labelledby="moderation-modal-title"]',expectedText:'제재 기간',action:'admin-member-restrict'},
 {id:'AD-10-appeal-detail',url:'/admin/appeals',mode:'admin',ready:'.desk-appeal-content',expectedText:'제재 사유를 다시 검토',action:'admin-appeal-detail'},
 {id:'AD-12-member-withdrawal',url:'/admin/members',mode:'admin',ready:'[role="dialog"]',expectedText:'대상 아이디 재입력',action:'admin-member-withdrawal'},
 {id:'AD-13-withdrawal-confirm',url:'/admin/members',mode:'admin',ready:'.desk-confirm',expectedText:'최종 탈퇴 확인',action:'admin-withdrawal-confirm'},
 {id:'AD-11-restrict-confirm',url:'/admin/members',mode:'admin',ready:'.desk-confirm',expectedText:'최종 확인',action:'admin-restrict-confirm'},
];

const missingStates = [
 // /launch는 기본 파티가 없을 경우 홈으로 자동 이동하므로 최종 경로를 검증한다.
 {id:'G-02-launch-home-redirect',url:'/launch',mode:'public',ready:'.home-hero',expectedPath:'/'},
 // 초대 링크는 카카오톡 브라우저가 아닌 일반 브라우저에서 별도로 검증한다.
 {id:'G-05-join-direct-link',url:'/join/CAPTURE-CODE',mode:'public',ready:'.join-scene .party-entry-form',expectedInputValue:'CAPTURE-CODE',expectedText:'파티 가입'},
 {id:'G-06-join-direct-guest',url:'/join/CAPTURE-CODE',mode:'public',ready:'.policy-acceptance',action:'join-guest',expectedInputValue:'CAPTURE-CODE',expectedText:'비회원으로 파티 참여하기'},
 // React Router history.state.usr에 가짜 일회성 이동 데이터를 제공한다.
 // 운영 코드에는 캡처 전용 전역 변수·인증 우회를 추가하지 않는다.
 {id:'A-04-signup-complete',url:'/account/recovery/welcome',mode:'owner',ready:'.recovery-v2-signup',historySeed:'signup-complete',expectedText:'회원가입이 완료되었습니다'},
 {id:'A-04-signup-complete-expired',url:'/account/recovery/welcome',mode:'public',ready:'.recovery-v2-closed-card h1',expectedText:'가입 완료 화면이 종료되었습니다'},
 {id:'A-05-recovery-issued-registration',url:'/account/recovery/issued',mode:'owner',ready:'.recovery-code-grid',historySeed:'issued-registration',expectedText:'발급된 복구 코드 8개를 안전한 장소에 저장하세요'},
 {id:'A-05-recovery-issued-account',url:'/account/recovery/issued',mode:'owner',ready:'.recovery-code-grid',historySeed:'issued-account',expectedText:'일회용 복구 코드 8개를 보관하세요'},
 {id:'A-05-recovery-issued-expired',url:'/account/recovery/issued',mode:'public',ready:'.recovery-v2-closed-card h1',expectedText:'복구 코드 표시가 종료되었습니다'},
];

const cases = [...pages.map(([id,url,mode,ready,empty,action])=>({id,url,mode,ready,empty:!!empty,action})),...overlays,...installScenarios,...policyScreens,...adminScreens,...missingStates];
const results = [];
function seed(mode){
  const account={token:'u_'+'a'.repeat(43),user,revision:'ui-capture',expiresAt:exp};
  const session={groupId:1,name:group.name,token:'m_'+'b'.repeat(43),revision:'ui-capture-member',accountUserId:1,expiresAt:exp};
  return {account,session,isPublic:mode==='public'};
}
async function interact(page,scenario){
 switch(scenario.action){
  case 'install-desktop':
  case 'install-android':
  case 'install-ios':
   await page.getByRole('button',{name:'앱 설치',exact:true}).click();
   await page.getByRole('tab',{name: scenario.action==='install-desktop'?'PC':scenario.action==='install-android'?'갤럭시·Android':'iPhone·iPad'}).click();break;
  case 'install-unavailable':
   await page.getByRole('button',{name:'앱 설치',exact:true}).click();
   await page.getByRole('button',{name:'앱 설치하기'}).click();break;
  case 'join-guest':
   await page.getByRole('button',{name:'비회원',exact:true}).click();break;
  case 'kakao':
   break;
  case 'admin-ticket-review':
   await page.locator('.desk-list button').first().click();break;
  case 'admin-member-withdrawal':
  case 'admin-withdrawal-confirm':
   await page.locator('.desk-members-list button').first().click();
   await page.getByRole('button',{name:'회원 탈퇴 처리',exact:true}).click();
   if(scenario.action==='admin-withdrawal-confirm') {
    await page.getByLabel('탈퇴 사유').fill('디자인 검수용 회원 탈퇴 사유입니다.');
    await page.getByLabel('본인 확인을 완료했습니다.').check();
    await page.getByLabel('대상 아이디 재입력').fill('capture_member');
    await page.getByRole('button',{name:'다음: 탈퇴 확인'}).click();
   }
   break;
  case 'admin-member-detail':
  case 'admin-member-restrict':
  case 'admin-restrict-confirm':
   await page.locator('.desk-members-list button').first().click();
   if(scenario.action!=='admin-member-detail') {
    await page.getByRole('button',{name:'이용 제한 설정'}).click();
    if(scenario.action==='admin-restrict-confirm') {
      await page.getByRole('textbox',{name:'구체적인 사유'}).fill('디자인 검수용 사유로 실제 제재하지 않습니다.');
      await page.getByRole('button',{name:'다음: 조치 확인'}).click();
    }
   }
   break;
  case 'admin-appeal-detail':
   await page.locator('.desk-members-list button').first().click();break;
  case 'profile':
   await page.getByRole('button',{name:'프로필 메뉴'}).click();break;
  case 'switcher':
   await page.getByRole('button',{name:/현재 파티.*파티 선택/}).click();break;
  case 'instant-recruitment-create':
   await page.getByRole('button',{name:'즉석 모집',exact:true}).click();
   break;
  case 'recruitment-schedule-pickers': {
   await page.locator('.ps-datetime-calendar-grid button:enabled').first().click();
   await page.getByRole('combobox',{name:'시',exact:true}).selectOption('21');
   break;
  }
  case 'recruitment-create':
   await page.getByRole('button',{name:'모임 투표',exact:true}).click();
   break;
  case 'ladder':
   await page.getByRole('button',{name:'사다리 타기',exact:true}).click();break;
  case 'comment-reply':
   await page.getByRole('button',{name:'답글',exact:true}).first().click();break;
  case 'calendar-create':
   await page.locator('.month-date.meeting-date').first().click();
   await page.locator('.day-hour-row[data-hour="19"]').click();
   await page.locator('.day-panel-footer-actions .day-recruitment-button').click();break;
  case 'date':
  case 'recruitment':
   await page.locator(scenario.action==='recruitment'?'.month-date.meeting-date':'.month-date:not(.outside-month)').first().click();
   if(scenario.action==='recruitment')await page.locator('.day-meeting-summary button').first().click();
   break;
  case 'poll-custom': {
   await page.evaluate(()=>document.fonts.ready.then(()=>undefined));
   const options=page.locator('.board-poll-options-editor');
   const before=await options.evaluate(element=>element.offsetTop);
   await page.getByRole('switch',{name:/투표 마감/}).click();
   const after=await options.evaluate(element=>element.offsetTop);
   if(Math.abs(before-after)>2)throw new Error('Poll deadline moved the options panel');
   break;
  }
  case 'team-balancer':
  case 'team-result':
   if(new URL(page.url()).searchParams.get('tab')!=='games') {
    await page.getByRole('button',{name:'파티 놀이',exact:true}).click();
   }
   await page.getByRole('button',{name:'팀 밸런서',exact:true}).click();
   if(scenario.action==='team-result') {
    await page.getByRole('button',{name:'예시 입력'}).click();
    const balance=page.getByRole('button',{name:'팀 자동 구성하기'});
    await balance.evaluate(button=>button.scrollIntoView({block:'center',behavior:'instant'}));
    await balance.click();
   }
   break;
  case 'week':
   await page.getByRole('link',{name:'주간 일정',exact:true}).click();break;
  case 'repeating':
   await page.getByRole('link',{name:'반복 일정',exact:true}).click();break;
  case 'password-change':
   await page.getByRole('button',{name:'비밀번호 변경',exact:true}).click();
   break;
  case 'date-poll':
   await page.getByRole('radio',{name:'날짜',exact:true}).check();
   break;
  case 'recovery':
   await page.getByRole('button',{name:/복구 코드 관리/}).first().click();break;
  case 'chat':
   await page.getByRole('button',{name:/채팅|대화/}).first().click();break;
  case 'transfer':
   await page.getByRole('button',{name:'권한 위임'}).first().click();break;
 }
}
async function capture(browser,viewport,scenario){
 const ctx=await browser.newContext({viewport:{width:viewport.width,height:viewport.height},
   isMobile:!!viewport.isMobile,hasTouch:!!viewport.hasTouch,serviceWorkers:'block',
   ...(scenario.userAgent ? {userAgent:scenario.userAgent} : {}),
   locale:'ko-KR',timezoneId:'Asia/Seoul',reducedMotion:'reduce',deviceScaleFactor:1});
 const tab=await ctx.newPage();
 tab.setDefaultTimeout(7500);
 const warnings=new Set();
 const entry={id:scenario.id,path:scenario.url,role:scenario.mode,empty:!!scenario.empty,viewport:viewport.id,
   width:viewport.width,height:viewport.height,sourceRef:revision,when:new Date().toISOString(),status:'failed',file:null,viewportFile:null,warnings:[]};
 try{
  await tab.addInitScript(data=>{
   if(data.isPublic){sessionStorage.removeItem('partysync.account.v1');sessionStorage.removeItem('partysync.account-members.v1');}
   else{
    sessionStorage.setItem('partysync.account.v1',JSON.stringify(data.account));
    sessionStorage.setItem('partysync.account-members.v1',JSON.stringify([data.session]));
    localStorage.setItem('partysync.default-party.v1.account.1','1');
   }
   if(data.historySeed && window.location.pathname.startsWith('/account/recovery/')){
     // 원래 회원가입/코드 발급 성공 이후 navigate(..., {state})로 전달되는 값.
     // 코드는 공개해도 안전한 가짜 예시이며 테스트 브라우저 히스토리에서만 사용한다.
     const codes=Array.from({length:8},(_,i)=>['CAFE','BABE','0000','0000','0000','0000','0000',String(i+1).padStart(4,'0')].join('-'));
     const initial=data.historySeed==='signup-complete'||data.historySeed==='issued-registration';
     const existing=history.state&&typeof history.state==='object'?history.state:{};
     history.replaceState({...existing,usr:{codes,returnTo:'/account',initial},key:'ui-capture'},'',location.href);
   }
  },{...seed(scenario.mode),historySeed:scenario.historySeed||null});
  await tab.route(url => new URL(url).pathname.startsWith('/api/'),async route=>{
   const request=route.request();
   const url=new URL(request.url());
   const response=mockApi(url,request.method(),scenario.mode,scenario.empty,url.pathname.endsWith('/chat/messages/state')&&request.method()==='POST'?request.postDataJSON():null);
   if(response.status>=400&&!response.body.includes('UNAUTHENTICATED')&&!response.body.includes('POLL_NOT_FOUND')){
    warnings.add(request.method()+' '+url.pathname+' -> '+response.status);
   }
   if(scenario.id==='L-01-jukebox' && url.pathname==='/api/groups/1/jukebox/playlists/1'){
    const body=JSON.parse(response.body);
    body.tracks[0].title='아주 긴 재생 목록 곡 제목 '.repeat(15).slice(0,200);
    response.body=JSON.stringify(body);
   }
   await route.fulfill(response);
  });
  // 외부 동영상·추적 리소스는 차단해 온라인 서비스 의존성을 제거한다.
  await tab.route('**/*',route=>{
   if(new URL(route.request().url()).origin!==new URL(base).origin)return route.abort();
   return route.fallback();
  });
  await tab.goto(base+scenario.url,{waitUntil:'domcontentloaded',timeout:25000});
  if(scenario.action){
   try{await interact(tab,scenario);}catch(error){warnings.add('INTERACTION_NOT_COMPLETE: '+String(error.message||error).slice(0,300));}
  }
  let visible = true;
  try{await tab.locator(scenario.ready).first().waitFor({state:'visible',timeout:8000});}
  catch(error){visible=false;warnings.add('READY_SELECTOR_NOT_FOUND: '+scenario.ready);}
  if(scenario.expectedText){
    try{await tab.getByText(scenario.expectedText,{exact:false}).first().waitFor({state:'visible',timeout:6000});}
    catch{visible=false;warnings.add('EXPECTED_CONTENT_NOT_FOUND: '+scenario.expectedText);}
  }
  if(scenario.expectedPath){
    const actual=new URL(tab.url()).pathname;
    if(actual!==scenario.expectedPath){visible=false;warnings.add('UNEXPECTED_FINAL_PATH: '+actual+' (expected '+scenario.expectedPath+')');}
  }
  if(scenario.expectedInputValue){
    const actual=await tab.locator('.join-scene input[readonly]').first().inputValue().catch(()=>null);
    if(actual!==scenario.expectedInputValue){visible=false;warnings.add('INVITE_CODE_NOT_PREFILLED');}
  }
  await tab.waitForTimeout(350);
  // Required stars must share the same text line in auth and party forms.
  if(/^(A-0[12]|G-03-create-party-member|G-04-join|G-05-join-direct-link)$/.test(scenario.id)) {
    const misplaced=await tab.evaluate(()=>[...document.querySelectorAll(
      '.auth-field-title, .party-entry-field-title, .party-entry-code>label'
    )].filter(element=>{
      const mark=element.querySelector('.required');
      const text=[...element.childNodes].find(node=>node.nodeType===Node.TEXT_NODE && node.textContent?.trim());
      if(!mark||!text)return false;
      const textRange=document.createRange();
      textRange.selectNodeContents(text);
      return Math.abs(textRange.getBoundingClientRect().top-mark.getBoundingClientRect().top)>8;
    }).map(element=>element.textContent?.trim()).slice(0,6));
    entry.requiredMarkMisalignment=misplaced;
    if(misplaced.length){visible=false;warnings.add('REQUIRED_MARK_NOT_INLINE: '+misplaced.join(', '));}
  }
  // Validate action labels are single-line and do not spill out of their own button.
  const buttonOverflows=await tab.evaluate(()=>[...document.querySelectorAll(
    'button.button, a.button, .party-entry-method button, .install-device-tabs button'
  )].filter(element=>{
    const rect=element.getBoundingClientRect();
    return rect.width>0&&rect.height>0&&getComputedStyle(element).visibility!=='hidden'
      &&(element.scrollWidth>element.clientWidth+3 || getComputedStyle(element).whiteSpace!=='nowrap');
  }).map(element=>element.textContent?.trim().slice(0,60)||element.getAttribute('aria-label')||'button').slice(0,8));
  const typography = await tab.evaluate(async () => {
    const loaded = await document.fonts.load('400 15px "Wanted Sans Variable"', '파티싱크');
    return getComputedStyle(document.body).fontFamily.includes('Wanted Sans Variable') &&
      loaded.some(font => font.status === 'loaded');
  }).catch(() => false);
  if(!typography){visible=false;warnings.add('SELF_HOSTED_FONT_NOT_LOADED');}
  if(!viewport.isMobile && ['A-07-account','A-recovery-panel'].includes(scenario.id)){
    const aligned=await tab.evaluate(()=>{
      const left=document.querySelector('.account-security-main')?.getBoundingClientRect();
      const right=document.querySelector('#recovery-account-panel')?.getBoundingClientRect();
      return left&&right&&Math.abs(left.bottom-right.bottom)<2;
    });
    if(!aligned){visible=false;warnings.add('ACCOUNT_PANELS_NOT_ALIGNED');}
  }
  if(scenario.id==='A-password-change' && visible){
    const background=await tab.locator('.password-change-actions .primary').evaluate(el=>getComputedStyle(el).backgroundColor);
    if(background!=='rgb(135, 64, 220)'){visible=false;warnings.add('PASSWORD_SAVE_BACKGROUND_INVALID');}
  }
  if(scenario.id==='L-01-jukebox' && visible){
    const title=tab.locator('.jukebox-track-play > span').first();
    const fits=await title.evaluate(element=>{
      const list=element.closest('.jukebox-track-list');
      return getComputedStyle(element).textOverflow==='ellipsis' && element.scrollWidth>element.clientWidth &&
        list.scrollWidth<=list.clientWidth+1;
    }).catch(()=>false);
    if(!fits){visible=false;warnings.add('LONG_TRACK_TITLE_OVERFLOW');}
  }
  if(scenario.id==='B-date-poll' && visible){
    const width=(await tab.locator('.board-poll-date-selection .ps-datetime-calendar').boundingBox())?.width;
    const available=(await tab.locator('.board-poll-date-selection').boundingBox())?.width;
    if(!width||!available||Math.abs(available-width)>2){visible=false;warnings.add('DATE_POLL_CALENDAR_TOO_WIDE');}
  }
  entry.actionButtonOverflows=buttonOverflows;
  if(buttonOverflows.length){warnings.add('ACTION_BUTTON_LINE_WRAP_OR_OVERFLOW: '+buttonOverflows.join(', '));}
  if(scenario.id==='P-03-recruitments'){
    const aligned=await tab.evaluate(()=>{
      const cards=[...document.querySelectorAll('.recruitment-list>.recruitment-card')].map(e=>e.getBoundingClientRect());
      const metadata=[...document.querySelectorAll('.recruitment-card-meta')];
      return cards.length>=2&&metadata.length===cards.length&&metadata.every(e=>e.textContent.includes('마감')&&e.textContent.includes('참여'))&&cards.every((r,i)=>i===0||Math.abs(r.left-cards[0].left)<2&&r.top>=cards[i-1].bottom);
    });
    if(!aligned){visible=false;warnings.add('RECRUITMENT_LIST_NOT_SINGLE_COLUMN');}
  }
  if(scenario.id==='P-01-calendar'){
    const hasMeetingIcon=await tab.locator('.month-date.meeting-date .meeting-date-icon').count();
    const hasRecommendations=await tab.getByText('이번 달 모이기 좋은 날짜',{exact:true}).count();
    if(!hasMeetingIcon||hasRecommendations){visible=false;warnings.add('CALENDAR_MEETING_MARKERS_INVALID');}
  }
  if (scenario.id==='P-00-party-home') {
    const instant=tab.locator('.party-home-meeting-list li').filter({has:tab.getByRole('button',{name:'모집 중단',exact:true})}).first();
    if(!await instant.getByRole('button',{name:'모임 확정',exact:true}).isVisible()){
      visible=false;warnings.add('INSTANT_CONFIRM_ACTION_MISSING');
    }
    const sections=await tab.locator('.party-home-page h2').allTextContents();
    const names=await tab.locator('.daily-attendance-names li').allTextContents();
    const progress=await tab.locator('.party-home-meeting-list li').evaluateAll(cards=>
      cards.length>=3&&cards.every(card=>{
        const bar=card.querySelector('progress');
        const title=card.querySelector('.recruitment-title-row strong');
        const badge=title?.nextElementSibling;
        return bar?.max>0&&bar.getBoundingClientRect().width>=85&&badge?.matches('.recruitment-status');
      }));
    if(await tab.locator('.card.party-home-meetings[aria-labelledby]').count()!==2
      ||await tab.locator('.daily-attendance-counts button').count()!==3){
      visible=false;warnings.add('HOME_PANELS_OR_ATTENDANCE_CONTROLS_MISSING');
    }
    if(!progress){visible=false;warnings.add('HOME_RECRUITMENT_PROGRESS_OR_STATUS_MISSING');}
    if(sections.join('|')!=='오늘 참석 현황|즉석 모임|모임|다가오는 모임'||names.length!==3||names.some(name=>!name.trim())){
      visible=false;warnings.add('HOME_SECTIONS_OR_ATTENDEES_MISSING');
    }
  }
  if (scenario.id.startsWith('M-06-discord')) {
    const aligned=await tab.evaluate(()=>{
      const panels=[...document.querySelectorAll('.discord-settings-card')].map(panel=>panel.getBoundingClientRect());
      if(panels.length!==2||Math.abs(panels[0].width-panels[1].width)>1)return false;
      if(Math.abs(panels[0].top-panels[1].top)<1&&Math.abs(panels[0].height-panels[1].height)>1)return false;
      return [...document.querySelectorAll('.discord-toggle')].every(row=>{
        const label=row.querySelector('span'), checkbox=row.querySelector('input');
        return label&&checkbox&&checkbox.getBoundingClientRect().width<=21
          &&label.getBoundingClientRect().height<=parseFloat(getComputedStyle(label).lineHeight)+1;
      });
    });
    if(!aligned){visible=false;warnings.add('DISCORD_PANELS_OR_TOGGLES_MISALIGNED');}
  }
  if (['P-00-party-home','P-03-recruitments','R-full-recruitment-detail','R-instant-recruitment-detail'].includes(scenario.id)) {
    const marked=await tab.locator('[data-recruitment-status="FULL"]').evaluateAll(cards=>cards.some(card=>{
      const badge=card.querySelector('.recruitment-status--full');
      return badge?.textContent.trim()==='정원 충족'&&Boolean(badge.querySelector('svg'))
        &&badge.parentElement?.matches('.recruitment-title-row')
        &&getComputedStyle(badge).borderTopColor===getComputedStyle(card).borderInlineStartColor
        &&badge.getBoundingClientRect().width<card.getBoundingClientRect().width/2
        &&parseFloat(getComputedStyle(card).borderInlineStartWidth)>=3;
    }));
    if(!marked){visible=false;warnings.add('FULL_RECRUITMENT_NOT_DISTINGUISHABLE');}
  }
  if (['R-03-recruitment-detail','R-instant-recruitment-detail'].includes(scenario.id)) {
    const distinct=await tab.locator('.recruitment-response-section').evaluateAll(rows=>
      new Set(rows.map(row=>getComputedStyle(row).backgroundColor)).size===3);
    if(!distinct){visible=false;warnings.add('RECRUITMENT_RESPONSE_COLORS_MISSING');}
  }
  if(scenario.id==='R-03-recruitment-detail' && visible) {
    const manages=await tab.locator('.recruitment-manage-actions').evaluate(actions=>{
      const buttons=Array.from(actions.querySelectorAll('.button'));
      const boxes=buttons.map(button=>button.getBoundingClientRect());
      const expectedRows=matchMedia('(max-width:760px)').matches?2:1;
      const bounds=actions.getBoundingClientRect();
      return buttons.map(button=>button.textContent.trim()).join('|')==='모임 확정|투표 마감|모임 수정|모임 삭제'
        && !buttons[2].classList.contains('primary') && buttons[3].classList.contains('danger')
        && getComputedStyle(buttons[0]).backgroundImage===getComputedStyle(buttons[1]).backgroundImage
        && getComputedStyle(buttons[1]).backgroundImage.includes('linear-gradient')
        && new Set(boxes.map(box=>Math.round(box.top))).size===expectedRows
        && boxes.every(box=>Math.abs(box.width-boxes[0].width)<2 && box.height>=44 && box.right<=bounds.right+1);
    }).catch(()=>false);
    if(!manages){visible=false;warnings.add('RECRUITMENT_MANAGEMENT_LAYOUT_MISMATCH');}
  }
  if(scenario.id==='R-recruitment-modal' && visible) {
    const fits=await tab.locator('.recruitment-modal-detail .recruitment-progress progress').evaluate(bar=>{
      const panel=bar.closest('.recruitment-facts > div').getBoundingClientRect();
      const track=bar.getBoundingClientRect();
      return track.left>=panel.left && track.right<=panel.right;
    }).catch(()=>false);
    if(!fits){visible=false;warnings.add('RECRUITMENT_PROGRESS_OVERFLOW');}
  }
  if (['R-01-recruitment-create','R-recruitment-create-modal','R-calendar-create','R-04-recruitment-edit'].includes(scenario.id)) {
    const capacity=await tab.locator('.recruitment-capacity-field input[type="number"]').count();
    if(capacity!==1){visible=false;warnings.add('RECRUITMENT_CAPACITY_INPUT_MISSING');}
  }
  // The ordinary post writer must remain one aligned column at every breakpoint.
  if (scenario.id==='B-02-new-post') {
    const layout=await tab.evaluate(()=>{
      const form=document.querySelector('.board-composer:not(.post-poll-create-form)');
      const title=form?.querySelector('.board-composer-field:has(#board-title)');
      const body=form?.querySelector('.post-body-field');
      if(!form||!title||!body)return null;
      return {display:getComputedStyle(form).display,
        titleLeft:title.getBoundingClientRect().left,bodyLeft:body.getBoundingClientRect().left,
        titleBottom:title.getBoundingClientRect().bottom,bodyTop:body.getBoundingClientRect().top};
    });
    entry.layout=layout;
    if(!layout||layout.display!=='flex'||Math.abs(layout.titleLeft-layout.bodyLeft)>4||
       layout.bodyTop<layout.titleBottom-4){
      visible=false;warnings.add('POST_WRITER_NOT_SINGLE_COLUMN');
    }
  }
  if(['B-07-new-poll-custom','R-01-recruitment-create','R-recruitment-create-modal','R-calendar-create','R-recruitment-schedule-pickers'].includes(scenario.id)) {
    const picker=tab.locator('.ps-datetime-fields').first();
    if(await picker.locator('.ps-datetime-calendar, .ps-datetime-locked').count()!==1 ||
       await picker.locator('.ps-datetime-clock select').count()!==3){
      visible=false;warnings.add('DATE_TIME_FIELDS_LAYOUT_MISSING');
    }
  }
  // Capture the real React/CSS layout and flag the prior PC poll-composer regression.
  if (scenario.id==='B-03-new-poll') {
    const layout=await tab.evaluate(()=>{
      const form=document.querySelector('.board-composer.post-poll-create-form');
      const body=form?.querySelector('.post-body-field');
      const options=form?.querySelector('.board-poll-options-editor');
      const settings=form?.querySelector('.board-composer-settings');
      if(!form||!body||!options||!settings)return null;
      const rect=element=>{
        const r=element.getBoundingClientRect();
        return {left:r.left,right:r.right,top:r.top,bottom:r.bottom,width:r.width};
      };
      return {display:getComputedStyle(form).display,
        body:rect(body),options:rect(options),settings:rect(settings)};
    });
    entry.layout=layout;
    if (!layout) {visible=false;warnings.add('POLL_COMPOSER_LAYOUT_MISSING');}
    else if(viewport.width>=1000){
      if(layout.display!=='grid'||layout.settings.left<layout.body.right-4||
         layout.options.top<layout.body.top||
         Math.abs(layout.settings.top-layout.body.top)>80){
        visible=false;
        warnings.add('POLL_PC_LAYOUT_NOT_LEFT_EDITOR_RIGHT_SETTINGS');
      }
    } else if(layout.settings.top<layout.options.top){
      visible=false;
      warnings.add('POLL_MOBILE_LAYOUT_NOT_STACKED');
    }
  }
  if (/^(B-0[1-4]|L-0[1-4]|P-01|R-0[1-4]|S-01|N-0[1-4]|I-install)/.test(scenario.id)) {
    const overflow=await tab.evaluate(()=>document.documentElement.scrollWidth-window.innerWidth);
    entry.horizontalOverflow=overflow;
    if(overflow>2){warnings.add('VIEWPORT_HORIZONTAL_OVERFLOW: '+overflow+'px');}
  }
  entry.finalPath=new URL(tab.url()).pathname;
  entry.warnings=[...warnings];
  entry.status=!visible?'failed':warnings.size?'partial':'ok';
  entry.file=join(viewport.id,scenario.id+'.png');
  await mkdir(join(out,viewport.id),{recursive:true});
  if(viewport.isMobile){
    // 하단 네비게이션은 실제 휴대폰 뷰포트의 하단에 있어야 한다.
    const viewportDir=viewport.id==='mobile'?'mobile-viewport':viewport.id+'-viewport';
    entry.viewportFile=join(viewportDir,scenario.id+'.png');
    await mkdir(join(out,viewportDir),{recursive:true});
    await tab.screenshot({path:join(out,entry.viewportFile),fullPage:false,animations:'disabled'});
    // 전체 페이지 이미지에서는 고정 메뉴가 본문 중간에 중첩되지 않도록 숨긴다.
    if(await tab.locator('.party-bottom-nav').count()) {
      await tab.addStyleTag({content:'.party-bottom-nav { visibility: hidden !important; }'});
    }
  }
  await tab.screenshot({path:join(out,entry.file),fullPage:true,animations:'disabled'});
 }catch(error){entry.error=String(error.message||error).slice(0,450);entry.warnings=[...warnings];}
 finally{await ctx.close();}
 results.push(entry);
 console.log(viewport.id+' '+scenario.id+' '+entry.status+(entry.error?' '+entry.error.slice(0,75):''));
 if(entry.status!=='ok' && entry.warnings.length) console.error('  '+entry.warnings.join(' | '));
}
await mkdir(out,{recursive:true});
const browser=await chromium.launch({headless:true});
try{
 for(const viewport of setups)for(const scenario of cases){
  if(onlyScreens && !onlyScreens.includes(scenario.id))continue;
  if(onlyViewports && !onlyViewports.includes(viewport.id))continue;
  if(viewport.focusOnly && !viewport.focusOnly.includes(scenario.id))continue;
  if(scenario.mobileOnly && !viewport.isMobile)continue;
  await capture(browser,viewport,scenario);
 }
}finally{
 await browser.close();
 const counts=Object.fromEntries(['ok','partial','failed'].map(status=>[status,results.filter(x=>x.status===status).length]));
 await writeFile(join(out,'manifest.json'),JSON.stringify({source:'PartySync React source + mock API',sourceRef:revision,usedRealServer:false,counts,screens:results},null,2));
 console.log('RESULT',counts);
 // 누락/부분 캡처는 CI 실패로 표시하고 결과 ZIP만 보관한다.
 // 모든 시나리오가 성공한 경우에만 main 아카이브를 갱신한다.
 if(!results.length || counts.failed || counts.partial)process.exitCode=1;
}
