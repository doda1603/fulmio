package app.fulmio;

import android.Manifest;
import android.app.Activity;
import android.app.NotificationManager;
import android.app.PendingIntent;
import android.content.BroadcastReceiver;
import android.content.ClipData;
import android.content.Context;
import android.content.Intent;
import android.content.pm.ApplicationInfo;
import android.net.Uri;
import android.os.Build;
import android.util.Base64;
import androidx.activity.result.ActivityResult;
import androidx.core.content.ContextCompat;
import androidx.core.content.FileProvider;
import com.getcapacitor.JSArray;
import com.getcapacitor.JSObject;
import com.getcapacitor.PermissionState;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.ActivityCallback;
import com.getcapacitor.annotation.CapacitorPlugin;
import com.getcapacitor.annotation.Permission;
import com.getcapacitor.annotation.PermissionCallback;
import java.io.File;
import java.io.FileOutputStream;
import java.io.IOException;
import java.security.GeneralSecurityException;
import java.util.ArrayList;
import java.util.Map;
import java.util.UUID;
import java.util.concurrent.ConcurrentHashMap;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import org.json.JSONException;

/** What the page cannot do by itself on Android. The other side is frontend/src/lib/native/bridge.ts. */
@CapacitorPlugin(name = "Fulmio", permissions = @Permission(alias = FulmioPlugin.NOTICES, strings = { Manifest.permission.POST_NOTIFICATIONS }))
public class FulmioPlugin extends Plugin {

    static final String NOTICES = "notices";

    /** The page, as long as there is one: messages also arrive without it */
    private static volatile FulmioPlugin page;

    /** The menu does not say whether somebody has chosen something, only this does */
    private static volatile boolean chosen;

    private static volatile boolean onScreen;

    static boolean onScreen() {
        return onScreen;
    }

    private final Map<String, File> files = new ConcurrentHashMap<>();

    /** One after the other, and never on the thread of the page */
    private final ExecutorService updates = Executors.newSingleThreadExecutor();

    public static class ShareReceiver extends BroadcastReceiver {

        @Override
        public void onReceive(Context context, Intent intent) {
            chosen = true;
        }
    }

    @Override
    public void load() {
        // Whatever was shared last time has long been read
        delete(folder());
        page = this;
    }

    @Override
    protected void handleOnStart() {
        onScreen = true;
    }

    @Override
    protected void handleOnStop() {
        onScreen = false;
    }

    @Override
    protected void handleOnDestroy() {
        updates.shutdownNow();
        if (page == this) page = null;
    }

    static void tell(String event, JSObject data) {
        FulmioPlugin to = page;
        if (to != null) to.notifyListeners(event, data);
    }

    /** Also called with what the app was started by. */
    @Override
    protected void handleOnNewIntent(Intent intent) {
        if (!PushNotices.OPEN.equals(intent.getAction())) return;
        String url = intent.getStringExtra(PushNotices.URL);
        // Android starts the app with the same once more when somebody comes back to it days later
        boolean again = (intent.getFlags() & Intent.FLAG_ACTIVITY_LAUNCHED_FROM_HISTORY) != 0;
        intent.setAction(Intent.ACTION_MAIN).removeExtra(PushNotices.URL);
        // Kept until the page listens, after a cold start that takes a moment
        if (url != null && !again) notifyListeners("pushOpened", new JSObject().put("url", url), true);
    }

    private File folder() {
        return new File(getContext().getCacheDir(), "teilen");
    }

    private static void delete(File file) {
        File[] inside = file.listFiles();
        if (inside != null) for (File each : inside) delete(each);
        file.delete();
    }

    /** The name comes from the page, sometimes from somebody else: it must not lead anywhere. */
    static String safeName(String name) {
        String clean = name == null ? "" : name.replaceAll("[/\\\\:\\p{Cntrl}]", "_").replaceAll("^[. ]+|[. ]+$", "");
        if (clean.isEmpty()) return "Datei";
        return clean.length() > 120 ? clean.substring(clean.length() - 120) : clean;
    }

