package app.fulmio;

import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertThrows;

import java.nio.charset.StandardCharsets;
import org.junit.Test;

public class UpdaterTest {

    private static final String HASH = "ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad";

    @Test
    public void hashesAsTheServerWritesThem() {
        assertEquals(HASH, Updater.hex(Updater.sha256().digest("abc".getBytes(StandardCharsets.US_ASCII))));
    }

    @Test
    public void onlyTakesWhatMakesSense() {
        String url = "https://api.fulmio.de/api/app/android/fulmio.apk";
        assertEquals(url, Offer.of(url, 5_000_000, HASH, false).url());
        for (String wrong : new String[] { null, "", "http://api.fulmio.de/a.apk", "file:///sdcard/a.apk", "https://", "https://a@b.example/a.apk", "https://a b", "http://localhost:8089/a.apk" }) {
            assertThrows(wrong, IllegalArgumentException.class, () -> Offer.of(wrong, 5_000_000, HASH, false));
        }
        assertThrows(IllegalArgumentException.class, () -> Offer.of(url, 0, HASH, false));
        assertThrows(IllegalArgumentException.class, () -> Offer.of(url, Offer.MAX_BYTES + 1, HASH, false));
        assertThrows(IllegalArgumentException.class, () -> Offer.of(url, 5_000_000, HASH.toUpperCase(java.util.Locale.ROOT), false));
        assertThrows(IllegalArgumentException.class, () -> Offer.of(url, 5_000_000, null, false));
    }

    @Test
    public void theTestAppMayAskTheMac() {
        assertEquals(1, Offer.of("http://10.0.2.2:18089/a.apk", 1, HASH, true).size());
        assertThrows(IllegalArgumentException.class, () -> Offer.of("http://example.org/a.apk", 1, HASH, true));
    }
}
