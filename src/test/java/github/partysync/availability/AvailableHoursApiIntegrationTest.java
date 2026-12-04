package github.partysync.availability;

import java.time.LocalDate;
import java.util.Base64;
import java.util.List;
import java.util.Map;
import java.util.concurrent.CyclicBarrier;
import java.util.concurrent.Executors;
import java.util.concurrent.TimeUnit;

import github.partysync.group.GroupRequests;
import github.partysync.group.GroupResponses;
import github.partysync.group.GroupService;
import github.partysync.notification.PushGateway;
import github.partysync.support.TestDatabaseInitializer;
import org.junit.jupiter.api.AfterEach;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.params.ParameterizedTest;
import org.junit.jupiter.params.provider.ValueSource;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.boot.webmvc.test.autoconfigure.AutoConfigureMockMvc;
import org.springframework.boot.webmvc.test.autoconfigure.MockMvcPrint;
import org.springframework.http.HttpHeaders;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.test.context.ActiveProfiles;
import org.springframework.test.context.ContextConfiguration;
import org.springframework.test.context.bean.override.mockito.MockitoBean;
import org.springframework.test.context.bean.override.mockito.MockitoSpyBean;
import org.springframework.test.web.servlet.MockMvc;
import org.springframework.transaction.PlatformTransactionManager;
import org.springframework.transaction.support.TransactionTemplate;
import tools.jackson.databind.ObjectMapper;

import static org.assertj.core.api.Assertions.*;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.Mockito.*;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.*;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.*;

@SpringBootTest(properties = {"app.push.dispatch-enabled=false", "app.security.allowed-origins=http://localhost:5173"})
@AutoConfigureMockMvc(print = MockMvcPrint.NONE)
@ActiveProfiles("test")
@ContextConfiguration(initializers = TestDatabaseInitializer.class)
class AvailableHoursApiIntegrationTest {
    private static final LocalDate DATE = LocalDate.of(2026, 11, 16);
    private static final String ROOT = "/api/members/me/availability-overrides";
    private static final String PATCH = ROOT + "/" + DATE + "/available-hours";
    @Autowired MockMvc mvc;
    @Autowired ObjectMapper json;
    @Autowired JdbcTemplate jdbc;
    @Autowired GroupService groups;
    @Autowired PlatformTransactionManager transactions;
    @MockitoBean PushGateway gateway;
    @MockitoSpyBean AvailabilityOverrideSlotRepository slots;
    GroupResponses.Created owner;
    GroupResponses.Joined member;

    @BeforeEach void prepare() {
        when(gateway.enabled()).thenReturn(true);
        owner = groups.create(new GroupRequests.Create("Raid", null, "Owner"));
        member = groups.join(new GroupRequests.Join(owner.inviteCode(), "Member"));
    }
    @AfterEach void clean() { jdbc.execute("truncate groups restart identity cascade"); }

