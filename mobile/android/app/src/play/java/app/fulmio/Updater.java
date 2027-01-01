package app.fulmio;

import android.content.Context;
import android.content.Intent;
import com.getcapacitor.JSObject;
import java.io.IOException;

/** From Google Play: the store updates the app, and no app may do that by itself there. The other one is in src/direct. */
final class Updater {

    private Updater() {}

    static JSObject state(Context context) {
        return new JSObject().put("possible", false);
    }

    static Intent settings(Context context) {
        throw new UnsupportedOperationException();
    }

    static void load(Context context, Offer offer, Progress progress) throws IOException {
        throw new UnsupportedOperationException();
    }

    static void install(Context context, boolean later) throws IOException {
        throw new UnsupportedOperationException();
    }

    static void putOff(Context context) {}
}
