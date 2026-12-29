# SuperWetter for macOS

A native widget (WidgetKit) in small, medium and large. It shows the default place of a Fulmio account and asks `GET /api/widget` every 30 minutes.

## What you need

- Xcode with an Apple ID signed in, a free one is enough
- An Apple Development certificate: Xcode > Settings > Apple Accounts > Team > Manage Certificates > + > Apple Development

If `codesign` says "unable to build chain to self-signed root", Apple's intermediate certificate G3 is missing: load [AppleWWDRCAG3.cer](https://www.apple.com/certificateauthority/AppleWWDRCAG3.cer) and add it to the keychain.

## Build and install

```bash
./build.sh
```

The script reads the team ID from the certificate, builds the app, puts it into `~/Applications` and opens it. Paste the Scriptable script from Fulmio into its window, the token alone works too. Creating a new script makes the old one on the iPhone invalid.

Then right-click the desktop, choose "Edit Widgets" and add the widget of SuperWetter.

A click on the widget opens the page in the installed web app, otherwise in the default browser. Web apps of Chromium browsers below `~/Applications` are recognized. SuperWetter starts invisibly for that and quits right away.

`chronod` writes "purging instead because we shouldn't cache it" into the log even when everything works. Whether the widget is there, only the gallery shows.

## Structure

- `WidgetCore/`: Swift package with logic and views, used by app and widget
- `SuperWetter/`: small app to enter the token
- `SuperWetterWidget/`: the widget extension
- `Config/`: Info.plist and entitlements

The token lies in `~/Library/Application Support/SuperWetter/widget-token`. The widget runs in the sandbox and may read that folder through an exception in `Config/Widget.entitlements`. An app group would be the usual way, but it depends on the Apple account.

The address of the server stands in `WidgetCore/Sources/WidgetCore/WeatherLoader.swift`.

## Tests and preview

```bash
cd WidgetCore && swift test
```

```bash
cd WidgetCore && swift run widget-preview ../build/preview
```

The second command draws all sizes and states as PNG, without signing and without the widget service. If `xcode-select` still points to the Command Line Tools, set `export DEVELOPER_DIR=/Applications/Xcode.app/Contents/Developer` first.
