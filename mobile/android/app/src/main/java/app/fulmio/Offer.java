package app.fulmio;

import java.net.URI;

/** A newer version as the server describes it. Only what makes sense gets this far. */
record Offer(String url, long size, String sha256) {
    /** Ours has about 5 MB. Nobody should fill a phone through this. */
    static final long MAX_BYTES = 80L << 20;

    /** `local`: in the test app the server may run on the Mac. */
    static Offer of(String url, long size, String sha256, boolean local) {
        URI address;
        try {
            address = URI.create(url == null ? "" : url);
        } catch (IllegalArgumentException problem) {
            throw new IllegalArgumentException("address");
        }
        boolean safe = "https".equals(address.getScheme()) || (local && "http".equals(address.getScheme()) && ("localhost".equals(address.getHost()) || "10.0.2.2".equals(address.getHost())));
        if (!safe || address.getHost() == null || address.getUserInfo() != null) throw new IllegalArgumentException("address");
        if (size <= 0 || size > MAX_BYTES) throw new IllegalArgumentException("size");
        if (sha256 == null || !sha256.matches("[0-9a-f]{64}")) throw new IllegalArgumentException("sha256");
        return new Offer(url, size, sha256);
    }
}
