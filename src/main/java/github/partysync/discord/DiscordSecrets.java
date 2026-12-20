package github.partysync.discord;

import github.partysync.common.ApiException;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.http.HttpStatus;
import org.springframework.stereotype.Component;

import javax.crypto.Cipher;
import javax.crypto.spec.GCMParameterSpec;
import javax.crypto.spec.SecretKeySpec;
import java.nio.ByteBuffer;
import java.nio.charset.StandardCharsets;
import java.security.SecureRandom;
import java.util.Base64;
import java.util.UUID;
import java.util.regex.Pattern;

/** Incoming webhook credentials are write-only, encrypted and bound to the connection. */
@Component
public class DiscordSecrets {
    private static final Pattern WEBHOOK=Pattern.compile("https://discord\\.com/api/webhooks/[0-9]{17,20}/[A-Za-z0-9_-]{20,200}");
    private final byte[] key;
    @Value("${app.discord.public-origin:https://leoan.p-e.kr}")
    private String publicOrigin="https://leoan.p-e.kr";
    private final SecureRandom random=new SecureRandom();
    public DiscordSecrets(@Value("${app.discord.encryption-key:}") String encoded){
        byte[] decoded=null;
        try { if(!encoded.isBlank()) decoded=Base64.getDecoder().decode(encoded); }
        catch(IllegalArgumentException ignored) { /* Invalid configuration disables integration. */ }
        key=decoded!=null&&decoded.length==32?decoded:null;
    }
    public boolean available(){return key!=null&&validOrigin(publicOrigin);}
    static boolean validOrigin(String origin){
        try {
            var uri=java.net.URI.create(origin);
            return "https".equals(uri.getScheme())&&uri.getHost()!=null&&uri.getUserInfo()==null
                &&uri.getRawQuery()==null&&uri.getRawFragment()==null&&uri.getRawPath().isEmpty()
                &&(uri.getPort()==-1||(uri.getPort()>0&&uri.getPort()<=65535));
        }catch(RuntimeException ignored){return false;}
    }
    public static String validate(String url){
        if(url==null||!WEBHOOK.matcher(url.strip()).matches())
            throw new ApiException(HttpStatus.BAD_REQUEST,"DISCORD_INVALID_URL","Discord 공식 Incoming Webhook URL을 입력해 주세요.");
        return url.strip();
    }
    private byte[] aad(long group,UUID generation){
        return ByteBuffer.allocate(24).putLong(group).putLong(generation.getMostSignificantBits()).putLong(generation.getLeastSignificantBits()).array();
    }
    public byte[] encrypt(String url,long group,UUID generation){
        if(!available())throw new ApiException(HttpStatus.SERVICE_UNAVAILABLE,"DISCORD_UNAVAILABLE","Discord 연동이 서버에 설정되지 않았습니다.");
        try {
            byte[] iv=new byte[12];random.nextBytes(iv);
            Cipher cipher=Cipher.getInstance("AES/GCM/NoPadding");
            cipher.init(Cipher.ENCRYPT_MODE,new SecretKeySpec(key,"AES"),new GCMParameterSpec(128,iv));
            cipher.updateAAD(aad(group,generation));
            byte[] encrypted=cipher.doFinal(validate(url).getBytes(StandardCharsets.UTF_8));
            return ByteBuffer.allocate(iv.length+encrypted.length).put(iv).put(encrypted).array();
        } catch(ApiException e){throw e;}
        catch(Exception ignored){throw new IllegalStateException("Discord credential encryption failed");}
    }
    public String decrypt(byte[] ciphertext,long group,UUID generation){
        try {
            ByteBuffer bytes=ByteBuffer.wrap(ciphertext);
            byte[] iv=new byte[12],payload=new byte[bytes.remaining()-12];bytes.get(iv).get(payload);
            Cipher cipher=Cipher.getInstance("AES/GCM/NoPadding");
            cipher.init(Cipher.DECRYPT_MODE,new SecretKeySpec(key,"AES"),new GCMParameterSpec(128,iv));
            cipher.updateAAD(aad(group,generation));
            return validate(new String(cipher.doFinal(payload),StandardCharsets.UTF_8));
        } catch(Exception ignored){throw new IllegalStateException("Discord credential unavailable");}
    }
}
