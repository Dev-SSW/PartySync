package github.partysync.account;

import java.time.Instant;
import java.util.UUID;
import org.springframework.beans.factory.SmartInitializingSingleton;
import org.springframework.boot.ApplicationRunner;
import org.springframework.context.annotation.Bean;
import org.springframework.context.annotation.Configuration;
import org.springframework.context.annotation.DependsOn;
import org.springframework.core.env.Environment;

@Configuration
class AccountErasureConfiguration {
    @Bean
    @DependsOn("entityManagerFactory")
    SmartInitializingSingleton erasureStartup(Environment env, AccountErasureRecovery recovery) {
        return () -> {
            if (mode(env).equals("serve"))
                recovery.verifyStartup(env.getProperty("app.erasure.required", Boolean.class, false));
        };
    }

    @Bean
    ApplicationRunner erasureCommand(Environment env, AccountErasureRecovery recovery, AccountDeletionService deletion) {
        return args -> {
            String mode = mode(env);
            if (mode.equals("serve")) return;
            if (!"none".equals(env.getProperty("spring.main.web-application-type")) ||
                env.getProperty("app.push.dispatch-enabled", Boolean.class, true))
                throw new IllegalStateException("Erasure commands require an offline application process.");
            switch (mode) {
                case "replay" -> {
                    String candidate = env.getRequiredProperty("POSTGRES_DB");
                    if (candidate.equals(env.getRequiredProperty("ERASURE_LIVE_DB")))
                        throw new IllegalStateException("Replay requires a database separate from the live database.");
                    recovery.replay(instant(env),
                        UUID.fromString(env.getRequiredProperty("app.erasure.backup-stream")),
                        Long.parseLong(env.getRequiredProperty("app.erasure.backup-sequence")), deletion);
                }
                case "prune" -> recovery.prune(instant(env));
                case "reconcile-committed" -> recovery.reconcileCommitted();
                default -> throw new IllegalStateException("Unknown erasure command.");
            }
        };
    }

    private static Instant instant(Environment env) {
        return Instant.parse(env.getRequiredProperty("app.erasure.boundary"));
    }

    private static String mode(Environment env) {
        return env.getProperty("app.erasure.mode", "serve");
    }
}
