package app.fulmio;

import android.app.NotificationChannel;
import android.app.NotificationManager;
import android.app.PendingIntent;
import android.content.BroadcastReceiver;
import android.content.Context;
import android.content.Intent;
import android.content.SharedPreferences;
import android.content.pm.PackageInfo;
import android.content.pm.PackageInstaller;
import android.content.pm.PackageManager;
import android.content.pm.Signature;
import android.media.AudioManager;
import android.net.Uri;
import android.os.Build;
import android.provider.Settings;
import android.util.Log;
import androidx.core.app.NotificationCompat;
import com.getcapacitor.JSObject;
import java.io.File;
import java.io.FileInputStream;
import java.io.FileOutputStream;
import java.io.IOException;
import java.io.InputStream;
import java.io.OutputStream;
import java.net.HttpURLConnection;
import java.net.URL;
import java.security.MessageDigest;
import java.security.NoSuchAlgorithmException;
import java.util.Arrays;
import java.util.HashSet;
import java.util.Set;
import java.util.concurrent.TimeUnit;

/**
 * Updates the app without a store, for people who got it from our own page. Once somebody has allowed Fulmio to install,
 * Android 12 and later ask nothing any more. When it happens is decided by the page: lib/native/selfUpdate.ts.
 *
 * Whatever a server hands out here, Android only accepts a file signed with the same key as the app that is installed.
 */
final class Updater {

    private static final String TAG = "Fulmio", ANSWER = "app.fulmio.UPDATE_ANSWER", LATER = "later";
    private static final String KEPT = "update", SESSION = "session", TELL = "tell";
    private static final String CHANNEL = "updates";
    private static final int NOTICE = 4;

    private Updater() {}

    private static SharedPreferences kept(Context context) {
        return context.getSharedPreferences(KEPT, Context.MODE_PRIVATE);
    }

    private static PackageInstaller installer(Context context) {
        return context.getPackageManager().getPackageInstaller();
    }

    /** `quiet`: after somebody has allowed it once, no more questions. Before Android 12 each update is confirmed. */
    static JSObject state(Context context) {
        return new JSObject()
            .put("possible", true)
            .put("allowed", context.getPackageManager().canRequestPackageInstalls())
            .put("quiet", Build.VERSION.SDK_INT >= Build.VERSION_CODES.S);
    }

    /** The one switch, for Fulmio alone. */
    static Intent settings(Context context) {
        return new Intent(Settings.ACTION_MANAGE_UNKNOWN_APP_SOURCES, Uri.parse("package:" + context.getPackageName()));
    }

    private static File place(Context context) {
        return new File(new File(context.getCacheDir(), "update"), "fulmio.apk");
    }

    /** Blocks until the new version lies here and has been checked. */
    static synchronized void load(Context context, Offer offer, Progress progress) throws IOException {
        File file = place(context);
        if (file.length() == offer.size() && offer.sha256().equals(hashOf(file))) {
            check(context, file);
            progress.at(100);
            return;
        }
        File folder = file.getParentFile(), part = new File(folder, "part");
        if (!folder.isDirectory() && !folder.mkdirs()) throw new IOException("no folder");
        file.delete();

        HttpURLConnection connection = (HttpURLConnection) new URL(offer.url()).openConnection();
        connection.setConnectTimeout(30_000);
        connection.setReadTimeout(60_000);
        // The server hands it out itself, nobody should send us anywhere else
        connection.setInstanceFollowRedirects(false);
        connection.setUseCaches(false);
        try {
            if (connection.getResponseCode() != HttpURLConnection.HTTP_OK) throw new IOException("HTTP " + connection.getResponseCode());
            MessageDigest digest = sha256();
            long there = 0;
            int told = -1;
            try (InputStream in = connection.getInputStream(); OutputStream out = new FileOutputStream(part)) {
                byte[] buffer = new byte[64 << 10];
                for (int read; (read = in.read(buffer)) >= 0; ) {
                    there += read;
                    if (there > offer.size()) throw new IOException("too long");
                    digest.update(buffer, 0, read);
                    out.write(buffer, 0, read);
                    int percent = (int) ((there * 100) / offer.size());
                    if (percent != told) progress.at(told = percent);
                }
            }
            if (there != offer.size() || !offer.sha256().equals(hex(digest.digest()))) throw new IOException("damaged");
            if (!part.renameTo(file)) throw new IOException("not kept");
            check(context, file);
        } finally {
            part.delete();
            connection.disconnect();
        }
    }

