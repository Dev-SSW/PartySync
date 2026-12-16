package github.partysync.notification;

/** Consistent, single-line Web Push titles showing the source party and event. */
public final class PushTitles {
    private static final int MAX_PARTY_LENGTH = 16;

    private PushTitles() {}

    public static String party(Object rawName, String event) {
        return partyName(rawName) + " · " + event;
    }

    public static String partyName(Object rawName) {
        String party = rawName == null ? "" :
            rawName.toString().replaceAll("[\\p{Cntrl}\\p{Zl}\\p{Zp}]", " ").trim()
                .replaceAll(" +", " ");
        if (party.isEmpty()) party = "파티";
        if (party.codePointCount(0,party.length()) > MAX_PARTY_LENGTH) {
            party = party.substring(0,party.offsetByCodePoints(0,MAX_PARTY_LENGTH-1)) + "…";
        }
        return party;
    }
}
