package app.fulmio;

import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertFalse;
import static org.junit.Assert.assertThrows;
import static org.junit.Assert.assertTrue;

import java.math.BigInteger;
import java.nio.charset.StandardCharsets;
import java.security.AlgorithmParameters;
import java.security.GeneralSecurityException;
import java.security.KeyFactory;
import java.security.KeyPair;
import java.security.PrivateKey;
import java.security.interfaces.ECPublicKey;
import java.security.spec.ECGenParameterSpec;
import java.security.spec.ECParameterSpec;
import java.security.spec.ECPrivateKeySpec;
import java.util.Base64;
import java.util.List;
import org.junit.Test;

public class PushTest {

    private static final String SEALED =
        "DGv6ra1nlYgDCS1FRnbzlwAAEABBBP4z9KsN6nGRTbVYI_c7VJSPQTBtkgcy27mlmlMoZIIgDll6e3vCYLocInmYWAmS6TlzAC8wEqKK6PBru3jl7A_yl95bQpu6cVPTpK4Mqgkf1CXztLVBSt2Ks3oZwbuwXPXLWyouBWLVWGNWQexSgSxsj_Qulcy4a-fN";
    private static final byte[] POINT = read("BCVxsr7N_eNgVRqvHtD0zTZsEc6-VV-JvLexhqUzORcxaOzi6-AYWXvTBHm4bjyPjs7Vd8pZGH6SRpkNtoIAiw4");
    private static final byte[] SECRET = read("BTBZMqHH6r4Tts7J_aSIgg");

    private static byte[] read(String text) {
        return Base64.getUrlDecoder().decode(text);
    }

    private static PrivateKey key(String number) throws GeneralSecurityException {
        AlgorithmParameters curve = AlgorithmParameters.getInstance("EC");
        curve.init(new ECGenParameterSpec("secp256r1"));
        return KeyFactory.getInstance("EC").generatePrivate(new ECPrivateKeySpec(new BigInteger(1, read(number)), curve.getParameterSpec(ECParameterSpec.class)));
    }

    /** The example of RFC 8291, section 5. push_fcm_test.go seals the same one. */
    @Test
    public void opensWhatTheServerSeals() throws GeneralSecurityException {
        byte[] text = PushSeal.open(read(SEALED), key("q1dXpw3UpT5VOmu_cf_v6ih07Aems3njxI-JWgLcM94"), POINT, SECRET);
        assertEquals("When I grow up, I want to be a watermelon", new String(text, StandardCharsets.UTF_8));
    }

    @Test
    public void refusesWhatIsForSomebodyElseOrChanged() throws GeneralSecurityException {
        PrivateKey own = key("q1dXpw3UpT5VOmu_cf_v6ih07Aems3njxI-JWgLcM94");
        KeyPair other = PushSeal.newKeys();
        assertThrows(GeneralSecurityException.class, () -> PushSeal.open(read(SEALED), other.getPrivate(), PushSeal.pointOf((ECPublicKey) other.getPublic()), SECRET));
        byte[] changed = read(SEALED);
        changed[changed.length - 1] ^= 1;
        assertThrows(GeneralSecurityException.class, () -> PushSeal.open(changed, own, POINT, SECRET));
        assertThrows(GeneralSecurityException.class, () -> PushSeal.open(new byte[86], own, POINT, SECRET));
        assertThrows(GeneralSecurityException.class, () -> PushSeal.open(new byte[0], own, POINT, SECRET));
    }

    @Test
    public void writesEveryKeyInItsFullLength() throws GeneralSecurityException {
        // One in 128 has a coordinate that begins with a zero, BigInteger leaves it out
        for (int i = 0; i < 600; i++) {
            ECPublicKey key = (ECPublicKey) PushSeal.newKeys().getPublic();
            byte[] point = PushSeal.pointOf(key);
            assertEquals(65, point.length);
            assertEquals(4, point[0]);
            assertEquals(key.getW().getAffineX(), new BigInteger(1, java.util.Arrays.copyOfRange(point, 1, 33)));
            assertEquals(key.getW().getAffineY(), new BigInteger(1, java.util.Arrays.copyOfRange(point, 33, 65)));
        }
    }

    /** The same cases as in notices.test.ts */
    @Test
    public void closesOnlyWhatHasBeenRead() {
        List<String> waiting = List.of("crew-1234abcd", "crew-request-77");
        assertFalse(PushNotices.isDone("crew-1234abcd-0000", waiting));
        assertFalse(PushNotices.isDone("crew-request-77-1", waiting));
        assertTrue(PushNotices.isDone("crew-9999ffff-0000", waiting));
        assertTrue(PushNotices.isDone("crew-invitation-5", waiting));
        assertFalse(PushNotices.isDone("crew-voice-9999ffff", waiting));
        assertFalse(PushNotices.isDone("crew-accepted-5", waiting));
        assertFalse(PushNotices.isDone("weather-report", List.of()));
    }

    @Test
    public void sortsIntoWhatCanBeSilenced() {
        assertEquals("anrufe", PushNotices.channelOf("crew-voice-1", true));
        assertEquals("nachrichten", PushNotices.channelOf("crew-1", false));
        assertEquals("nachrichten", PushNotices.channelOf("report-about", false));
        assertEquals("dringend", PushNotices.channelOf("warn-WIND", true));
        assertEquals("berichte", PushNotices.channelOf("einzeln-1", false));
    }
}
