package github.partysync;

import java.util.UUID;
import javax.sql.DataSource;
import github.partysync.support.TestDatabaseInitializer;
import org.flywaydb.core.Flyway;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.test.context.ActiveProfiles;
import org.springframework.test.context.ContextConfiguration;
import static org.assertj.core.api.Assertions.*;

@SpringBootTest
@ActiveProfiles("test")
@ContextConfiguration(initializers = TestDatabaseInitializer.class)
class FinalMigrationIntegrationTest {
    @Autowired DataSource dataSource;

    @Test void emptyDatabaseAppliesAndValidatesAllVersions() { verifyUpgrade(null); }
    @Test void v24LegacyReportSurvivesTargetMigration() { verifyUpgrade("24"); }
    @Test void v33LegacyReportSurvivesTargetMigration() { verifyUpgrade("33"); }
    @Test void v7DataSurvivesLaterMigrations() { verifyUpgrade("7"); }
    @Test void v8CommentsAndPinsSurviveLaterMigrations() { verifyUpgrade("8"); }

    @Test void existingSubscribersKeepLegacyPushScopeAfterUpgrade() {
        String schema = "final_review_" + UUID.randomUUID().toString().replace("-", "");
        JdbcTemplate jdbc = new JdbcTemplate(dataSource);
        try {
            Flyway.configure().dataSource(dataSource).schemas(schema).defaultSchema(schema)
                .target("30").load().migrate();
            jdbc.update("INSERT INTO "+schema+".groups(id,name,invite_code,created_at,updated_at) VALUES(700,'Existing','legacy-test',localtimestamp,localtimestamp)");
            jdbc.update("INSERT INTO "+schema+".group_member(id,group_id,nickname,role,access_token_hash,joined_at) VALUES(700,700,'Owner','OWNER',repeat('a',64),localtimestamp)");
            jdbc.update("""
                INSERT INTO %s.push_subscription(group_member_id,endpoint_hash,endpoint,p256dh,auth)
                VALUES(700,'legacy-hash','https://fcm.googleapis.com/fcm/send/legacy','key','auth')
                """.formatted(schema));
            // An explicit setting must not be overwritten by migration defaults.
            jdbc.update("INSERT INTO "+schema+".notification_push_preference(member_id,group_id,category,enabled) VALUES(700,700,'COMMENT',true)");
            Flyway.configure().dataSource(dataSource).schemas(schema).defaultSchema(schema).load().migrate();
            assertThat(jdbc.queryForObject("SELECT enabled FROM "+schema+".notification_push_preference WHERE member_id=700 AND category='NOTICE'",Boolean.class)).isFalse();
            assertThat(jdbc.queryForObject("SELECT enabled FROM "+schema+".notification_push_preference WHERE member_id=700 AND category='BOARD_POLL'",Boolean.class)).isFalse();
            assertThat(jdbc.queryForObject("SELECT enabled FROM "+schema+".notification_push_preference WHERE member_id=700 AND category='COMMENT'",Boolean.class)).isTrue();
        } finally {
            jdbc.execute("DROP SCHEMA IF EXISTS "+schema+" CASCADE");
        }
    }

