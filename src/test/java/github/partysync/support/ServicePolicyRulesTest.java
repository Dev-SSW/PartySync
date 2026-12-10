package github.partysync.support;

import github.partysync.common.ApiException;
import org.junit.jupiter.api.Test;
import static org.assertj.core.api.Assertions.*;

class ServicePolicyRulesTest {
    @Test void registrationAndGuestParticipationRequireBothDeclarations() {
        assertThatCode(() -> ServicePolicyRules.requireAcceptance(true,true)).doesNotThrowAnyException();
        assertThatThrownBy(() -> ServicePolicyRules.requireAcceptance(false,true))
            .isInstanceOf(ApiException.class);
        assertThatThrownBy(() -> ServicePolicyRules.requireAcceptance(true,false))
            .isInstanceOf(ApiException.class);
        assertThatThrownBy(() -> ServicePolicyRules.requireAcceptance(null,true))
            .isInstanceOf(ApiException.class);
        assertThatThrownBy(() -> ServicePolicyRules.requireAcceptance(true,null))
            .isInstanceOf(ApiException.class);
    }
    @Test void versionIsExplicitAndServerOwned() {
        assertThat(ServicePolicyRules.VERSION).isEqualTo("v1.0");
        assertThat(ServicePolicyRules.VERSION).doesNotContain(" ");
    }
}