    @PluginMethod
    public void openFile(PluginCall call) {
        String id = UUID.randomUUID().toString();
        File place = new File(folder(), id);
        File file = new File(place, safeName(call.getString("name")));
        try {
            if (!place.mkdirs() || !file.createNewFile()) throw new IOException("not created");
        } catch (IOException problem) {
            call.reject("Die Datei ließ sich nicht anlegen", problem);
            return;
        }
        files.put(id, file);
        call.resolve(new JSObject().put("id", id));
    }

    @PluginMethod
    public void addToFile(PluginCall call) {
        File file = files.get(call.getString("id", ""));
        if (file == null) {
            call.reject("Diese Datei gibt es nicht");
            return;
        }
        try (FileOutputStream out = new FileOutputStream(file, true)) {
            out.write(Base64.decode(call.getString("data", ""), Base64.DEFAULT));
            call.resolve();
        } catch (IOException | IllegalArgumentException problem) {
            call.reject("Die Datei ließ sich nicht schreiben", problem);
        }
    }

    @PluginMethod
    public void share(PluginCall call) {
        ArrayList<Uri> sent = new ArrayList<>();
        try {
            for (Object id : call.getArray("files", new JSArray()).toList()) {
                File file = files.get(String.valueOf(id));
                if (file != null) sent.add(FileProvider.getUriForFile(getContext(), getContext().getPackageName() + ".fileprovider", file));
            }
        } catch (JSONException problem) {
            call.reject("Die Dateien sind unlesbar", problem);
            return;
        }
        String title = call.getString("title");
        String text = call.getString("text", "");
        String url = call.getString("url", "");
        String words = text.isEmpty() ? url : url.isEmpty() ? text : text + "\n" + url;
        if (sent.isEmpty() && words.isEmpty()) {
            call.reject("Es gibt nichts zu teilen");
            return;
        }

        Intent intent = new Intent(sent.size() > 1 ? Intent.ACTION_SEND_MULTIPLE : Intent.ACTION_SEND);
        if (!words.isEmpty()) intent.putExtra(Intent.EXTRA_TEXT, words);
        if (title != null) intent.putExtra(Intent.EXTRA_SUBJECT, title).putExtra(Intent.EXTRA_TITLE, title);
        if (sent.isEmpty()) {
            intent.setType("text/plain");
        } else {
            String type = getContext().getContentResolver().getType(sent.get(0));
            intent.setType(type == null ? "application/octet-stream" : type);
            if (sent.size() > 1) intent.putParcelableArrayListExtra(Intent.EXTRA_STREAM, sent);
            else intent.putExtra(Intent.EXTRA_STREAM, sent.get(0));
            // The menu shows a preview, for that it needs the permission as well
            ClipData clip = ClipData.newRawUri(null, sent.get(0));
            for (Uri uri : sent.subList(1, sent.size())) clip.addItem(new ClipData.Item(uri));
            intent.setClipData(clip);
            intent.addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION);
        }
        chosen = false;
        int flags = PendingIntent.FLAG_UPDATE_CURRENT | (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S ? PendingIntent.FLAG_MUTABLE : 0);
        PendingIntent told = PendingIntent.getBroadcast(getContext(), 0, new Intent(getContext(), ShareReceiver.class), flags);
        startActivityForResult(call, Intent.createChooser(intent, title, told.getIntentSender()), "shareDone");
    }

    @ActivityCallback
    private void shareDone(PluginCall call, ActivityResult result) {
        if (call == null) return;
        call.resolve(new JSObject().put("shared", chosen || result.getResultCode() == Activity.RESULT_OK));
    }

    @PluginMethod
    public void setTalking(PluginCall call) {
        Intent service = new Intent(getContext(), CallService.class);
        try {
            if (Boolean.TRUE.equals(call.getBoolean("on", false))) ContextCompat.startForegroundService(getContext(), service);
            else getContext().stopService(service);
            call.resolve();
        } catch (IllegalStateException | SecurityException problem) {
            call.reject("Das Gespräch läuft nur weiter, solange Fulmio zu sehen ist", problem);
        }
    }

    private JSObject pushNow() {
        String permission;
        if (getContext().getSystemService(NotificationManager.class).areNotificationsEnabled()) permission = "granted";
        // Before Android 13 nobody has to ask, only somebody who has forbidden it in the settings can allow it there
        else if (Build.VERSION.SDK_INT < Build.VERSION_CODES.TIRAMISU || getPermissionState(NOTICES) == PermissionState.DENIED) permission = "denied";
        // Allowed as such, but switched off in the settings
        else permission = getPermissionState(NOTICES) == PermissionState.GRANTED ? "denied" : "default";
        return new JSObject().put("available", PushDevice.available(getContext())).put("permission", permission);
    }

    @PluginMethod
    public void pushState(PluginCall call) {
        call.resolve(pushNow());
    }

    @PluginMethod
    public void askForPush(PluginCall call) {
        if ("default".equals(pushNow().getString("permission"))) requestPermissionForAlias(NOTICES, call, "answered");
        else call.resolve(pushNow());
    }

    @PermissionCallback
    private void answered(PluginCall call) {
        call.resolve(pushNow());
    }

    private void resolveSubscription(PluginCall call) {
        JSObject answer = new JSObject();
        JSObject subscription = PushDevice.subscription(getContext());
        if (subscription != null) answer.put("subscription", subscription);
        call.resolve(answer);
    }

    @PluginMethod
    public void pushSubscription(PluginCall call) {
        resolveSubscription(call);
    }

    @PluginMethod
    public void subscribePush(PluginCall call) {
        if (!PushDevice.available(getContext())) {
            call.reject("Diese App ist ohne Push gebaut");
            return;
        }
        PushDevice.subscribe()
            .addOnSuccessListener((id) -> {
                try {
                    PushDevice.keep(getContext(), id);
                    resolveSubscription(call);
                } catch (GeneralSecurityException problem) {
                    call.reject("Die Schlüssel ließen sich nicht anlegen", problem);
                }
            })
            .addOnFailureListener((problem) -> call.reject("Google antwortet nicht", problem));
    }

    @PluginMethod
    public void unsubscribePush(PluginCall call) {
        if (!PushDevice.available(getContext())) call.resolve();
        else PushDevice.unsubscribe(getContext()).addOnCompleteListener((done) -> call.resolve());
    }

    @PluginMethod
    public void shownNotices(PluginCall call) {
        call.resolve(new JSObject().put("notices", PushNotices.list(getContext())));
    }

    @PluginMethod
    public void updateState(PluginCall call) {
        call.resolve(Updater.state(getContext()));
    }

    /** Leads to the one switch in the settings and comes back with what has been chosen. */
    @PluginMethod
    public void allowUpdates(PluginCall call) {
        startActivityForResult(call, Updater.settings(getContext()), "updatesAllowed");
    }

    @ActivityCallback
    private void updatesAllowed(PluginCall call, ActivityResult result) {
        if (call != null) call.resolve(Updater.state(getContext()));
    }

    @PluginMethod
    public void loadUpdate(PluginCall call) {
        boolean testing = (getContext().getApplicationInfo().flags & ApplicationInfo.FLAG_DEBUGGABLE) != 0;
        Offer offer;
        try {
            // Not getLong: it only knows numbers that do not fit into an int
            offer = Offer.of(call.getString("url"), call.getInt("size", 0), call.getString("sha256"), testing);
        } catch (IllegalArgumentException problem) {
            call.reject("Diese Angaben zum Update ergeben keinen Sinn", problem);
            return;
        }
        updates.execute(() -> {
            try {
                Updater.load(getContext(), offer, (percent) -> notifyListeners("updateLoading", new JSObject().put("percent", percent)));
                call.resolve();
            } catch (IOException | RuntimeException problem) {
                call.reject("Das Update ließ sich nicht laden", problem);
            }
        });
    }

    /** With `later` it waits until nobody uses the app. Otherwise the app ends with this. */
    @PluginMethod
    public void installUpdate(PluginCall call) {
        updates.execute(() -> {
            try {
                Updater.install(getContext(), Boolean.TRUE.equals(call.getBoolean("later", false)));
                call.resolve();
            } catch (IOException | RuntimeException problem) {
                call.reject("Das Update ließ sich nicht installieren", problem);
            }
        });
    }

    @PluginMethod
    public void putOffUpdate(PluginCall call) {
        updates.execute(() -> {
            Updater.putOff(getContext());
            call.resolve();
        });
    }

    @PluginMethod
    public void closeNotice(PluginCall call) {
        PushNotices.close(getContext(), call.getString("tag", ""), call.getLong("at", 0L));
        call.resolve();
    }
}
