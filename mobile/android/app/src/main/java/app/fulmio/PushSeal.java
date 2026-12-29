package app.fulmio;

import java.math.BigInteger;
import java.security.AlgorithmParameters;
import java.security.GeneralSecurityException;
import java.security.KeyFactory;
import java.security.KeyPair;
import java.security.KeyPairGenerator;
import java.security.PrivateKey;
import java.security.interfaces.ECPublicKey;
import java.security.spec.ECGenParameterSpec;
import java.security.spec.ECParameterSpec;
import java.security.spec.ECPoint;
import java.security.spec.ECPublicKeySpec;
import java.util.Arrays;
import javax.crypto.Cipher;
import javax.crypto.KeyAgreement;
import javax.crypto.Mac;
import javax.crypto.spec.GCMParameterSpec;
import javax.crypto.spec.SecretKeySpec;

/**
 * Opens what the server has sealed for this device, so that Google carries the messages but cannot
 * read them. The encryption is the one of web push (RFC 8291), the other side is push_seal.go.
 */
final class PushSeal {

    private static final String CURVE = "secp256r1";
    private static final int SALT = 16;
    private static final int POINT = 65;
    /** Salt, size of a piece, length of the key, key of the sender */
    private static final int HEAD = SALT + 4 + 1 + POINT;

    private PushSeal() {}

    static KeyPair newKeys() throws GeneralSecurityException {
        KeyPairGenerator generator = KeyPairGenerator.getInstance("EC");
        generator.initialize(new ECGenParameterSpec(CURVE));
        return generator.generateKeyPair();
    }

    /** The public key as web push writes it: 4, then both coordinates. */
    static byte[] pointOf(ECPublicKey key) {
        byte[] point = new byte[POINT];
        point[0] = 4;
        put(key.getW().getAffineX(), point, 1);
        put(key.getW().getAffineY(), point, 33);
        return point;
    }

    /** 32 bytes, whatever BigInteger adds or leaves out in front. */
    private static void put(BigInteger number, byte[] to, int at) {
        byte[] raw = number.toByteArray();
        int length = Math.min(raw.length, 32);
        System.arraycopy(raw, raw.length - length, to, at + 32 - length, length);
    }

    static byte[] open(byte[] sealed, PrivateKey own, byte[] ownPoint, byte[] secret) throws GeneralSecurityException {
        if (sealed.length <= HEAD || sealed[SALT + 4] != POINT || sealed[HEAD - POINT] != 4) throw new GeneralSecurityException("Not a sealed message");
        byte[] salt = Arrays.copyOf(sealed, SALT);
        byte[] sender = Arrays.copyOfRange(sealed, HEAD - POINT, HEAD);

        KeyAgreement agreement = KeyAgreement.getInstance("ECDH");
        agreement.init(own);
        agreement.doPhase(KeyFactory.getInstance("EC").generatePublic(new ECPublicKeySpec(readPoint(sender), curve())), true);

        byte[] material = derive(secret, agreement.generateSecret(), join(ascii("WebPush: info\0"), ownPoint, sender), 32);
        byte[] key = derive(salt, material, ascii("Content-Encoding: aes128gcm\0"), 16);
        byte[] nonce = derive(salt, material, ascii("Content-Encoding: nonce\0"), 12);

        Cipher cipher = Cipher.getInstance("AES/GCM/NoPadding");
        cipher.init(Cipher.DECRYPT_MODE, new SecretKeySpec(key, "AES"), new GCMParameterSpec(128, nonce));
        byte[] text = cipher.doFinal(sealed, HEAD, sealed.length - HEAD);
        // Behind the text stands a 2, and zeros if somebody has filled it up
        int end = text.length - 1;
        while (end >= 0 && text[end] == 0) end--;
        if (end < 0 || text[end] != 2) throw new GeneralSecurityException("A message in several pieces");
        return Arrays.copyOf(text, end);
    }

    private static ECPoint readPoint(byte[] point) {
        return new ECPoint(new BigInteger(1, Arrays.copyOfRange(point, 1, 33)), new BigInteger(1, Arrays.copyOfRange(point, 33, POINT)));
    }

    private static ECParameterSpec curve() throws GeneralSecurityException {
        AlgorithmParameters parameters = AlgorithmParameters.getInstance("EC");
        parameters.init(new ECGenParameterSpec(CURVE));
        return parameters.getParameterSpec(ECParameterSpec.class);
    }

    /** HKDF with SHA-256. Nothing here needs more than its first block. */
    private static byte[] derive(byte[] salt, byte[] material, byte[] info, int length) throws GeneralSecurityException {
        return Arrays.copyOf(hmac(hmac(salt, material), join(info, new byte[] { 1 })), length);
    }

    private static byte[] hmac(byte[] key, byte[] text) throws GeneralSecurityException {
        Mac mac = Mac.getInstance("HmacSHA256");
        mac.init(new SecretKeySpec(key, "HmacSHA256"));
        return mac.doFinal(text);
    }

    private static byte[] ascii(String text) {
        return text.getBytes(java.nio.charset.StandardCharsets.US_ASCII);
    }

    private static byte[] join(byte[]... parts) {
        int length = 0;
        for (byte[] part : parts) length += part.length;
        byte[] all = new byte[length];
        int at = 0;
        for (byte[] part : parts) {
            System.arraycopy(part, 0, all, at, part.length);
            at += part.length;
        }
        return all;
    }
}
