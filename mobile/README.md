# Fulmio for iOS and Android

The web app from `frontend/`, built into the package, with Capacitor 9 as its shell. It starts without a network, loads nothing from the website and only talks to the API. Calls in Crew go on while the screen is off.

| | iOS | Android |
|---|---|---|
| From | iOS 16.4 | Android 10, WebView 140 (otherwise `zu-alt.html` appears) |
| Identifier | `app.fulmio` | `app.fulmio` |
| Test app "Fulmio Test" | `app.fulmio.test` | `app.fulmio.test` |

If you build a version of your own, choose your own identifiers.

## Build and install

```bash
./install.sh          # on the iPhone connected to the Mac by cable
./install-android.sh  # on an Android device or in the running emulator
node scripts/build.mjs --api http://localhost:8089/api  # for another server, only to test
```

The iPhone needs Xcode with an Apple ID signed in, and developer mode on the device. With a free Apple ID the app runs for seven days. For Android, Android Studio is enough.

Both scripts build the web app anew. Settings such as `VITE_API_URL` and `VITE_LEGAL_…` come from `frontend/.env`. The version stands only in `frontend/package.json`, the build number is worked out from it (10.29.0 → 102900).

The server has to know the apps (`backend/internal/api/origins.go`).

## Structure

- `capacitor.config.json`: identifier and name. `dist/` appears with the build and is not in Git.
- `PushService.java`, `PushDevice.java`, `PushNotices.java`, `PushSeal.java`: messages on Android, see below.
- `ios/App/App/FulmioPlugin.swift` and `android/app/src/main/java/app/fulmio/FulmioPlugin.java`: what the page cannot do by itself. Their counterpart is `frontend/src/lib/native/`.
- `CallService.java`: tells Android that a call is running, otherwise the microphone goes silent in the background. On iOS, `UIBackgroundModes` with `audio` is enough.
- `PrivacyInfo.xcprivacy`: what the app collects. Has to match the privacy policy and the App Store entry.
- `ios/App/App/Probe/`: measures calls, only in the test app ("Test" on the right edge).
- Icons are drawn by `frontend/scripts/build-app-icon.mjs`.

## Messages on Android

They come through Firebase Cloud Messaging. The server encrypts them for the phone, Google only carries them. Without the steps below the app builds and runs all the same, it then says that it has no messages.

1. Create a project at [console.firebase.google.com](https://console.firebase.google.com), without Google Analytics.
2. Add two Android apps to it, `app.fulmio` and `app.fulmio.test`. The build fails if one of them is missing. Then download `google-services.json` and put it into `android/app/`. It is not in Git.
3. In the [Google Cloud console](https://console.cloud.google.com/iam-admin/serviceaccounts) of the same project, create a service account with the role "Firebase Cloud Messaging API Admin" and nothing else, and a key for it as JSON.
4. Give the key to the server as `FCM_SERVICE_ACCOUNT`, in one line:

```bash
base64 -i key.json | tr -d '\n' | pbcopy
```

Then switch messages on in the app under "Benachrichtigungen" and send a test message there. Google learns about a phone only at that moment, and forgets it when somebody switches them off or signs out.

In the settings of Android, people can silence calls, messages, warnings and reports separately (`channelOf` in `PushNotices.java`). Never change the names of these channels: Android would take them for new ones, and what somebody has silenced would ring again.

## Not there yet

- **Messages on iOS.** Needs a paid developer account (APNs). The app says so under "Benachrichtigungen".
- **Ringing.** A call arrives as a message, on Android too. For more iOS needs PushKit and CallKit.
- **Links that open the app.** Invitations lead to the website.
- **Sharing the screen** from the app.

## Testing

Simulator and emulator are enough for the interface, keyboard, sharing, location and being offline. Not for calls: the simulator keeps them running even without `UIBackgroundModes`, and both only send an artificial tone. The simulator would hand out the microphone of the Mac without asking, that is why the replacement in `TestViewController.swift` stays. Start the emulator with `-no-audio`.

In the simulator, `PAGE_SCRIPT` runs before the page, for example to sign in. The Android test app can be reached through the developer tools of Chrome (`chrome://inspect`).

On real devices:

1. Begin a call in Crew, lock the screen, let both sides talk for at least two minutes. On the iPhone, "Test" then says whether it held.
2. The same with another app in front, with headphones, with a phone call in between, and when changing between Wi-Fi and mobile data.
3. On Android, listen whether the sound comes from the loudspeaker or the earpiece.
