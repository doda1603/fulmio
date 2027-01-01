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
./install.sh --push   # the same with messages, only with a paid developer account
./install-android.sh  # on an Android device or in the running emulator
./release-ios.sh      # the signed version for the App Store, see below
./release-android.sh  # the signed version for Google Play, see below
./release-android-direct.sh  # the one people get from our own page, see below
node scripts/build.mjs --api http://localhost:8089/api     # for another server, only to test
FULMIO_API=http://localhost:8089/api ./install-android.sh  # the same, installed at once
```

The iPhone needs Xcode with an Apple ID signed in, and developer mode on the device. With a free Apple ID the app runs for seven days. For Android, Android Studio is enough.

Both scripts build the web app anew. Settings such as `VITE_API_URL` and `VITE_LEGAL_…` come from `frontend/.env`. The version stands only in `frontend/package.json`, the build number is worked out from it (10.29.0 → 102900).

The server has to know the apps (`backend/internal/api/origins.go`).

## The address of the server

An installed app keeps the addresses it was built with, on some phones for years. So the apps only name addresses that belong to us (`frontend/src/lib/addresses.ts`): `api.fulmio.de` for the API and `www.fulmio.de` for links to others. If the server moves one day, only the DNS record changes. The build asks this address and stops if Fulmio does not answer there or does not let the apps in.

To set it up at Render:

1. In the backend service under Settings > Custom Domains, add `api.fulmio.de`.
2. At the provider of the domain, add a CNAME record for `api` with the `onrender.com` address of the backend as its target. It replaces what a wildcard record says about that name. An A or AAAA record for `api` has to go.
3. Press "Verify" at Render. The certificate follows by itself, it can take a few minutes.
4. `curl https://api.fulmio.de/api/health` has to say `"status":"ok"`. From then on the scripts above build again without `FULMIO_API`.

Leave the `onrender.com` address of the backend switched on: the page on the web and the widgets use it. To move the page as well, set `VITE_API_URL=https://api.fulmio.de/api` for the frontend at Render and deploy it.

## A new version, and old ones

Stores update most phones by themselves, but not all. The server therefore names two versions for each store, in its environment (`backend/cmd/.env.example`), and the apps ask for them at the start and then at most once an hour (`frontend/src/lib/native/appVersion.ts`):

| | What people with an older version see |
|---|---|
| `APP_IOS_NEWEST`, `APP_ANDROID_NEWEST` | A bar at the top that leads to the store. "Later" hides it until the next version |
| `APP_IOS_OLDEST`, `APP_ANDROID_OLDEST` | Only the way to the store and to the page in the browser. In a call, or with something unsaved open, it waits until that is over |

`APP_IOS_STORE` and `APP_ANDROID_STORE` are the pages of the app in the stores, the apps open no other address.

1. Raise the version in `frontend/package.json`, build, and send the app to the stores.
2. Only once a store really has it, enter it there as `NEWEST`. Apple often takes longer than Google, that is why each has its own.
3. Raise `OLDEST` only if the server is about to change in a way that old apps cannot cope with, and only after `NEWEST` has been out for a while. The server ignores an `OLDEST` that is higher than `NEWEST`.

## Structure

- `capacitor.config.json`: identifier and name. `dist/` appears with the build and is not in Git.
- `PushService.java`, `PushDevice.java`, `PushNotices.java`, `PushSeal.java`: messages on Android, see below.
- `ios/App/Push/`, `ios/App/Notify/` and `ios/App/App/PushCenter.swift`: messages on iOS, see below.
- `ios/App/App/FulmioPlugin.swift` and `android/app/src/main/java/app/fulmio/FulmioPlugin.java`: what the page cannot do by itself. Their counterpart is `frontend/src/lib/native/`.
- `android/app/src/direct/` and `android/app/src/play/`: the two versions for Android. Only `direct` may update itself, `Updater.java` in `play` does nothing. Everything else is in `main`.
- `CallService.java`: tells Android that a call is running, otherwise the microphone goes silent in the background. On iOS, `UIBackgroundModes` with `audio` is enough.
- `PrivacyInfo.xcprivacy`: what the app collects. Has to match the privacy policy and the store entries, see `store-forms.md`.
- `store-forms.md`: the answers for the forms of Apple and Google.
- `android/licenses.gradle`: writes `frontend/public/licenses/apps.txt`, the native packages with their licenses, linked on `/lizenzen`. By hand: `./gradlew :app:licenses` in `android/`. It stops at a license it does not know.
- `ios/App/App/Probe/`: measures calls, only in the test app ("Test" on the right edge).
- Icons are drawn by `frontend/scripts/build-app-icon.mjs`.

