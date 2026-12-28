// PartySync 디자인 캡처 전용 가짜 데이터. 실계정/운영 DB는 사용하지 않습니다.
export const user = { userId: 1, loginId: 'capture_demo', createdAt: '2026-12-01T10:00:00+09:00' };
export const group = { groupId: 1, name: '디자인 검수 파티', description: 'UI 아카이브 테스트 데이터', memberCount: 3, createdAt: '2026-12-01T10:00:00+09:00' };
const member = (id, name, role) => ({memberId:id,nickname:name,role,joinedAt:'2026-12-01T10:00:00+09:00'});
const members = [member(1,'테스트 파티장','OWNER'),member(2,'테스트 멤버','MEMBER'),member(3,'참여자 셋','MEMBER')];
const categories = [{categoryId:1,name:'공통',description:'공통',createdAt:'2026-12-01T10:00:00'}];
const post = (id,title,authorId,poll=false) => ({postId:id,title,categoryId:1,categoryName:'공통',authorId,authorNickname:members[authorId-1].nickname,pinned:id===1,poll,pollClosed:false,createdAt:'2026-12-01T10:00:00',updatedAt:'2026-12-01T10:00:00',content:'디자인 확인을 위한 테스트 게시글입니다.',contentFormat:'PLAIN'});
const posts = [post(1,'파티 이용 안내',1),post(2,'주말 일정 투표',2,true)];
const calendarDate = new Intl.DateTimeFormat('sv-SE',{timeZone:'Asia/Seoul',year:'numeric',month:'2-digit',day:'2-digit'}).format(new Date());
const meeting = {recruitmentId:1,groupId:1,authorMemberId:1,authorNickname:members[0].nickname,title:'주말 모임 모집',description:'디자인 검수용 모임',startsAt:calendarDate+'T19:00:00+09:00',responseDeadline:calendarDate+'T18:00:00+09:00',capacity:5,participatingCount:2,availableSeats:3,status:'OPEN',responseCounts:{PARTICIPATING:2,DECLINED:0,UNDECIDED:1},myResponse:'PARTICIPATING',participants:[{memberId:1,nickname:members[0].nickname},{memberId:2,nickname:members[1].nickname}],version:1,createdAt:'2026-12-01T10:00:00+09:00',updatedAt:'2026-12-01T10:00:00+09:00'};
const playlist = {playlistId:1,groupId:1,name:'함께 듣는 음악',isDefault:true,trackCount:1,createdAt:'2026-12-01T10:00:00+09:00'};
const track = {trackId:1,playlistId:1,provider:'YOUTUBE',videoId:'aqz-KE-bpKQ',title:'테스트 영상',artist:'샘플',addedByMemberId:2,addedByNickname:members[1].nickname,createdAt:'2026-12-01T10:00:00+09:00'};
const notices = ['SCHEDULE','COMMENT','NOTICE','RECRUITMENT','BOARD_POLL','CHAT'].map((type,i)=>({notificationId:i+1,groupId:1,type,title:type+' 알림 예시',body:'디자인 검수용 알림 메시지입니다.',targetId:type==='RECRUITMENT'?1:1,commentId:null,targetDate:null,createdAt:'2026-12-01T10:00:00+09:00',readAt:i%2?'2026-12-02T10:00:00+09:00':null}));
const serviceDate = '2026-12-07T11:00:00+09:00';
const serviceTicket = {
 id: 1, kind: 'INQUIRY', category: 'PARTY', title: '파티 이용 문의',
 content: '파티 일정 공유 방법을 문의합니다.', status: 'REVIEWING', groupId: 1,
 targetType: null, targetId: null, response: '확인 후 안내하겠습니다.',
 createdAt: serviceDate, updatedAt: serviceDate
};
const privacyTicket = {
 ...serviceTicket, id: 2, kind: 'PRIVACY', category: 'PRIVACY', title: '개인정보 정정 요청',
 content: '게시글에 남은 개인정보의 정정을 요청합니다.', status: 'RECEIVED', response: null
};
const reportTicket = {
 ...serviceTicket, id: 3, kind: 'REPORT', category: 'ABUSE', title: '게시글 신고',
 content: '운영 정책 위반 가능성이 있는 게시글입니다.', targetType: 'POST', targetId: 1
};
const serviceNotice = {id: 1, title: '서비스 운영 안내', content: 'PartySync 서비스 공지 예시입니다.', published: true, createdAt: serviceDate};
const serviceAudit = {id: 1, action: 'TICKET_REVIEW', ticketId: 1, detail: '문의 처리 상태를 검토했습니다.', createdAt: serviceDate};
const moderationMember = {
 userId: 2, loginId: 'capture_member', createdAt: serviceDate, lastLoginAt: serviceDate,
 restricted: false, restrictionId: null, reason: null, endsAt: null, groups: 1
};
const moderationRestriction = {
 id: 10, userId: 2, loginId: 'capture_member', reason: 'ABUSE', details: '운영 정책 위반 테스트 사례',
 createdAt: serviceDate, endsAt: null, liftedAt: null, liftedReason: null
};
const moderationAppeal = {
 ticketId: 5, restrictionId: 10, userId: 2, loginId: 'capture_member',
 content: '제재 사유를 다시 검토해 주세요.', status: 'REVIEWING', response: null, createdAt: serviceDate
};