    @Test void absentOverrideCopiesLatestWeeklyAndPreservesOtherDatesAndMembers() throws Exception {
        weekly("[{\"dayOfWeek\":\"MONDAY\",\"startMinute\":570,\"endMinute\":600}]");
        var result = add(List.of(18));
        assertThat(result.changed()).isTrue();
        assertThat(result.source()).isEqualTo(AvailabilityResponses.Source.OVERRIDE);
        assertThat(result.slots()).containsExactly(slot(570, 600), slot(1080, 1140));
        assertThat(effective(DATE.plusWeeks(1), owner.memberAccessToken()).source()).isEqualTo(AvailabilityResponses.Source.WEEKLY);
        assertThat(effective(DATE.plusWeeks(1), owner.memberAccessToken()).slots()).containsExactly(slot(570, 600));
        assertThat(effective(DATE, member.memberAccessToken()).slots()).isEmpty();
        assertThat(jdbc.queryForObject("select count(*) from weekly_availability", Integer.class)).isEqualTo(1);
    }
    @Test void existingOverrideIsTheOnlyBaselineAndKeepsItsIdentity() throws Exception {
        weekly("[{\"dayOfWeek\":\"MONDAY\",\"startMinute\":570,\"endMinute\":600}]");
        override("[{\"startMinute\":1230,\"endMinute\":1260}]");
        Long id = jdbc.queryForObject("select id from availability_override", Long.class);
        assertThat(add(List.of(18)).slots()).containsExactly(slot(1080, 1140), slot(1230, 1260));
        assertThat(jdbc.queryForObject("select id from availability_override", Long.class)).isEqualTo(id);
    }
    @Test void emptyOverrideDoesNotFallBackToWeekly() throws Exception {
        weekly("[{\"dayOfWeek\":\"MONDAY\",\"startMinute\":570,\"endMinute\":600}]");
        override("[]");
        assertThat(add(List.of(18)).slots()).containsExactly(slot(1080, 1140));
    }
    @Test void unselectedHalfHoursStayIntactAndSelectedPartialHourBecomesFull() throws Exception {
        override("[{\"startMinute\":1170,\"endMinute\":1230},{\"startMinute\":1320,\"endMinute\":1350}]");
        assertThat(add(List.of(18, 22)).slots()).containsExactly(slot(1080, 1140), slot(1170, 1230), slot(1320, 1380));
    }
    @Test void midnightAndLastHourStayWithinTheirDateAndDuplicatesAreIdempotent() throws Exception {
        assertThat(add(List.of(23, 0, 23)).slots()).containsExactly(slot(0, 60), slot(1380, 1440));
        assertThat(add(List.of(0, 23)).changed()).isFalse();
        assertThat(effective(DATE.plusDays(1), owner.memberAccessToken()).slots()).isEmpty();
    }
    @Test void noOpOnWeeklyDoesNotCreateAnOverrideOrNotifications() throws Exception {
        weekly("[{\"dayOfWeek\":\"MONDAY\",\"startMinute\":1080,\"endMinute\":1200}]");
        subscribe();
        var result = add(List.of(18, 19));
        assertThat(result.changed()).isFalse();
        assertThat(result.source()).isEqualTo(AvailabilityResponses.Source.WEEKLY);
        assertThat(count("availability_override")).isZero();
        assertThat(count("push_delivery")).isZero();
        verify(slots, never()).saveAllAndFlush(any());
    }
    @Test void retriedPatchDoesNotRewriteSlotsOrResetNotificationAttempts() throws Exception {
        subscribe();
        add(List.of(19, 21));
        var ids = jdbc.queryForList("select id from availability_override_slot order by id", Long.class);
        jdbc.update("update push_delivery set attempts=2");
        assertThat(add(List.of(21, 19, 19)).changed()).isFalse();
        assertThat(jdbc.queryForList("select id from availability_override_slot order by id", Long.class)).isEqualTo(ids);
        assertThat(count("push_delivery")).isEqualTo(1);
        assertThat(jdbc.queryForObject("select attempts from push_delivery", Integer.class)).isEqualTo(2);
    }
    @Test void concurrentAddsReadUnderTheSameMemberLockAndKeepBothHours() throws Exception {
        weekly("[{\"dayOfWeek\":\"MONDAY\",\"startMinute\":570,\"endMinute\":600}]");
        CyclicBarrier start = new CyclicBarrier(2);
        try (var executor = Executors.newFixedThreadPool(2)) {
            var first = executor.submit(() -> { start.await(10, TimeUnit.SECONDS); return rawPatch("{\"hours\":[19]}"); });
            var second = executor.submit(() -> { start.await(10, TimeUnit.SECONDS); return rawPatch("{\"hours\":[21]}"); });
            assertThat(first.get(30, TimeUnit.SECONDS)).isEqualTo(200);
            assertThat(second.get(30, TimeUnit.SECONDS)).isEqualTo(200);
        }
        assertThat(effective(DATE, owner.memberAccessToken()).slots()).containsExactly(slot(570, 600), slot(1140, 1200), slot(1260, 1320));
        assertThat(count("availability_override")).isEqualTo(1);
    }
    @Test void principalOwnsTheWriteRegardlessOfInjectedMemberId() throws Exception {
        mvc.perform(patch(PATCH).header(HttpHeaders.AUTHORIZATION, bearer(owner.memberAccessToken()))
                .contentType("application/json").content("{\"hours\":[18],\"memberId\":" + member.member().memberId() + "}"))
                .andExpect(status().isOk());
        assertThat(effective(DATE, owner.memberAccessToken()).slots()).containsExactly(slot(1080, 1140));
        assertThat(effective(DATE, member.memberAccessToken()).slots()).isEmpty();
        mvc.perform(patch(PATCH).contentType("application/json").content("{\"hours\":[18]}"))
                .andExpect(status().isUnauthorized());
    }
    @ParameterizedTest @ValueSource(booleans = {false, true})
    void saveFailureRollsBackParentAndPriorSlotReplacement(boolean existing) throws Exception {
        weekly("[{\"dayOfWeek\":\"MONDAY\",\"startMinute\":570,\"endMinute\":600}]");
        if (existing) override("[{\"startMinute\":570,\"endMinute\":600}]");
        subscribe();
        doThrow(new IllegalStateException("forced failure")).when(slots).saveAllAndFlush(any());
        assertThat(rawPatch("{\"hours\":[18]}")).isEqualTo(500);
        assertThat(effective(DATE, owner.memberAccessToken()).slots()).containsExactly(slot(570, 600));
        assertThat(count("availability_override")).isEqualTo(existing ? 1 : 0);
        assertThat(count("push_delivery")).isZero();
    }
    @Test void rollbackAlsoRemovesTheTransactionalNotificationQueue() throws Exception {
        subscribe();
        new TransactionTemplate(transactions).executeWithoutResult(status -> {
            try { add(List.of(18)); } catch (Exception failure) { throw new IllegalStateException(failure); }
            assertThat(count("availability_override_slot")).isEqualTo(1);
            assertThat(count("push_delivery")).isEqualTo(1);
            status.setRollbackOnly();
        });
        assertThat(count("availability_override")).isZero();
        assertThat(count("push_delivery")).isZero();
        verify(gateway, never()).send(any(), any(), any(), any());
    }
    @ParameterizedTest @ValueSource(strings = {"{}", "{\"hours\":null}", "{\"hours\":[]}", "{\"hours\":[null]}",
            "{\"hours\":[-1]}", "{\"hours\":[24]}", "{\"hours\":[18.5]}", "{\"hours\":[18.0]}",
            "{\"hours\":[\"18\"]}", "{\"hours\":[true]}", "{\"hours\":[999999999999999999999]}"})
    void invalidRequestsNeverWrite(String body) throws Exception {
        assertThat(rawPatch(body)).isEqualTo(400);
        assertThat(count("availability_override")).isZero();
        assertThat(count("push_delivery")).isZero();
    }
    @Test void patchPreflightAndLegacyDeleteRemainAvailable() throws Exception {
        mvc.perform(options(PATCH).header(HttpHeaders.ORIGIN, "http://localhost:5173")
                .header(HttpHeaders.ACCESS_CONTROL_REQUEST_METHOD, "PATCH")
                .header(HttpHeaders.ACCESS_CONTROL_REQUEST_HEADERS, "Authorization,Content-Type"))
                .andExpect(status().isOk()).andExpect(header().string(HttpHeaders.ACCESS_CONTROL_ALLOW_METHODS,
                        org.hamcrest.Matchers.containsString("PATCH")));
        add(List.of(18));
        mvc.perform(delete(ROOT + "/" + DATE).header(HttpHeaders.AUTHORIZATION, bearer(owner.memberAccessToken())))
                .andExpect(status().isNoContent());
        assertThat(effective(DATE, owner.memberAccessToken()).source()).isEqualTo(AvailabilityResponses.Source.WEEKLY);
    }