## App Store

Needs the paid developer account, signed in under Xcode > Settings > Apple Accounts. Xcode signs and uploads with it, so there is no key to keep.

Once, before the first upload: register `app.fulmio` with "Push Notifications" at [developer.apple.com](https://developer.apple.com/account/resources/identifiers/list) under Identifiers, then create the app with this identifier in [App Store Connect](https://appstoreconnect.apple.com).

For every version:

1. Raise `version` in `frontend/package.json`. Apple takes every number only once, for TestFlight as well.
2. Run `./release-ios.sh`. It builds, signs for the store and then looks into the finished file: identifier, version, messages, the extension that opens them, and nothing left of the test app. Nothing is uploaded yet.
3. Run `./release-ios.sh --upload`. It does the same once more and sends the result to App Store Connect. After some minutes it appears there under TestFlight.
4. Try it on a real iPhone through TestFlight, then choose the build for the version in App Store Connect and hand it in.

As long as details of the operator (`VITE_LEGAL_…`) or the key for the map are missing in `frontend/.env`, the script marks the build for internal testers only. Apple then does not let it into the store, whatever somebody clicks.

The first run registers the extension `app.fulmio.notify` and a certificate for the store in the developer account, macOS may ask for the password of the Mac to sign.

## Google Play

Google signs what phones install with a key that only Google has. What we sign is the upload, so that nobody else can send a version. That upload key is made once:

```bash
./release-android.sh --new-key
```

It lies in `~/.fulmio/upload-key.p12`, outside of the project because that is public, and its password in the keychain under "Fulmio upload key". Keep a copy of both somewhere else than on this Mac. If the key is lost or somebody else gets hold of it, Play Console exchanges it (Play app signing > Request upload key reset), people keep their app.

For every version:

1. Raise `version` in `frontend/package.json`. Google takes every number only once.
2. Run `./release-android.sh`. It renews the list of licenses, checks the key, the address of the server and `google-services.json`, builds, and says where the `.aab` file lies.
3. Upload it in Play Console.

The first time, do **not** leave the app signing key to Google: under Play app signing choose "Change key" and hand over a copy of `~/.fulmio/app-key.p12`, the key of the app from our own page. Only then can people who have that one change over to the store without losing anything. Google allows this until the first version for everybody is out.

Without a key, `./gradlew bundlePlayRelease` in `android/` still works for everybody, the result is only unsigned.

## Android without a store

People open `https://www.fulmio.de/android`, download the app and install it, the page explains each step. From then on it updates itself:

1. `release-android-direct.sh --publish` puts the app and a note about it (version, size, hash) into a release on GitHub.
2. The server looks there every ten minutes (`APP_ANDROID_RELEASES`, `backend/internal/services/app_release.go`), takes over the new version once it is complete, and hands it out itself. Phones never talk to GitHub.
3. The app asks the server at the start and then at most once an hour, and offers the new version (`frontend/src/lib/native/selfUpdate.ts`).
4. Once `release-android-direct.sh --scanned` has released it, phones load it in the background and put it in place as soon as nobody uses the app: gone from the screen for five seconds, no call, nothing playing, nothing unsaved.

Why the fourth step: a file that Google has never seen makes Play Protect ask whether it may scan it, in front of whatever is on the screen (tried out in January 2027 with Android 17). Out of nowhere that would frighten people. So until then the app only offers the version and explains that question beforehand. Google says that it goes away once an app has been scanned. One scan was enough for a second device too (version 10.53.0, two emulators, January 2027), but that is not documented.

| | What people notice |
|---|---|
| First update | Fulmio explains the one switch "Allow from this source" and leads there |
| A version before `--scanned` | A bar, one tap, and the question of Play Protect |
| After that, Android 12 and later | Nothing |
| After that, Android 10 and 11 | A bar, and one tap to confirm. Android does not allow more there |

To set it up, once:

1. Make the key with `./release-android-direct.sh --new-key`. It lies in `~/.fulmio/app-key.p12`, its password in the keychain under "Fulmio app key". **Keep a copy of both somewhere else.** Phones only take updates signed with this key. If it is lost, nobody who has the app ever gets another one, and nobody can replace it.
2. From 2027 on, Android wants to know who an app comes from, also outside of the store. In the [Android Developer Console](https://developer.android.com/developer-verification/guides/android-developer-console), confirm who you are and register the package `app.fulmio` with the fingerprint that the script shows.
3. Give the server `APP_ANDROID_RELEASES=https://github.com/doda1603/fulmio/releases`.

For every version:

1. Raise `version` in `frontend/package.json`, commit and push.
2. `./release-android-direct.sh --publish`. Without `--publish` it only builds and checks.
3. Install it on an Android device, and when Play Protect asks, tap "Scan app". The emulator of Android Studio is enough, it needs an image with the Play Store.
   - If nobody asks, nothing has been scanned: Android gives the check 17 seconds and then installs without it. An emulator with one core is too slow for that, start it with `emulator -avd <name> -cores 4 -memory 4096 -gpu host` and let it settle for half a minute.
   - Afterwards install it once more. Now Play Protect must stay silent.
4. `./release-android-direct.sh --scanned`

Every release that counts as "latest" on GitHub has to contain `fulmio.apk` and `fulmio-android.json`, otherwise the server stays with the one before. `APP_DIRECT_OLDEST` demands an update, like `APP_ANDROID_OLDEST` for the store.

A version that turns out to be broken cannot be taken back, Android never goes back to an older one. Publish a new one with a higher number.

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

## Messages on iOS

They come straight from Apple's push service, without Firebase in the app. The server encrypts them for the iPhone. A small extension of the app (`Notify`) opens them before iOS shows them, until then or if that fails it says "New notification". iOS only lets apps with a paid developer account receive messages, so the build has a switch for it:

| `FULMIO_PUSH` | |
|---|---|
| `NO`, the default for the test app | Runs with any Apple ID. Without the extension, the app says that it has no messages |
| `YES`, the default for the App Store, and with `./install.sh --push` | Needs the paid account |

1. Join the Apple Developer Program. In Xcode under Settings > Apple Accounts the team then appears without "Personal Team".
2. At [developer.apple.com](https://developer.apple.com/account/resources/authkeys/list) under Keys, create a key for "Apple Push Notifications service (APNs)", for sandbox and production. The `.p8` file can only be downloaded once.
3. Give it to the server as `APNS_KEY`, in one line, with the ID of the key as `APNS_KEY_ID` and that of the team as `APNS_TEAM_ID`:

```bash
base64 -i AuthKey.p8 | tr -d '\n' | pbcopy
```

   The value begins with `LS0tLS1CRUdJTi`. Enter it in one place only: what stands in the `.env` file of the server wins over its environment. If the server cannot use the key, its log says so at the start ("push: no messages to the app for iOS").

4. Install the app with `./install.sh --push`, switch messages on under "Benachrichtigungen" and send a test message. It has to read "Meldungen kommen an". If it says "Neue Meldung", the extension did not run.

Things to know: Apple keeps only one message per app for an iPhone that is off, so the others are missing afterwards. And `simctl push` never starts the extension, in the simulator every message stays "New notification".

## Not there yet

- **Ringing.** A call arrives as a message. For more iOS needs PushKit and CallKit.
- **Links that open the app.** Invitations lead to the website.
- **Sharing the screen** from the app.

## Testing

`ios/test.sh` checks on the Mac how the iOS app reads messages, `./gradlew testPlayDebugUnitTest testDirectDebugUnitTest` in `android/` does the same for Android.

Simulator and emulator are enough for the interface, keyboard, sharing, location and being offline. Not for calls: the simulator keeps them running even without `UIBackgroundModes`, and both only send an artificial tone. The simulator would hand out the microphone of the Mac without asking, that is why the replacement in `TestViewController.swift` stays. Start the emulator with `-no-audio`.

In the simulator, `PAGE_SCRIPT` runs before the page, for example to sign in. The Android test app can be reached through the developer tools of Chrome (`chrome://inspect`).

On real devices:

1. Begin a call in Crew, lock the screen, let both sides talk for at least two minutes. On the iPhone, "Test" then says whether it held.
2. The same with another app in front, with headphones, with a phone call in between, and when changing between Wi-Fi and mobile data.
3. On Android, listen whether the sound comes from the loudspeaker or the earpiece.
