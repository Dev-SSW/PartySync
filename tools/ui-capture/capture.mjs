import { chromium } from 'playwright';
import { mkdir, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { mockApi, user, group } from './mock-api.mjs';

const base = process.env.CAPTURE_BASE_URL || 'http://localhost:5173';
const out = process.env.CAPTURE_OUTPUT || 'ui-capture-output';
const revision = process.env.GITHUB_SHA || process.env.CAPTURE_REVISION || 'local';
const exp = '2035-12-31T00:00:00Z';
const setups = [
 {id:'desktop',width:1440,height:900},
 {id:'mobile',width:390,height:844,isMobile:true,hasTouch:true}
];
const pages = [
 ['G-01-home','/','public','.home-hero'],
 ['A-01-login','/login','public','input[type="password"]'],
 ['A-02-register','/register','public','input[type="password"]'],
 ['A-03-recover','/recover','public','h1'],
 ['G-03-create-party','/groups/new','public','.party-empty-card'],
 ['G-03-create-party-member','/groups/new','owner','.create-scene .form-card'],
 ['G-04-join','/join','public','h1'],
 ['G-07-not-found','/does-not-exist','public','h1'],
 ['A-07-account','/account','owner','.account-page'],
 ['A-08-parties','/account/groups','owner','h1'],
 ['A-06-recovery','/account/recovery','owner','h1'],
 ['N-01-notifications','/notifications','owner','.inbox-page'],
 ['N-02-notification-settings','/notification-settings','owner','.notification-settings-page'],
 ['P-01-calendar','/groups/1','owner','[aria-label="월간 캘린더"]'],
 ['P-03-recruitments','/groups/1?view=recruitment','owner','.recruitment-workspace'],
 ['S-01-schedule','/groups/1/schedule/weekly','owner','.weekly-page'],
 ['R-01-recruitment-create','/groups/1/recruitments/new','owner','h1'],
 ['R-03-recruitment-detail','/groups/1/recruitments/1','owner','h1'],
 ['R-04-recruitment-edit','/groups/1/recruitments/1/edit','owner','h1'],
 ['B-01-board','/groups/1/posts','owner','.board-page'],
 ['B-02-new-post','/groups/1/posts/new','owner','.board-page'],
 ['B-03-new-poll','/groups/1/posts/polls/new','owner','.board-page'],
 ['B-04-post-detail','/groups/1/posts/1','owner','.post-detail'],
 ['B-05-edit-post','/groups/1/posts/1/edit','owner','.board-page'],
 ['B-06-categories','/groups/1/categories','owner','h1'],
 ['L-01-jukebox','/groups/1/lounge','owner','h1'],
 ['L-02-games','/groups/1/lounge?tab=games','owner','h1'],
 ['M-01-management','/groups/1/manage','owner','.management-page'],
 ['M-02-members','/groups/1/members','owner','.management-page'],
 ['M-03-invite','/groups/1/invite','owner','.management-page'],
 ['M-04-settings','/groups/1/settings','owner','.management-page'],
 ['M-05-help','/groups/1/help','owner','.management-page'],
 ['N-03-party-notifications','/groups/1/notifications','owner','.inbox-page'],
 ['N-04-party-notification-settings','/groups/1/notification-settings','owner','.notification-settings-page'],
 ['M-02-members-role','/groups/1/members','member','.management-page'],
 ['M-04-settings-role','/groups/1/settings','member','.management-page'],
 ['B-01-board-empty','/groups/1/posts','owner','.board-page','empty'],
 ['P-03-recruitments-empty','/groups/1?view=recruitment','owner','.recruitment-workspace','empty'],
];
const overlays = [
 {id:'G-profile-menu',url:'/',mode:'owner',ready:'[role="dialog"]',action:'profile'},
 {id:'P-party-switcher',url:'/groups/1',mode:'owner',ready:'[role="dialog"]',action:'switcher'},
 {id:'P-calendar-day',url:'/groups/1',mode:'owner',ready:'.day-hour-row',action:'date'},
 {id:'R-recruitment-modal',url:'/groups/1',mode:'owner',ready:'[role="dialog"]',action:'recruitment'},
 {id:'S-week-tab',url:'/groups/1/schedule/weekly',mode:'owner',ready:'.schedule-setting-panel',action:'week'},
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
const cases = [...pages.map(([id,url,mode,ready,empty])=>({id,url,mode,ready,empty:!!empty})),...overlays,...installScenarios];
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
  case 'profile':
   await page.getByRole('button',{name:'프로필 메뉴'}).click();break;
  case 'switcher':
   await page.getByRole('button',{name:/현재 파티.*파티 선택/}).click();break;
  case 'date':
  case 'recruitment':
   await page.locator('.month-date:not(.outside-month)').first().click();
   if(scenario.action==='recruitment')await page.locator('.day-panel-footer-actions .day-recruitment-button').click();
   break;
  case 'week':
   await page.getByRole('button',{name:'주간 일정 설정'}).click();break;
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
  },seed(scenario.mode));
  await tab.route(url => new URL(url).pathname.startsWith('/api/'),async route=>{
   const request=route.request();
   const url=new URL(request.url());
   const response=mockApi(url,request.method(),scenario.mode,scenario.empty);
   if(response.status>=400&&!response.body.includes('UNAUTHENTICATED')&&!response.body.includes('POLL_NOT_FOUND')){
    warnings.add(request.method()+' '+url.pathname+' -> '+response.status);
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
   try{await interact(tab,scenario);}catch(error){warnings.add('INTERACTION_NOT_COMPLETE: '+String(error.message||error).slice(0,100));}
  }
  let visible = true;
  try{await tab.locator(scenario.ready).first().waitFor({state:'visible',timeout:8000});}
  catch(error){visible=false;warnings.add('READY_SELECTOR_NOT_FOUND: '+scenario.ready);}
  await tab.waitForTimeout(350);
  entry.warnings=[...warnings];
  entry.status=!visible?'failed':warnings.size?'partial':'ok';
  entry.file=join(viewport.id,scenario.id+'.png');
  await mkdir(join(out,viewport.id),{recursive:true});
  if(viewport.isMobile){
    // 하단 네비게이션은 실제 휴대폰 뷰포트의 하단에 있어야 한다.
    entry.viewportFile=join('mobile-viewport',scenario.id+'.png');
    await mkdir(join(out,'mobile-viewport'),{recursive:true});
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
}
await mkdir(out,{recursive:true});
const browser=await chromium.launch({headless:true});
try{
 for(const viewport of setups)for(const scenario of cases){
  if(scenario.mobileOnly && !viewport.isMobile)continue;
  await capture(browser,viewport,scenario);
 }
}finally{
 await browser.close();
 const counts=Object.fromEntries(['ok','partial','failed'].map(status=>[status,results.filter(x=>x.status===status).length]));
 await writeFile(join(out,'manifest.json'),JSON.stringify({source:'PartySync React source + mock API',sourceRef:revision,usedRealServer:false,counts,screens:results},null,2));
 console.log('RESULT',counts);
 // 실패/누락 화면은 manifest에 공개하되, 성공 이미지가 있다면 아카이브는 갱신한다.
 // 실서비스 화면 검증 및 승인과는 별개의 자료 수집이다.
 if(counts.failed || counts.partial)process.exitCode=1;
}
