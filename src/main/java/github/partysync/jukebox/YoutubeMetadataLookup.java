package github.partysync.jukebox;

import org.springframework.stereotype.Component;
import tools.jackson.databind.ObjectMapper;
import tools.jackson.databind.JsonNode;
import java.net.URI;
import java.net.URLEncoder;
import java.net.http.HttpClient;
import java.net.http.HttpRequest;
import java.net.http.HttpResponse;
import java.nio.charset.StandardCharsets;
import java.time.Duration;

/** Fetch optional public metadata; never connect to a caller-provided URL. */
@Component
public class YoutubeMetadataLookup {
 public record Metadata(String title,String channelName) {}
 private final ObjectMapper mapper;
 private final HttpClient client=HttpClient.newBuilder().connectTimeout(Duration.ofSeconds(2))
   .followRedirects(HttpClient.Redirect.NEVER).build();
 public YoutubeMetadataLookup(ObjectMapper mapper){this.mapper=mapper;}
 public Metadata lookup(String videoId) {
   String url="https://www.youtube.com/watch?v="+videoId;
   URI uri=URI.create("https://www.youtube.com/oembed?format=json&url="
     +URLEncoder.encode(url,StandardCharsets.UTF_8));
   try {
     var request=HttpRequest.newBuilder(uri).timeout(Duration.ofSeconds(3))
       .header("Accept","application/json").GET().build();
     var response=client.send(request,HttpResponse.BodyHandlers.ofString(StandardCharsets.UTF_8));
     if(response.statusCode()!=200||response.body().length()>32768)return null;
     JsonNode data=mapper.readTree(response.body());
     JsonNode titleNode=data.get("title");
     if(titleNode==null||!titleNode.isTextual()||titleNode.asText().isBlank())return null;
     String title=titleNode.asText().strip();
     if(title.length()>200)title=title.substring(0,200);
     JsonNode channel=data.get("author_name");
     String author=channel!=null&&channel.isTextual()?channel.asText().strip():"";
     if(author.length()>120)author=author.substring(0,120);
     return new Metadata(title,author);
   } catch(InterruptedException interrupted) {
     Thread.currentThread().interrupt();
     return null;
   } catch(Exception unavailable) {
     // Private/deleted videos, provider errors and network restrictions must not
     // prevent adding a validated YouTube link.
     return null;
   }
 }
}
