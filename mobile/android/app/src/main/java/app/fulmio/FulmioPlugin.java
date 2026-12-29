package app.fulmio;

import android.app.Activity;
import android.app.PendingIntent;
import android.content.BroadcastReceiver;
import android.content.ClipData;
import android.content.Context;
import android.content.Intent;
import android.net.Uri;
import android.os.Build;
import android.util.Base64;
import androidx.activity.result.ActivityResult;
import androidx.core.content.ContextCompat;
import androidx.core.content.FileProvider;
import com.getcapacitor.JSArray;
import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.ActivityCallback;
import com.getcapacitor.annotation.CapacitorPlugin;
import java.io.File;
import java.io.FileOutputStream;
import java.io.IOException;
import java.util.ArrayList;
import java.util.Map;
import java.util.UUID;
import java.util.concurrent.ConcurrentHashMap;
import org.json.JSONException;

/** What the page cannot do by itself on Android. The other side is frontend/src/lib/native/bridge.ts. */
@CapacitorPlugin(name = "Fulmio")
public class FulmioPlugin extends Plugin {

    /** The menu does not say whether somebody has chosen something, only this does */
    private static volatile boolean chosen;

    private final Map<String, File> files = new ConcurrentHashMap<>();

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
}
