package github.partysync.support;

import github.partysync.account.AccountPrincipal;
import github.partysync.groupmember.GroupRole;
import github.partysync.groupmember.auth.MemberPrincipal;
import github.partysync.common.ApiException;
import org.junit.jupiter.api.Test;
import org.springframework.jdbc.core.JdbcTemplate;
import static org.junit.jupiter.api.Assertions.*;
import static org.mockito.Mockito.*;

class ServiceDeskTest {
    private final JdbcTemplate jdbc=mock(JdbcTemplate.class);

    @Test void adminIsDeniedByDefault() {
        ServiceDesk desk=new ServiceDesk(jdbc,"");
        assertFalse(desk.admin(new AccountPrincipal(12L,3L,"member")));
        assertFalse(desk.admin(new MemberPrincipal(5L,8L,"owner",GroupRole.OWNER)));
        assertThrows(ApiException.class,()->desk.adminTickets(new AccountPrincipal(12L,3L,"member")));
        verifyNoInteractions(jdbc);
    }
    @Test void adminCanPageAllOrdinaryTicketsWithoutRequesterFiltering() {
        ServiceDesk desk=new ServiceDesk(jdbc,"77");
        var admin=new AccountPrincipal(77L,2L,"operator");
        when(jdbc.queryForObject(contains("count(*) from service_ticket"),eq(Long.class)))
            .thenReturn(125L);
        var first=desk.adminTicketsPage(admin,0,50);
        assertEquals(125L,first.totalElements());
        assertTrue(first.hasNext());
        assertEquals(0,first.page());
        var last=desk.adminTicketsPage(admin,2,50);
        assertFalse(last.hasNext());
        verify(jdbc).query(contains("order by case when kind='PRIVACY'"),
            any(org.springframework.jdbc.core.RowMapper.class),eq(50),eq(0L));
        verify(jdbc).query(contains("order by case when kind='PRIVACY'"),
            any(org.springframework.jdbc.core.RowMapper.class),eq(50),eq(100L));
        assertThrows(ApiException.class,()->desk.adminTicketsPage(admin,-1,50));
        assertThrows(ApiException.class,()->desk.adminTicketsPage(admin,0,101));
        assertThrows(ApiException.class,()->desk.adminTicketsPage(
            new AccountPrincipal(33L,2L,"member"),0,50));
    }
    @Test void noticeMutationRequiresAdminAndMissingRowsFail() {
        ServiceDesk desk=new ServiceDesk(jdbc,"77");
        var admin=new AccountPrincipal(77L,2L,"operator");
        var normal=new AccountPrincipal(12L,2L,"member");
        var input=new ServiceDesk.NoticeInput("변경 공지","내용을 수정합니다",true);
        assertThrows(ApiException.class,()->desk.updateNotice(normal,12L,input));
        assertThrows(ApiException.class,()->desk.deleteNotice(normal,12L));
        verifyNoInteractions(jdbc);
        assertThrows(ApiException.class,()->desk.updateNotice(admin,12L,input));
        assertThrows(ApiException.class,()->desk.deleteNotice(admin,12L));
        when(jdbc.update(eq("DELETE FROM service_notice WHERE id=?"),eq(12L))).thenReturn(1);
        assertDoesNotThrow(()->desk.deleteNotice(admin,12L));
    }
    @Test void adminIsAllowlistedByAccountIdOnly() {
        ServiceDesk desk=new ServiceDesk(jdbc,"22,77");
        assertTrue(desk.admin(new AccountPrincipal(22L,1L,"somebody")));
        assertFalse(desk.admin(new AccountPrincipal(33L,1L,"22")));
        assertFalse(desk.admin(new MemberPrincipal(22L,8L,"owner",GroupRole.OWNER)));
    }
    @Test void reportsRequireMatchingPartyAndValidTarget() {
        ServiceDesk desk=new ServiceDesk(jdbc,"");
        MemberPrincipal member=new MemberPrincipal(11L,8L,"guest",GroupRole.MEMBER);
        assertThrows(ApiException.class,()->desk.submit(member,
            new ServiceDesk.Submit("REPORT","ABUSE","test","description",9L,"POST",123L)));
        assertThrows(ApiException.class,()->desk.submit(member,
            new ServiceDesk.Submit("REPORT","ABUSE","test","description",8L,null,123L)));
        assertThrows(ApiException.class,()->desk.submit(member,
            new ServiceDesk.Submit("REPORT","ABUSE","test","description",8L,"POST",-1L)));
        verifyNoInteractions(jdbc);
    }
    @Test void serviceWideAndPartyReportsWithoutTargetUseTheirOwnAuthenticationScope() {
        ServiceDesk desk=new ServiceDesk(jdbc,"");
        AccountPrincipal account=new AccountPrincipal(77L,2L,"someone");
        MemberPrincipal member=new MemberPrincipal(11L,8L,"guest",GroupRole.MEMBER);
        assertDoesNotThrow(()->desk.validateReport(account,
            new ServiceDesk.Submit("REPORT","ABUSE","test","description",null,null,null)));
        assertDoesNotThrow(()->desk.validateReport(member,
            new ServiceDesk.Submit("REPORT","ABUSE","test","description",8L,null,null)));
        assertThrows(ApiException.class,()->desk.validateReport(member,
            new ServiceDesk.Submit("REPORT","ABUSE","test","description",9L,null,null)));
        assertThrows(ApiException.class,()->desk.validateReport(member,
            new ServiceDesk.Submit("REPORT","ABUSE","test","description",null,null,null)));
        assertThrows(ApiException.class,()->desk.validateReport(account,
            new ServiceDesk.Submit("REPORT","ABUSE","test","description",8L,null,null)));
        assertThrows(ApiException.class,()->desk.validateReport(account,
            new ServiceDesk.Submit("REPORT","ABUSE","test","description",null,"POST",12L)));
        verifyNoInteractions(jdbc);
    }
    @Test void accountCannotImpersonatePartyReporter() {
        ServiceDesk desk=new ServiceDesk(jdbc,"");
        AccountPrincipal account=new AccountPrincipal(77L,2L,"someone");
        assertThrows(ApiException.class,()->desk.submit(account,
            new ServiceDesk.Submit("REPORT","ABUSE","test","description",8L,"POST",3L)));
        verifyNoInteractions(jdbc);
    }

    @Test void privacyRequestMustUsePrivacyCategory() {
        ServiceDesk desk=new ServiceDesk(jdbc,"");
        var actor=new AccountPrincipal(77L,2L,"someone");
        assertThrows(ApiException.class,()->desk.submit(actor,
            new ServiceDesk.Submit("PRIVACY","OTHER","삭제 요청","게시글에서 내 정보를 삭제해 주세요.",null,null,null)));
        verifyNoInteractions(jdbc);
    }
    @Test void privacyRequestsCannotBeClosedWithoutResult() {
        ServiceDesk desk=new ServiceDesk(jdbc,"77");
        var admin=new AccountPrincipal(77L,2L,"operator");
        when(jdbc.queryForList("select kind,category from service_ticket where id=? for update",41L))
            .thenReturn(java.util.List.of(java.util.Map.of("kind","PRIVACY","category","PRIVACY")));
        for(String status:new String[]{"RESOLVED","REJECTED"}) {
            var error=assertThrows(ApiException.class,()->desk.reply(admin,41L,new ServiceDesk.Reply(status,null)));
            assertTrue(error.getMessage().contains("개인정보 요청"));
        }
        verify(jdbc,never()).update(startsWith("update service_ticket"),any(),any(),any(),any());
    }
}
