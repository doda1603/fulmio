package app.fulmio;

import android.content.Context;
import android.content.SharedPreferences;
import android.util.Log;
import com.getcapacitor.JSObject;
import com.google.android.gms.tasks.Task;
import com.google.firebase.FirebaseApp;
import com.google.firebase.installations.FirebaseInstallations;
import com.google.firebase.messaging.FirebaseMessaging;
import java.nio.charset.StandardCharsets;
import java.security.GeneralSecurityException;
import java.security.KeyFactory;
import java.security.KeyPair;
import java.security.PrivateKey;
import java.security.SecureRandom;
import java.security.interfaces.ECPublicKey;
import java.security.spec.PKCS8EncodedKeySpec;
import java.util.Base64;
import org.json.JSONException;
import org.json.JSONObject;

/**
 * This phone at Firebase Cloud Messaging, and the keys its messages are sealed with. Nothing of it
 * exists before somebody switches messages on, and nothing stays after switching them off.
 */
final class PushDevice {

    private static final String ID = "id", PRIVATE = "private", PUBLIC = "public", SECRET = "secret";

    private PushDevice() {}

    /** False if the app was built without google-services.json. */
    static boolean available(Context context) {
        return !FirebaseApp.getApps(context).isEmpty();
    }

    private static SharedPreferences store(Context context) {
        return context.getSharedPreferences("push", Context.MODE_PRIVATE);
    }

    /** What the server has to know, in the words of the browser. Null while messages are off. */
    static JSObject subscription(Context context) {
        SharedPreferences store = store(context);
        String id = store.getString(ID, null);
        if (id == null) return null;
        return new JSObject().put("endpoint", "fcm:" + id).put("p256dh", store.getString(PUBLIC, "")).put("auth", store.getString(SECRET, ""));
    }

    static Task<String> subscribe() {
        FirebaseMessaging messaging = FirebaseMessaging.getInstance();
        // From now on Firebase looks after the registration by itself at every start
        messaging.setAutoInitEnabled(true);
        return messaging.register().onSuccessTask((done) -> FirebaseInstallations.getInstance().getId());
    }

    /** Keeps the ID and makes the keys, unless there are some. */
    static void keep(Context context, String id) throws GeneralSecurityException {
        SharedPreferences store = store(context);
        SharedPreferences.Editor change = store.edit().putString(ID, id);
        if (!store.contains(PRIVATE)) {
            KeyPair keys = PushSeal.newKeys();
            byte[] secret = new byte[16];
            new SecureRandom().nextBytes(secret);
            Base64.Encoder encoder = Base64.getUrlEncoder().withoutPadding();
            change
                .putString(PRIVATE, encoder.encodeToString(keys.getPrivate().getEncoded()))
                .putString(PUBLIC, encoder.encodeToString(PushSeal.pointOf((ECPublicKey) keys.getPublic())))
                .putString(SECRET, encoder.encodeToString(secret));
        }
        change.apply();
    }

    /** Without the keys whatever still arrives stays unreadable, also when Google cannot be reached. */
    static Task<Void> unsubscribe(Context context) {
        store(context).edit().clear().apply();
        FirebaseMessaging messaging = FirebaseMessaging.getInstance();
        messaging.setAutoInitEnabled(false);
        // And the ID itself, so that whoever signs in here next gets another one
        return messaging.unregister().continueWithTask((done) -> FirebaseInstallations.getInstance().delete());
    }

    /** Firebase has given the phone another ID. True if messages are on and the server has to learn of it. */
    static boolean renew(Context context, String id) {
        String before = store(context).getString(ID, null);
        if (before == null || before.equals(id)) return false;
        store(context).edit().putString(ID, id).apply();
        return true;
    }

    /** The message the server has written, null if it is not for whoever uses the phone now. */
    static JSONObject open(Context context, String sealed) {
        SharedPreferences store = store(context);
        if (sealed == null || !store.contains(PRIVATE)) return null;
        try {
            Base64.Decoder decoder = Base64.getUrlDecoder();
            PrivateKey own = KeyFactory.getInstance("EC").generatePrivate(new PKCS8EncodedKeySpec(decoder.decode(store.getString(PRIVATE, ""))));
            byte[] text = PushSeal.open(decoder.decode(sealed), own, decoder.decode(store.getString(PUBLIC, "")), decoder.decode(store.getString(SECRET, "")));
            return new JSONObject(new String(text, StandardCharsets.UTF_8));
        } catch (GeneralSecurityException | IllegalArgumentException | JSONException problem) {
            // Sealed for the keys from before, or not by the server
            Log.w("Fulmio", "A message that cannot be read", problem);
            return null;
        }
    }
}