    @Test void v38PendingScheduleDeliverySurvivesEventVersionMigration() {
        String schema = "final_review_" + UUID.randomUUID().toString().replace("-", "");
        JdbcTemplate jdbc = new JdbcTemplate(dataSource);
        try {
            Flyway.configure().dataSource(dataSource).schemas(schema).defaultSchema(schema)
                .target("38").load().migrate();
            jdbc.update("INSERT INTO "+schema+".groups(id,name,invite_code,created_at,updated_at) VALUES(701,'Existing','pending-test',localtimestamp,localtimestamp)");
            jdbc.update("INSERT INTO "+schema+".group_member(id,group_id,nickname,role,access_token_hash,joined_at) VALUES(701,701,'Owner','OWNER',repeat('a',64),localtimestamp),(702,701,'Member','MEMBER',repeat('b',64),localtimestamp)");
            jdbc.update("INSERT INTO "+schema+".push_subscription(id,group_member_id,endpoint_hash,endpoint,p256dh,auth) VALUES(701,702,'pending-hash','https://fcm.googleapis.com/fcm/send/pending','key','auth')");
            jdbc.update("INSERT INTO "+schema+".push_delivery(id,actor_id,subscription_id,due_at,attempts) VALUES(701,701,701,now()+interval '1 minute',2)");
            var before=jdbc.queryForMap("SELECT actor_id,subscription_id,due_at,attempts FROM "+schema+".push_delivery WHERE id=701");
            Flyway flyway=Flyway.configure().dataSource(dataSource).schemas(schema).defaultSchema(schema).load();
            flyway.migrate();
            flyway.validate();
            assertThat(flyway.info().current().getVersion().getVersion()).isEqualTo("54");
            assertThat(jdbc.queryForMap("SELECT actor_id,subscription_id,due_at,attempts FROM "+schema+".push_delivery WHERE id=701")).isEqualTo(before);
            assertThat(jdbc.queryForObject("SELECT event_version FROM "+schema+".push_delivery WHERE id=701",Long.class)).isZero();
            assertThatThrownBy(()->jdbc.update("UPDATE "+schema+".push_delivery SET event_version=-1 WHERE id=701"))
                .isInstanceOf(org.springframework.dao.DataIntegrityViolationException.class);
        } finally {
            jdbc.execute("DROP SCHEMA IF EXISTS "+schema+" CASCADE");
        }
    }

    @Test void v43KnownSuccessAndBlockedConnectionUpgradeWithoutInventingHistory() {
        String schema = "final_review_" + UUID.randomUUID().toString().replace("-", "");
        JdbcTemplate jdbc = new JdbcTemplate(dataSource);
        try {
            Flyway.configure().dataSource(dataSource).schemas(schema).defaultSchema(schema).target("43").load().migrate();
            jdbc.update("INSERT INTO "+schema+".groups(id,name,invite_code,created_at,updated_at) VALUES(900,'Legacy','legacy-900',now(),now())");
            jdbc.update("INSERT INTO "+schema+".group_member(id,group_id,nickname,role,access_token_hash,joined_at) VALUES(900,900,'Owner','OWNER',repeat('a',64),now())");
            jdbc.update("""
                INSERT INTO %s.recruitment(id,group_id,author_member_id,title,starts_at,response_deadline,capacity,status,idempotency_key,payload_hash)
                VALUES(900,900,900,'Known',now()+interval '1 day',now()-interval '1 hour',2,'CLOSED',gen_random_uuid(),repeat('a',64)),
                      (901,900,900,'Unknown',now()+interval '1 day',now()-interval '1 hour',2,'CLOSED',gen_random_uuid(),repeat('a',64))
                """.formatted(schema));
            jdbc.update("INSERT INTO "+schema+".recruitment_success(source_id,group_id,recruitment_type,capacity,participating_count,closed_at) VALUES(900,900,'PLANNED',2,2,now()-interval '1 hour')");
            jdbc.update("INSERT INTO "+schema+".discord_connection(group_id,generation,encrypted_url,planned_enabled,instant_enabled,blocked_until) VALUES(900,gen_random_uuid(),decode('00','hex'),true,true,'infinity')");
            UUID lease=UUID.randomUUID();
            jdbc.update("""
                INSERT INTO %s.discord_delivery(group_id,source_id,generation,kind,title,capacity,participants,
                    meeting_status,desired_version,sent_version,state,attempts,lease_token,lease_until)
                SELECT group_id,900,generation,'PLANNED','Pending patch',2,2,'SUCCESS',3,2,'LEASED',1,?,
                    now()+interval '90 seconds' FROM %s.discord_connection WHERE group_id=900
                """.formatted(schema,schema),lease);
            Flyway.configure().dataSource(dataSource).schemas(schema).defaultSchema(schema).load().migrate();
            assertThat(jdbc.queryForObject("SELECT final_participating_count FROM "+schema+".recruitment WHERE id=900",Integer.class)).isEqualTo(2);
            assertThat(jdbc.queryForObject("SELECT final_declined_count FROM "+schema+".recruitment WHERE id=900",Integer.class)).isNull();
            assertThat(jdbc.queryForObject("SELECT final_participating_count FROM "+schema+".recruitment WHERE id=901",Integer.class)).isNull();
            assertThat(jdbc.queryForObject("SELECT count(*) FROM "+schema+".recruitment_success",Integer.class)).isEqualTo(1);
            assertThat(jdbc.queryForObject("SELECT blocked_until>now() AND blocked_until<=now()+interval '24 hours' FROM "+schema+".discord_connection",Boolean.class)).isTrue();
            assertThat(jdbc.queryForObject("SELECT lease_token FROM "+schema+".discord_delivery WHERE source_id=900",UUID.class)).isEqualTo(lease);
            assertThat(jdbc.queryForObject("SELECT sent_version FROM "+schema+".discord_delivery WHERE source_id=900",Long.class)).isEqualTo(2);
        } finally {
            jdbc.execute("DROP SCHEMA IF EXISTS "+schema+" CASCADE");
        }
    }

