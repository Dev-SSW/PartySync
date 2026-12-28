package github.partysync.recruitment;

import org.springframework.context.annotation.Configuration;
import org.springframework.scheduling.annotation.EnableScheduling;

/** Recruitment expiry must run even if Web Push dispatch is intentionally disabled. */
@Configuration
@EnableScheduling
@org.springframework.boot.autoconfigure.condition.ConditionalOnProperty(name="app.erasure.mode", havingValue="serve", matchIfMissing=true)
public class RecruitmentSchedulingConfig {}