    /** Android checks all of this as well, but only says "failed" in the end. */
    private static void check(Context context, File file) throws IOException {
        PackageManager packages = context.getPackageManager();
        try {
            PackageInfo next = packages.getPackageArchiveInfo(file.getPath(), PackageManager.GET_SIGNING_CERTIFICATES);
            PackageInfo own = packages.getPackageInfo(context.getPackageName(), PackageManager.GET_SIGNING_CERTIFICATES);
            String problem = next == null
                ? "not an app"
                : !context.getPackageName().equals(next.packageName)
                    ? "another app"
                    : next.getLongVersionCode() <= own.getLongVersionCode()
                        ? "not newer"
                        : !signers(next).equals(signers(own)) ? "signed by somebody else" : null;
            if (problem == null) return;
            file.delete();
            throw new IOException(problem);
        } catch (PackageManager.NameNotFoundException impossible) {
            throw new IOException(impossible);
        }
    }

    private static Set<Signature> signers(PackageInfo app) {
        return app.signingInfo == null ? Set.of() : new HashSet<>(Arrays.asList(app.signingInfo.getApkContentsSigners()));
    }

    /**
     * Hands the file to Android, which ends the app. With `later` only if nobody uses it: gone from the screen for some
     * seconds, and nothing playing. The page has made sure that there is no call and nothing unsaved.
     */
    static void install(Context context, boolean later) throws IOException {
        putOff(context);
        File file = place(context);
        PackageInstaller installer = installer(context);
        PackageInstaller.SessionParams wanted = new PackageInstaller.SessionParams(PackageInstaller.SessionParams.MODE_FULL_INSTALL);
        wanted.setAppPackageName(context.getPackageName());
        wanted.setSize(file.length());
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S) wanted.setRequireUserAction(PackageInstaller.SessionParams.USER_ACTION_NOT_REQUIRED);
        int id = installer.createSession(wanted);
        try (PackageInstaller.Session session = installer.openSession(id)) {
            try (InputStream in = new FileInputStream(file); OutputStream out = session.openWrite("fulmio", 0, file.length())) {
                byte[] buffer = new byte[64 << 10];
                for (int read; (read = in.read(buffer)) >= 0; ) out.write(buffer, 0, read);
                session.fsync(out);
            }
            // Written down before: a moment later the app may be gone
            kept(context).edit().putInt(SESSION, id).putBoolean(TELL, !later).commit();
            Intent answer = new Intent(context, Answer.class).setAction(ANSWER).putExtra(LATER, later);
            int flags = PendingIntent.FLAG_UPDATE_CURRENT | (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S ? PendingIntent.FLAG_MUTABLE : 0);
            PendingIntent told = PendingIntent.getBroadcast(context, id, answer, flags);
            if (later) {
                // Whoever only looks something up elsewhere is back in no time. Longer than this it cannot wait: after about ten
                // seconds in the background Android puts the app to sleep. Its own way of waiting for a good moment
                // (InstallConstraints) is only for apps that have installed themselves before, and may take hours.
                Thread.sleep(5_000);
                if (FulmioPlugin.onScreen() || context.getSystemService(AudioManager.class).isMusicActive()) {
                    putOff(context);
                    return;
                }
            }
            session.commit(told.getIntentSender());
        } catch (InterruptedException ended) {
            abandon(context, id);
        } catch (IOException | RuntimeException problem) {
            abandon(context, id);
            throw problem;
        }
    }

    /** Somebody is back before it happened. The page decides anew when they leave. */
    static void putOff(Context context) {
        int id = kept(context).getInt(SESSION, -1);
        if (id < 0) return;
        kept(context).edit().remove(SESSION).apply();
        abandon(context, id);
    }

    private static void abandon(Context context, int id) {
        try {
            installer(context).abandonSession(id);
        } catch (RuntimeException gone) {
            // Done already, or never begun
        }
    }

    static MessageDigest sha256() {
        try {
            return MessageDigest.getInstance("SHA-256");
        } catch (NoSuchAlgorithmException impossible) {
            throw new IllegalStateException(impossible);
        }
    }

    private static String hashOf(File file) throws IOException {
        MessageDigest digest = sha256();
        try (InputStream in = new FileInputStream(file)) {
            byte[] buffer = new byte[64 << 10];
            for (int read; (read = in.read(buffer)) >= 0; ) digest.update(buffer, 0, read);
        }
        return hex(digest.digest());
    }

    static String hex(byte[] bytes) {
        StringBuilder text = new StringBuilder(bytes.length * 2);
        for (byte each : bytes) text.append(Character.forDigit((each >> 4) & 15, 16)).append(Character.forDigit(each & 15, 16));
        return text.toString();
    }

    /** What Android says to an update. If it worked, the app that asked is gone by then. */
    public static class Answer extends BroadcastReceiver {

        @Override
        public void onReceive(Context context, Intent intent) {
            if (!ANSWER.equals(intent.getAction())) return;
            int status = intent.getIntExtra(PackageInstaller.EXTRA_STATUS, PackageInstaller.STATUS_FAILURE);
            // One that was taken back counts as failed for Android, for us it is not news
            boolean own = intent.getIntExtra(PackageInstaller.EXTRA_SESSION_ID, -1) == kept(context).getInt(SESSION, -2);
            if (status == PackageInstaller.STATUS_SUCCESS || !own) return;
            boolean later = intent.getBooleanExtra(LATER, false);
            Intent question = Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU
                ? intent.getParcelableExtra(Intent.EXTRA_INTENT, Intent.class)
                : intent.getParcelableExtra(Intent.EXTRA_INTENT);
            if (status == PackageInstaller.STATUS_PENDING_USER_ACTION && !later && question != null) {
                // Before Android 12, or if the maker of the phone wants to ask all the same
                context.startActivity(question.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK));
                return;
            }
            Log.w(TAG, "Update: " + status + " " + intent.getStringExtra(PackageInstaller.EXTRA_STATUS_MESSAGE));
            putOff(context);
            FulmioPlugin.tell("updateFailed", new JSObject().put("cancelled", status == PackageInstaller.STATUS_FAILURE_ABORTED).put("later", later));
        }
    }

    /** The new version is in place. Android does not let an app open itself then, a message leads back. */
    public static class Done extends BroadcastReceiver {

        @Override
        public void onReceive(Context context, Intent intent) {
            if (!Intent.ACTION_MY_PACKAGE_REPLACED.equals(intent.getAction())) return;
            boolean tell = kept(context).getBoolean(TELL, false);
            kept(context).edit().clear().apply();
            place(context).delete();
            NotificationManager notices = context.getSystemService(NotificationManager.class);
            if (!tell || !notices.areNotificationsEnabled()) return;
            notices.createNotificationChannel(new NotificationChannel(CHANNEL, context.getString(R.string.update_channel), NotificationManager.IMPORTANCE_HIGH));
            Intent open = new Intent(context, MainActivity.class).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
            notices.notify(
                NOTICE,
                new NotificationCompat.Builder(context, CHANNEL)
                    .setSmallIcon(R.drawable.ic_bolt)
                    .setColor(context.getColor(R.color.notice))
                    .setContentTitle(context.getString(R.string.update_title))
                    .setContentText(context.getString(R.string.update_text))
                    .setContentIntent(PendingIntent.getActivity(context, 1, open, PendingIntent.FLAG_IMMUTABLE))
                    .setAutoCancel(true)
                    .setTimeoutAfter(TimeUnit.HOURS.toMillis(1))
                    .build()
            );
        }
    }
}