    private void verifyUpgrade(String source) {
        String schema = "final_review_" + UUID.randomUUID().toString().replace("-", "");
        JdbcTemplate jdbc = new JdbcTemplate(dataSource);
        try {
            if (source != null) {
                Flyway.configure().dataSource(dataSource).schemas(schema).defaultSchema(schema).target(source).load().migrate();
                if ("24".equals(source) || "33".equals(source)) {
                    jdbc.update("insert into " + schema + ".service_ticket(kind,category,title,content,target_type,target_id) " +
                        "values('REPORT','ABUSE','Legacy report','Specific report before upgrade','POST',101)");
                } else {
                // Use explicit schema names: pooled connections must never depend on search_path.
                jdbc.update("insert into " + schema + ".user_account(id,login_id,password_hash,created_at,updated_at) values(100,'legacy','hash',localtimestamp,localtimestamp)");
                jdbc.update("insert into " + schema + ".groups(id,name,invite_code,created_at,updated_at) values(100,'Legacy','legacy',localtimestamp,localtimestamp)");
                jdbc.update("insert into " + schema + ".group_member(id,group_id,nickname,role,user_id,joined_at) values(100,100,'Owner','OWNER',100,localtimestamp)");
                jdbc.update("insert into " + schema + ".weekly_availability(group_member_id,day_of_week,start_minute,end_minute) values(100,'MONDAY',1110,1140)");
                jdbc.update("insert into " + schema + ".availability_override(id,group_member_id,target_date,created_at) values(100,100,'2026-12-10',localtimestamp)");
                jdbc.update("insert into " + schema + ".availability_override_slot(availability_override_id,start_minute,end_minute) values(100,1110,1140)");
                jdbc.update("insert into " + schema + ".game_category(id,group_id,name,created_at) values(100,100,'Game',localtimestamp)");
                jdbc.update("insert into " + schema + ".post(id,group_id,game_category_id,author_id,title,content,created_at,updated_at) values(100,100,100,100,'Legacy','**plain text**',localtimestamp,localtimestamp)");
                if ("8".equals(source)) {
                    jdbc.update("update " + schema + ".post set pinned=true where id=100");
                    jdbc.update("insert into " + schema + ".post_comment(group_id,post_id,author_id,content,created_at,updated_at) values(100,100,100,'Preserve comment',localtimestamp,localtimestamp)");
                }
                }
            }
            Flyway flyway = Flyway.configure().dataSource(dataSource).schemas(schema).defaultSchema(schema).load();
            flyway.migrate();
            flyway.validate();
            assertThat(flyway.info().current().getVersion().getVersion()).isEqualTo("54");
            assertThat(jdbc.queryForObject("select count(*) from " + schema + ".flyway_schema_history where version is not null and success", Integer.class)).isEqualTo(54);
            assertThat(jdbc.queryForObject("""
                SELECT count(*) FROM information_schema.tables
                WHERE table_schema=? AND table_name='suppressed_push_event'
                """,Integer.class,schema)).isEqualTo(1);
            assertThat(jdbc.queryForObject("""
                SELECT count(*) FROM pg_indexes
                WHERE schemaname=? AND tablename='engagement_push_delivery'
                  AND indexname='ix_engagement_push_pending_due'
                  AND indexdef ILIKE '%sent_at IS NULL%'
                """,Integer.class,schema)).isEqualTo(1);
            jdbc.update("insert into " + schema + ".service_ticket(kind,category,title,content) " +
                "values('REPORT','ABUSE','General report','No specific target')");
            jdbc.update("insert into " + schema + ".service_ticket(kind,category,title,content,target_type,target_id) " +
                "values('REPORT','CONTENT','Targeted report','Specific target','POST',901)");
            jdbc.update("insert into " + schema + ".service_ticket(kind,category,title,content) " +
                "values('INQUIRY','OTHER','Question','Ordinary inquiry')");
            assertThatThrownBy(() -> jdbc.update("insert into " + schema + ".service_ticket(kind,category,title,content,target_type) " +
                "values('REPORT','ABUSE','Invalid','Missing ID','POST')"))
                .isInstanceOf(org.springframework.dao.DataIntegrityViolationException.class);
            assertThatThrownBy(() -> jdbc.update("insert into " + schema + ".service_ticket(kind,category,title,content,target_id) " +
                "values('REPORT','ABUSE','Invalid','Missing type',901)"))
                .isInstanceOf(org.springframework.dao.DataIntegrityViolationException.class);
            assertThatThrownBy(() -> jdbc.update("insert into " + schema + ".service_ticket(kind,category,title,content,target_type,target_id) " +
                "values('INQUIRY','OTHER','Invalid','Inquiry cannot target','POST',901)"))
                .isInstanceOf(org.springframework.dao.DataIntegrityViolationException.class);
            if ("24".equals(source) || "33".equals(source)) {
                assertThat(jdbc.queryForObject("select count(*) from " + schema + ".service_ticket " +
                    "where title='Legacy report' and target_type='POST' and target_id=101",Integer.class)).isEqualTo(1);
            }
            if (source != null && !"24".equals(source) && !"33".equals(source)) {
                assertThat(jdbc.queryForObject("select count(*) from " + schema + ".game_category where group_id=100 and name='공통'", Integer.class)).isEqualTo(1);
                assertThat(jdbc.queryForObject("select login_id from " + schema + ".user_account where id=100", String.class)).isEqualTo("legacy");
                assertThat(jdbc.queryForObject("select user_id from " + schema + ".group_member where id=100", Long.class)).isEqualTo(100);
                assertThat(jdbc.queryForObject("select content_format from " + schema + ".post where id=100", String.class)).isEqualTo("PLAIN");
                assertThat(jdbc.queryForObject("select content from " + schema + ".post where id=100", String.class)).isEqualTo("**plain text**");
                assertThat(jdbc.queryForObject("select start_minute from " + schema + ".availability_override_slot", Integer.class)).isEqualTo(1110);
                assertThat(jdbc.queryForObject("select start_minute from " + schema + ".weekly_availability", Integer.class)).isEqualTo(1110);
                if ("8".equals(source)) {
                    assertThat(jdbc.queryForObject("select pinned from " + schema + ".post where id=100", Boolean.class)).isTrue();
                    assertThat(jdbc.queryForObject("select content from " + schema + ".post_comment", String.class)).isEqualTo("Preserve comment");
                }
                jdbc.update("insert into " + schema + ".in_app_notification(recipient_id,group_id,type,title,body,event_key) values(100,100,'COMMENT','Title','Body','final-event')");
                assertThatThrownBy(() -> jdbc.update("insert into " + schema + ".in_app_notification(recipient_id,group_id,type,title,body,event_key) values(100,100,'COMMENT','Title','Body','final-event')")).isInstanceOf(org.springframework.dao.DataIntegrityViolationException.class);
                jdbc.update("delete from " + schema + ".post where id=100");
                assertThat(jdbc.queryForObject("select count(*) from " + schema + ".post_comment", Integer.class)).isZero();
                assertThat(jdbc.queryForObject("select count(*) from " + schema + ".in_app_notification", Integer.class)).isEqualTo(1);
            }
        } finally {
            if (!schema.matches("final_review_[a-f0-9]{32}")) throw new IllegalStateException("Invalid test schema");
            jdbc.execute("drop schema if exists " + schema + " cascade");
        }
    }
}
