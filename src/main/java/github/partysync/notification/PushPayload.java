package github.partysync.notification;

import java.util.Map;

/** Backward-compatible event metadata for device-local display aggregation. */
public final class PushPayload {
    private PushPayload() {}

    public static Map<String,String> of(String title, String body, String url, String tag,
            String event, Object groupId, Object partyName, Object accountId, Object memberId) {
        boolean multiple = event.equals("WEEKLY_CHECK") && url.equals("/");
        // Account memberships share a card across parties. Distinct guest identities
        // and accounts must never be combined on a shared browser.
        String scope = accountId != null ? "account:" + accountId : "guest:" + memberId;
        return Map.of("title", title, "body", body, "url", url, "tag", tag,
            "event", event, "group", multiple ? "multiple" : groupId.toString(),
            "party", multiple ? "여러 파티" : PushTitles.partyName(partyName), "scope", scope);
    }
}