    private int rawPatch(String body) throws Exception {
        return mvc.perform(patch(PATCH).header(HttpHeaders.AUTHORIZATION, bearer(owner.memberAccessToken()))
                .contentType("application/json").content(body)).andReturn().getResponse().getStatus();
    }
    private AvailabilityResponses.AvailableHoursResult add(List<Integer> hours) throws Exception {
        var result = mvc.perform(patch(PATCH).header(HttpHeaders.AUTHORIZATION, bearer(owner.memberAccessToken()))
                .contentType("application/json").content(json.writeValueAsString(Map.of("hours", hours))))
                .andExpect(status().isOk()).andReturn();
        return json.readValue(result.getResponse().getContentAsString(), AvailabilityResponses.AvailableHoursResult.class);
    }
    private void weekly(String values) throws Exception {
        mvc.perform(put("/api/members/me/weekly-availability").header(HttpHeaders.AUTHORIZATION, bearer(owner.memberAccessToken()))
                .contentType("application/json").content("{\"slots\":" + values + "}")).andExpect(status().isOk());
    }
    private void override(String values) throws Exception {
        mvc.perform(put(ROOT + "/" + DATE).header(HttpHeaders.AUTHORIZATION, bearer(owner.memberAccessToken()))
                .contentType("application/json").content("{\"slots\":" + values + "}")).andExpect(status().isOk());
    }
    private AvailabilityResponses.MemberAvailability effective(LocalDate date, String token) throws Exception {
        var result = mvc.perform(get("/api/groups/" + owner.group().groupId() + "/availability")
                .param("from", date.toString()).param("to", date.toString()).header(HttpHeaders.AUTHORIZATION, bearer(token)))
                .andExpect(status().isOk()).andReturn();
        var response = json.readValue(result.getResponse().getContentAsString(), AvailabilityResponses.GroupAvailability.class);
        long memberId = token.equals(owner.memberAccessToken()) ? owner.member().memberId() : member.member().memberId();
        return response.days().getFirst().members().stream().filter(value -> value.memberId() == memberId).findFirst().orElseThrow();
    }
    private void subscribe() throws Exception {
        byte[] bytes = new byte[65]; bytes[0] = 4;
        String key = Base64.getUrlEncoder().withoutPadding().encodeToString(bytes);
        String auth = Base64.getUrlEncoder().withoutPadding().encodeToString(new byte[16]);
        mvc.perform(put("/api/members/me/push/subscription").header(HttpHeaders.AUTHORIZATION, bearer(member.memberAccessToken()))
                .contentType("application/json").content(json.writeValueAsString(Map.of("endpoint", "https://fcm.googleapis.com/fcm/send/phase02",
                        "keys", Map.of("p256dh", key, "auth", auth))))).andExpect(status().isNoContent());
    }
    private long count(String table) { return jdbc.queryForObject("select count(*) from " + table, Long.class); }
    private String bearer(String token) { return "Bearer " + token; }
    private AvailabilityResponses.Slot slot(int start, int end) { return new AvailabilityResponses.Slot(start, end); }
}
