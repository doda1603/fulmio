import UIKit
import UserNotifications

/// This device at Apple's push service, and the messages on its screen while the app runs. Nothing of it
/// exists before somebody switches messages on, and nothing stays after switching them off.
/// Everything here runs on the main thread.
final class PushCenter: NSObject, UNUserNotificationCenterDelegate {
    static let shared = PushCenter()

    /// The page. Somebody may have opened the app by tapping on a message, then the address waits for it.
    weak var page: FulmioPlugin? {
        didSet {
            if let tapped { page?.opened(tapped) }
            tapped = nil
        }
    }
    private var tapped: String?
    private var asking: [(Result<[String: String], Error>) -> Void] = []

    /// False if the app was built without the right to receive messages, see FULMIO_PUSH in README.md.
    static let available = Bundle.main.object(forInfoDictionaryKey: "FulmioPush") as? String == "YES"

    private static let endpointKey = "push_endpoint"
    /// Goes with the app when somebody deletes it, the keychain would stay.
    private var endpoint: String? {
        get { UserDefaults.standard.string(forKey: Self.endpointKey) }
        set { UserDefaults.standard.set(newValue, forKey: Self.endpointKey) }
    }

    /// Has to be called before the app has finished starting, otherwise iOS does not say what was tapped.
    func start() {
        UNUserNotificationCenter.current().delegate = self
        // Apple may give out another address at any time, and wants to be asked at every start
        if Self.available, endpoint != nil { UIApplication.shared.registerForRemoteNotifications() }
    }

    // MARK: - Signing up

    /// What the server has to know, in the words of the browser. Nil while messages are off.
    var subscription: [String: String]? {
        guard let endpoint, let keys = PushKeys.load(), let own = try? keys.privateKey() else { return nil }
        return ["endpoint": endpoint, "p256dh": own.publicKey.x963Representation.base64url, "auth": keys.secret.base64url]
    }

    func subscribe(_ answer: @escaping (Result<[String: String], Error>) -> Void) {
        asking.append(answer)
        UIApplication.shared.registerForRemoteNotifications()
    }

    func registered(_ token: Data) {
        let new = "apns:\(Self.isSandbox ? "sandbox" : "production"):\(Bundle.main.bundleIdentifier ?? ""):\(token.map { String(format: "%02x", $0) }.joined())"
        let old = endpoint
        guard !asking.isEmpty || old != nil else { return }
        do {
            // Keys without an address are left over from an app that has been deleted
            if old == nil || PushKeys.load() == nil { try PushKeys.make().save() }
            endpoint = new
            if let subscription { return finish(.success(subscription)) }
            finish(.failure(PushSeal.Unreadable()))
        } catch {
            finish(.failure(error))
        }
        if let old, old != new { page?.pushChanged() }
    }

    func failed(_ error: Error) {
        finish(.failure(error))
    }

    private func finish(_ result: Result<[String: String], Error>) {
        let all = asking
        asking = []
        for answer in all { answer(result) }
    }

    /// From now on iOS itself refuses what comes for the app, also without a connection.
    func unsubscribe() {
        endpoint = nil
        PushKeys.delete()
        UIApplication.shared.unregisterForRemoteNotifications()
    }

    /// Apps that come straight from Xcode have another push service than those from the App Store. Which one
    /// stands in the profile, and only an app from the store has none.
    private static let isSandbox: Bool = {
        #if targetEnvironment(simulator)
        return true
        #else
        guard let url = Bundle.main.url(forResource: "embedded", withExtension: "mobileprovision"), let data = try? Data(contentsOf: url) else { return false }
        return PushCenter.isSandbox(profile: data)
        #endif
    }()

    static func isSandbox(profile: Data) -> Bool {
        String(decoding: profile, as: UTF8.self).range(of: "<key>aps-environment</key>\\s*<string>development</string>", options: .regularExpression) != nil
    }

    // MARK: - On the screen

    // Not in their async form: that answers from another thread, and iOS ends the app for it.

    /// iOS shows nothing by itself while the app is open.
    func userNotificationCenter(_ center: UNUserNotificationCenter, willPresent notification: UNNotification, withCompletionHandler done: @escaping (UNNotificationPresentationOptions) -> Void) {
        if let mark = notification.request.content.userInfo["test"] as? String { page?.arrived(mark) }
        done([.banner, .list, .sound, .badge])
    }

    func userNotificationCenter(_ center: UNUserNotificationCenter, didReceive response: UNNotificationResponse, withCompletionHandler done: @escaping () -> Void) {
        defer { done() }
        let info = response.notification.request.content.userInfo
        // The extension could not read it, for example because the iPhone had just been switched on
        guard response.actionIdentifier == UNNotificationDefaultActionIdentifier, let url = info["url"] as? String ?? PushMessage(info)?.url else { return }
        if let page { page.opened(url) } else { tapped = url }
    }

    func shown() async -> [(id: String, tag: String, at: Int)] {
        await UNUserNotificationCenter.current().deliveredNotifications().compactMap {
            // Also what the extension could not read: here the app can
            let info = $0.request.content.userInfo, kept = info["tag"] == nil ? PushMessage(info)?.kept ?? [:] : info
            guard let tag = kept["tag"] as? String, let sent = kept["sent"] as? Int else { return nil }
            return ($0.request.identifier, tag, sent)
        }
    }

    /// Only this very one: a newer message may have taken its place.
    func close(tag: String, at: Int) async {
        let same = await shown().filter { $0.tag == tag && $0.at == at }.map(\.id)
        UNUserNotificationCenter.current().removeDeliveredNotifications(withIdentifiers: same)
    }
}
