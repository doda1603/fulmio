package app.fulmio;

import androidx.annotation.NonNull;
import com.getcapacitor.JSObject;
import com.google.firebase.messaging.FirebaseMessagingService;
import com.google.firebase.messaging.RemoteMessage;
import org.json.JSONObject;

/** Firebase calls this when a message arrives, also while the app is closed. */
public class PushService extends FirebaseMessagingService {

    @Override
    public void onMessageReceived(@NonNull RemoteMessage message) {
        JSONObject text = PushDevice.open(this, message.getData().get("m"));
        if (text != null) PushNotices.show(this, text, message.getSentTime(), message.getOriginalPriority() == RemoteMessage.PRIORITY_HIGH);
    }

    @Override
    public void onRegistered(@NonNull String installation) {
        if (PushDevice.renew(this, installation)) FulmioPlugin.tell("pushChanged", new JSObject());
    }
}