const pg = content => ({content,page:0,size:20,totalElements:content.length,totalPages:1,hasNext:false});
const json = (value,status=200) => ({status,contentType:'application/json',body:JSON.stringify(value)});
const span = (from,to) => {const result=[];const start=Date.parse(from+'T00:00:00Z');const end=Date.parse(to+'T00:00:00Z');if(!Number.isFinite(start)||!Number.isFinite(end))return result;for(let t=start;t<=end&&result.length<100;t+=86400000)result.push(new Date(t).toISOString().slice(0,10));return result;};
const availability = date=>({date,members:members.map((m,i)=>({memberId:m.memberId,nickname:m.nickname,source:'WEEKLY',slots:i===2?[]:[{startMinute:1080,endMinute:1320}]}))});
const common = date=>({date,totalMembers:3,timeSlots:[{startMinute:1080,endMinute:1320,availableCount:2,availableMemberIds:[1,2],allAvailable:false}]});
export function mockApi(url,method,mode='owner',empty=false,body=null){
 const p=url.pathname.replace(/^\/api/,'');const q=url.searchParams;
 const self=mode==='member'?{memberId:2,groupId:1,nickname:'테스트 멤버',role:'MEMBER'}:{memberId:1,groupId:1,nickname:'테스트 파티장',role:'OWNER'};
 // 서비스 정보·문의·관리자 화면은 운영 계정이나 운영 DB가 아닌 고정 테스트 데이터로만 렌더링한다.
 if(method==='GET'){
  if(p==='/service/notices')return json([serviceNotice]);
  if(p==='/service/tickets')return json([serviceTicket,privacyTicket,reportTicket]);
  if(p==='/service/tickets/1')return json(serviceTicket);
  if(p==='/service/admin/me')return json({isAdmin:mode==='admin'});
  if(['/service/admin/tickets/page','/service/admin/notices/page','/service/admin/appeals/page'].includes(p)){
   const items=p.endsWith('/tickets/page')?[serviceTicket,privacyTicket,reportTicket]:p.endsWith('/notices/page')?[serviceNotice]:[moderationAppeal];
   const page=Math.max(0,Number(q.get('page')||0));
   const size=Math.min(100,Math.max(1,Number(q.get('size')||20)));
   const start=page*size;
   return json({content:items.slice(start,start+size),page,size,totalElements:items.length,hasNext:start+size<items.length});
  }
  if(p==='/service/admin/tickets')return json([serviceTicket,privacyTicket,reportTicket]);
  if(p==='/service/admin/notices')return json([serviceNotice]);
  if(p==='/service/admin/audit')return json([serviceAudit]);
  if(p==='/service/admin/members')return json([moderationMember]);
  if(p==='/service/admin/members/2/restrictions')return json([moderationRestriction]);
  if(p==='/service/admin/appeals')return json([moderationAppeal]);
  if(p==='/service/restrictions/me')return json(mode==='restricted'
    ? {restricted:true,restriction:moderationRestriction}
    : {restricted:false});
 }

 if(p==='/auth/refresh')return json({code:'UNAUTHENTICATED'},401);
 if(p==='/account/me')return json(user);
 if(p==='/account/groups')return json([{groupId:1,groupName:group.name,memberId:self.memberId,nickname:self.nickname,role:self.role,joinedAt:members[0].joinedAt}]);
 if(p==='/account/recovery-codes')return json({issued:true,available:6,total:8,codes:Array.from({length:8},(_,i)=>({number:i+1,used:i<2}))});
 if(p==='/members/me')return json(self);
 if(p==='/members/me/weekly-availability')return json({slots:[{dayOfWeek:'MONDAY',startMinute:1080,endMinute:1320},{dayOfWeek:'WEDNESDAY',startMinute:1080,endMinute:1320}]});
 if(p==='/members/me/availability-overrides')return json([]);
 if(p==='/members/me/notifications/unread-count')return json({count:empty?0:3});
 if(p==='/members/me/notifications')return json(pg(empty?[]:notices));
 if(p==='/members/me/push/preferences')return json(['SCHEDULE','RECRUITMENT','BOARD_POLL','CHAT','COMMENT','NOTICE'].map(category=>({category,enabled:true})));
 if(p==='/members/me/push/events')return json([
   {event:'INSTANT_RECRUITMENT',enabled:true},{event:'RECRUITMENT_CREATED',enabled:true},{event:'RECRUITMENT_CHANGED',enabled:true},
   {event:'RECRUITMENT_FULL',enabled:true},{event:'RECRUITMENT_CLOSED',enabled:false},
   {event:'RECRUITMENT_START',enabled:true},{event:'RECRUITMENT_UNANSWERED',enabled:true},
   {event:'SCHEDULE_CHANGED',enabled:true},{event:'WEEKLY_CHECK',enabled:true},
   {event:'NOTICE_NEW',enabled:true},{event:'COMMENT_NEW',enabled:true},
   {event:'BOARD_POLL_CLOSED',enabled:false}
 ]);
 if(p==='/members/me/push/quiet-hours')return json({enabled:true,start:'22:00',end:'08:00'});
 if(p==='/members/me/push/configuration')return json({enabled:false,publicKey:''});
 if(p==='/members/me/push/status')return json({subscribed:false});
 if(p==='/groups/1')return json(group);
 if(p==='/groups/1/members')return json(members);
 if(p==='/groups/1/invite')return json({groupId:1,inviteCode:'FAKE-CAPTURE-CODE'});
 if(p==='/groups/1/availability')return json({groupId:1,days:span(q.get('from'),q.get('to')).map(availability)});
 if(p==='/groups/1/common-availability')return json({groupId:1,days:span(q.get('from'),q.get('to')).map(common)});
 if(p==='/groups/1/categories')return json(categories);
 if(p==='/groups/1/posts')return json(pg(empty?[]:posts));
 if(/^\/groups\/1\/posts\/\d+\/comments$/.test(p))return json({content:empty?[]:[{commentId:1,postId:1,authorId:2,authorNickname:'테스트 멤버',content:'확인했습니다.',createdAt:'2026-12-01T10:00:00',updatedAt:'2026-12-01T10:00:00'},{commentId:2,parentCommentId:1,postId:1,authorId:1,authorNickname:'파티장',content:'답글 예시입니다.',createdAt:'2026-12-01T10:01:00',updatedAt:'2026-12-01T10:01:00'}],totalElements:empty?0:2,hasNext:false,nextAfter:0});
 if(/^\/groups\/1\/posts\/\d+\/poll$/.test(p))return p.endsWith('/posts/1/poll')?json({code:'POLL_NOT_FOUND'},404):json({postId:2,visibility:'PUBLIC',selectionMode:'SINGLE',closesAt:'2035-12-31T00:00:00+09:00',closed:false,resultsVisible:true,ballotCount:2,myOptionIds:[1],options:[{optionId:1,label:'토요일',voteCount:2,voters:[]},{optionId:2,label:'일요일',voteCount:0,voters:[]}]});
 if(/^\/groups\/1\/posts\/\d+$/.test(p))return json(posts.find(v=>String(v.postId)===p.split('/').at(-1))||posts[0]);
 if(p==='/groups/1/attendance/today'){
  const date=new Intl.DateTimeFormat('sv-SE',{timeZone:'Asia/Seoul',year:'numeric',month:'2-digit',day:'2-digit'}).format(new Date())
  return json({date,members:members.map((m,i)=>({memberId:m.memberId,nickname:m.nickname,response:i===0?'UNDECIDED':'ATTENDING',source:i===0?'NONE':'SCHEDULE'}))})
 }
 if(p==='/groups/1/discord')return json({available:true,connected:!empty,plannedEnabled:true,instantEnabled:true,testStatus:empty?'NONE':'IDLE'});
 const fullMeeting={...meeting,recruitmentId:2,title:'두 번째 모임 모집',status:'FULL',capacity:2,availableSeats:0,myResponse:null};
 const instantMeeting={...fullMeeting,recruitmentId:9,recruitmentType:'INSTANT',title:'오늘 함께 게임하기',responseDeadline:new Date(Date.now()+1800000).toISOString()};
 if(p==='/groups/1/recruitments/home')return json({ongoing:empty?[]:[meeting,fullMeeting],upcoming:empty?[]:[{...meeting,recruitmentId:3,title:'다가오는 모임',status:'CLOSED',closeReason:'DEADLINE',participatingCount:5}],instant:empty?[]:[instantMeeting],monthlySuccess:empty?0:3});
 if(p==='/groups/1/recruitments/calendar'){
  const from=q.get('from'),to=q.get('to');
  return json(empty||(from&&calendarDate<from)||(to&&calendarDate>to)?[]:[{date:calendarDate,count:1,meetings:[fullMeeting]}]);
 }
 if(p==='/groups/1/recruitments'){
  const date=q.get('date');
  return json(pg(empty||(date&&date!==calendarDate)?[]:date?[meeting]:[meeting,fullMeeting]));
 }
 if(p==='/groups/1/recruitments/2')return json(fullMeeting);
 if(p==='/groups/1/recruitments/9')return json(instantMeeting);
 if(/^\/groups\/1\/recruitments\/\d+$/.test(p))return json(meeting);
 if(p==='/groups/1/jukebox/playlists')return json(empty?[]:[playlist]);
 if(p==='/groups/1/jukebox/playlists/1')return json({playlist,tracks:[track]});
 if(p==='/groups/1/chat/messages')return json({content:empty?[]:[{messageId:1,groupId:1,authorMemberId:2,authorNickname:'테스트 멤버',content:'오늘도 좋은 하루!',createdAt:'2026-12-01T10:00:00+09:00'}],hasMore:false,nextCursor:null});
 if(p==='/groups/1/chat/messages/state'&&method==='POST')return json(!empty&&body?.messageIds?.includes(1)?[{messageId:1,authorNickname:'테스트 멤버'}]:[]);
 if(p==='/groups/1/chat/unread-count')return json({count:empty?0:1});
 // 채팅 패널 열림 시 자동 전송되는 읽음 ACK는 캡처 전용 상태로만 처리.
 if(p==='/groups/1/chat/read'&&method==='PUT')return json({});
 if(method!=='GET')return json({code:'CAPTURE_READ_ONLY'},405);
 return json({code:'CAPTURE_MOCK_NOT_IMPLEMENTED'},404);
}
