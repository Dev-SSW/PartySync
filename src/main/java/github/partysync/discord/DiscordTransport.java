package github.partysync.discord;

import org.springframework.stereotype.Component;
import tools.jackson.databind.ObjectMapper;
import java.net.URI;
import java.net.http.*;
import java.time.Duration;
import java.util.List;
import java.util.Map;
import java.util.concurrent.TimeUnit;

/** Only the exact Discord HTTPS endpoint can be contacted. No redirect or exception/body logging. */
@Component
public class DiscordTransport {
    private final HttpClient client=HttpClient.newBuilder().connectTimeout(Duration.ofSeconds(4))
        .followRedirects(HttpClient.Redirect.NEVER).build();
    private final ObjectMapper json;
    public DiscordTransport(ObjectMapper json){this.json=json;}
    public record Result(int status,String messageId,long retrySeconds,boolean global){
        static Result unknown(){return new Result(0,null,0,false);}
    }
    static Map<String,Object> payload(Map<String,Object> embed){
        return Map.of("embeds",List.of(embed),"allowed_mentions",Map.of("parse",List.of(),"users",List.of(),"roles",List.of(),"replied_user",false));
    }
    public Result send(String webhook,String messageId,Map<String,Object> embed){
        try {
            String url=DiscordSecrets.validate(webhook);
            if(messageId!=null&&!messageId.matches("[0-9]{17,20}"))return Result.unknown();
            var request=HttpRequest.newBuilder(URI.create(url+(messageId==null?"?wait=true":"/messages/"+messageId)))
                .timeout(Duration.ofSeconds(10)).header("Content-Type","application/json")
                .method(messageId==null?"POST":"PATCH",HttpRequest.BodyPublishers.ofString(json.writeValueAsString(payload(embed))))
                .build();
            var future=client.sendAsync(request,HttpResponse.BodyHandlers.ofString());
            HttpResponse<String> response;
            try {response=future.get(12,TimeUnit.SECONDS);}
            finally {if(!future.isDone())future.cancel(true);}
            int status=response.statusCode();
            if(status==429){
                double seconds=1;boolean global=response.headers().firstValue("X-RateLimit-Global").map("true"::equalsIgnoreCase).orElse(false);
                try {var body=json.readTree(response.body());seconds=Math.max(seconds,body.path("retry_after").asDouble(1));global=global||body.path("global").asBoolean(false);}catch(Exception ignored){}
                try {seconds=Math.max(seconds,Double.parseDouble(response.headers().firstValue("Retry-After").orElse("1")));}catch(NumberFormatException ignored){}
                // Very long/invalid limits are treated as terminal rather than retrying too early.
                long delay=Double.isFinite(seconds)&&seconds<=86400?(long)Math.ceil(seconds):86401;
                return new Result(status,null,delay,global);
            }
            if(status>=200&&status<300){
                if(messageId!=null)return new Result(status,messageId,0,false);
                String id=json.readTree(response.body()).path("id").asText("");
                return new Result(status,id.matches("[0-9]{17,20}")?id:null,0,false);
            }
            return new Result(status,null,0,false);
        }catch(InterruptedException ignored){Thread.currentThread().interrupt();return Result.unknown();}
        catch(Exception ignored){return Result.unknown();}
    }
}
