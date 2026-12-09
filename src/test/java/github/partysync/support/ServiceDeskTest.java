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
}
