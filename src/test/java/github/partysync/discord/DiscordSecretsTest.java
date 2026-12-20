package github.partysync.discord;

import github.partysync.common.ApiException;
import org.junit.jupiter.api.Test;
import java.util.UUID;
import static org.assertj.core.api.Assertions.*;

class DiscordSecretsTest {
    @Test void validatesOnlyOfficialExactEndpoint(){
        String valid=DiscordIntegrationTest.URL;
        assertThat(DiscordSecrets.validate(valid)).isEqualTo(valid);
        for(String invalid:new String[]{valid.replace("https:","http:"),valid.replace("discord.com","discord.com.evil"),
            valid.replace("discord.com","user@discord.com"),valid+"?wait=true",valid+"/messages/123",valid+"#secret",
            valid.replace("discord.com","discord.com:443"),valid.replace("/api/","/%61pi/"),"https://127.0.0.1/api/webhooks/123/abc"})
            assertThatThrownBy(()->DiscordSecrets.validate(invalid)).isInstanceOf(ApiException.class);
    }
    @Test void authenticatedEncryptionBindsPartyAndGeneration(){
        var secrets=new DiscordSecrets("AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA=");
        UUID generation=UUID.randomUUID();
        byte[] cipher=secrets.encrypt(DiscordIntegrationTest.URL,1,generation);
        assertThat(secrets.decrypt(cipher,1,generation)).isEqualTo(DiscordIntegrationTest.URL);
        assertThat(secrets.encrypt(DiscordIntegrationTest.URL,1,generation)).isNotEqualTo(cipher);
        assertThatThrownBy(()->secrets.decrypt(cipher,2,generation)).isInstanceOf(IllegalStateException.class);
        assertThatThrownBy(()->secrets.decrypt(cipher,1,UUID.randomUUID())).isInstanceOf(IllegalStateException.class);
        assertThat(new DiscordSecrets("").available()).isFalse();
        assertThat(new DiscordSecrets("invalid").available()).isFalse();
    }
}
