package github.partysync.availability;

import github.partysync.group.GroupRequests;
import github.partysync.group.GroupService;
import github.partysync.support.TestDatabaseInitializer;
import org.junit.jupiter.api.*;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.boot.webmvc.test.autoconfigure.AutoConfigureMockMvc;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.test.context.ActiveProfiles;
import org.springframework.test.context.ContextConfiguration;
import org.springframework.test.web.servlet.MockMvc;
import java.time.LocalDate;
import java.time.ZoneId;

import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.*;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.*;
import static org.assertj.core.api.Assertions.assertThat;

@SpringBootTest(properties={"app.push.dispatch-enabled=false"})
@AutoConfigureMockMvc
@ActiveProfiles("test")
@ContextConfiguration(initializers=TestDatabaseInitializer.class)
class DailyAttendanceIntegrationTest {
    @Autowired GroupService groups;
    @Autowired MockMvc mvc;
    @Autowired JdbcTemplate db;
    @AfterEach void clean(){db.execute("truncate groups restart identity cascade");}

    @Test void scheduleOverridesManualAndDeletingScheduleDoesNotRestoreIt() throws Exception {
        var owner=groups.create(new GroupRequests.Create("Raid",null,"Owner"));
        var auth="Bearer "+owner.memberAccessToken();
        var date=LocalDate.now(ZoneId.of("Asia/Seoul"));
        var path="/api/groups/"+owner.group().groupId()+"/attendance/today";
        var override="/api/members/me/availability-overrides/"+date;
        mvc.perform(put(path).header("Authorization",auth).contentType("application/json")
            .content("{\"date\":\""+date+"\",\"response\":\"ATTENDING\"}"))
            .andExpect(status().isOk()).andExpect(jsonPath("$.members[0].source").value("MANUAL"));
        mvc.perform(put(override).header("Authorization",auth).contentType("application/json").content("{\"slots\":[]}"))
            .andExpect(status().isOk());
        mvc.perform(get(path).header("Authorization",auth)).andExpect(status().isOk())
            .andExpect(jsonPath("$.members[0].response").value("DECLINED"))
            .andExpect(jsonPath("$.members[0].source").value("SCHEDULE"));
        mvc.perform(put(path).header("Authorization",auth).contentType("application/json")
            .content("{\"date\":\""+date+"\",\"response\":\"ATTENDING\"}")).andExpect(status().isConflict());
        assertThat(db.queryForObject("select count(*) from daily_attendance",Integer.class)).isZero();
        mvc.perform(delete(override).header("Authorization",auth)).andExpect(status().isNoContent());
        mvc.perform(get(path).header("Authorization",auth)).andExpect(status().isOk())
            .andExpect(jsonPath("$.members[0].source").value("NONE"));
        mvc.perform(put(path).header("Authorization",auth).contentType("application/json")
            .content("{\"date\":\""+date.minusDays(1)+"\",\"response\":\"ATTENDING\"}")).andExpect(status().isConflict());
    }
}
