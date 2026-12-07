package github.partysync.recruitment;

import org.springframework.context.annotation.Configuration;
import org.springframework.scheduling.annotation.EnableScheduling;

/** Recruitment expiry must run even if Web Push dispatch is intentionally disabled. */
@Configuration
@EnableScheduling
public class RecruitmentSchedulingConfig {}
