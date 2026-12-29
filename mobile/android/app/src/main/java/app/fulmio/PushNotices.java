package app.fulmio;

import android.app.Notification;
import android.app.NotificationChannel;
import android.app.NotificationManager;
import android.app.PendingIntent;
import android.content.Context;
import android.content.Intent;
import android.os.Handler;
import android.os.Looper;
import android.service.notification.StatusBarNotification;
import androidx.core.app.NotificationCompat;
import com.getcapacitor.JSArray;
import com.getcapacitor.JSObject;
import java.util.ArrayList;
import java.util.List;
import org.json.JSONArray;
import org.json.JSONObject;

/**
 * The messages on the screen of the phone. In the browser the service worker does this, by the same
 * rules: frontend/src/lib/pwa/pushWorker.ts and notices.ts.
 */
final class PushNotices {

    /** Tapped on a message. What to show stands in URL. */
    static final String OPEN = "app.fulmio.OPEN", URL = "url";

    /** All have this number, the tag tells them apart. CallService has 1. */
    private static final int ID = 2;

    /**
     * The bundle around several of them. Without one of our own Android makes one, and tapping on that
     * only starts the app and takes all messages away.
     */
    private static final int BUNDLE = 3;
    private static final String GROUP = "fulmio";

    private PushNotices() {}

    private static NotificationManager manager(Context context) {
        return context.getSystemService(NotificationManager.class);
    }

    /** What the settings of Android list, there everybody can silence them one by one. */
    static String channelOf(String tag, boolean urgent) {
        if (tag.startsWith("crew-voice-")) return "anrufe";
        if (tag.startsWith("crew-") || tag.startsWith("report-")) return "nachrichten";
        return urgent ? "dringend" : "berichte";
    }

    private static void prepare(Context context, String channel) {
        int name = switch (channel) {
            case "anrufe" -> R.string.push_calls;
            case "nachrichten" -> R.string.push_messages;
            case "dringend" -> R.string.push_urgent;
            default -> R.string.push_reports;
        };
        int importance = channel.equals("berichte") ? NotificationManager.IMPORTANCE_DEFAULT : NotificationManager.IMPORTANCE_HIGH;
        // If it is there already only its name changes, everything else belongs to the person
        manager(context).createNotificationChannel(new NotificationChannel(channel, context.getString(name), importance));
    }

    /** `sent`: when the server sent it. Firebase does not promise to deliver in that order. */
    static void show(Context context, JSONObject message, long sent, boolean urgent) {
        JSONArray waiting = message.optJSONArray("waiting");
        if (waiting != null) {
            List<String> tags = new ArrayList<>();
            for (int i = 0; i < waiting.length(); i++) tags.add(waiting.optString(i));
            for (StatusBarNotification shown : shown(context)) {
                // What came after this message was sent it knows nothing about
                if (shown.getNotification().when <= sent && isDone(shown.getTag(), tags)) manager(context).cancel(shown.getTag(), ID);
            }
        }

        String tag = message.optString("tag");
        if (tag.isEmpty()) tag = "einzeln-" + sent;
        for (StatusBarNotification shown : shown(context)) if (tag.equals(shown.getTag()) && shown.getNotification().when > sent) return;

        String channel = channelOf(tag, urgent);
        prepare(context, channel);
        String body = message.optString("body");
        Notification notice = begin(context, channel, tag, message.optString(URL))
            .setContentTitle(message.optString("title", "Fulmio"))
            .setContentText(body)
            .setStyle(new NotificationCompat.BigTextStyle().bigText(body))
            .setCategory(channel.equals("anrufe") ? NotificationCompat.CATEGORY_CALL : channel.equals("nachrichten") ? NotificationCompat.CATEGORY_MESSAGE : null)
            .setWhen(sent)
            .setShowWhen(true)
            .setAutoCancel(true)
            .build();
        manager(context).notify(tag, ID, notice);
        bundle(context, channel, tag);

        JSONObject data = message.optJSONObject("data");
        String mark = data == null ? "" : data.optString("test");
        if (!mark.isEmpty()) FulmioPlugin.tell("pushArrived", new JSObject().put("mark", mark));
    }

    private static NotificationCompat.Builder begin(Context context, String channel, String tag, String url) {
        Intent open = new Intent(context, MainActivity.class)
            .setAction(OPEN)
            // Otherwise all messages would share one address, that of the last
            .setIdentifier(tag)
            .putExtra(URL, url)
            .addFlags(Intent.FLAG_ACTIVITY_NEW_TASK | Intent.FLAG_ACTIVITY_SINGLE_TOP);
        return new NotificationCompat.Builder(context, channel)
            .setSmallIcon(R.drawable.ic_bolt)
            .setColor(context.getColor(R.color.notice))
            .setContentIntent(PendingIntent.getActivity(context, 0, open, PendingIntent.FLAG_IMMUTABLE | PendingIntent.FLAG_UPDATE_CURRENT))
            .setGroup(GROUP)
            // The bundle itself makes no sound
            .setGroupAlertBehavior(NotificationCompat.GROUP_ALERT_CHILDREN);
    }

    /** `newest` may not be in the list yet. */
    private static void bundle(Context context, String channel, String newest) {
        boolean several = false, onlyCrew = newest.startsWith("crew-");
        for (StatusBarNotification each : shown(context)) {
            several |= !each.getTag().equals(newest);
            onlyCrew &= each.getTag().startsWith("crew-");
        }
        // It stays when somebody taps on it: what is read goes by itself, a warning should not go with it
        if (several) manager(context).notify(BUNDLE, begin(context, channel, GROUP, onlyCrew ? "/crew" : "/").setContentTitle("Fulmio").setGroupSummary(true).build());
    }

    /** Read on another device meanwhile, see isDone in notices.ts. `begin`: how the tags still waiting begin. */
    static boolean isDone(String tag, List<String> begin) {
        if (!tag.startsWith("crew-") || tag.startsWith("crew-accepted-") || tag.startsWith("crew-voice-")) return false;
        for (String each : begin) if (tag.startsWith(each)) return false;
        return true;
    }

    private static List<StatusBarNotification> shown(Context context) {
        List<StatusBarNotification> own = new ArrayList<>();
        for (StatusBarNotification each : manager(context).getActiveNotifications()) if (each.getId() == ID && each.getTag() != null) own.add(each);
        return own;
    }

    static JSArray list(Context context) {
        JSArray list = new JSArray();
        for (StatusBarNotification each : shown(context)) list.put(new JSObject().put("tag", each.getTag()).put("at", each.getNotification().when));
        return list;
    }

    /** Only this very one: a newer message may have taken its place. */
    static void close(Context context, String tag, long at) {
        for (StatusBarNotification each : shown(context)) if (each.getTag().equals(tag) && each.getNotification().when == at) manager(context).cancel(tag, ID);
        // Empty it would stay behind. A moment later, until then Android still lists what has just been closed.
        new Handler(Looper.getMainLooper()).postDelayed(() -> {
            if (shown(context).isEmpty()) manager(context).cancel(BUNDLE);
        }, 500);
    }
}
