import Foundation

/// A message as the server has written it (`NotificationPayload` in `push_notifier.go`), and what is
/// kept with it on the screen: by that the app finds it again.
struct PushMessage {
    let title: String
    let body: String
    let url: String
    let tag: String
    /// Number at the icon of the app from now on, nil leaves it alone
    let badge: Int?
    /// How the tags still worth showing begin, nil if the server did not say
    let waiting: [String]?
    /// Comes back to the page with a test message
    let test: String?
    /// When the server sent it, in milliseconds. Apple does not promise to deliver in that order.
    let sent: Int

    /// Nil if it is not for whoever uses the device now.
    init?(_ info: [AnyHashable: Any], keys: PushKeys? = .load()) {
        guard let keys, let text = info["m"] as? String, let sealed = Data(base64url: text),
              let own = try? keys.privateKey(), let opened = try? PushSeal.open(sealed, own: own, secret: keys.secret),
              let message = try? JSONSerialization.jsonObject(with: opened) as? [String: Any] else { return nil }
        title = message["title"] as? String ?? "Fulmio"
        body = message["body"] as? String ?? ""
        url = message["url"] as? String ?? "/"
        tag = message["tag"] as? String ?? ""
        badge = message["app_badge"] as? Int
        waiting = message["waiting"] as? [String]
        test = (message["data"] as? [String: Any])?["test"] as? String
        sent = info["t"] as? Int ?? 0
    }

    var kept: [String: Any] {
        var info: [String: Any] = ["url": url, "tag": tag, "sent": sent]
        if let test { info["test"] = test }
        return info
    }

    /// Read on another device meanwhile, see `isDone` in `notices.ts`. `begin`: how the tags still waiting begin.
    static func isDone(_ tag: String, begin: [String]) -> Bool {
        guard tag.hasPrefix("crew-"), !tag.hasPrefix("crew-accepted-"), !tag.hasPrefix("crew-voice-") else { return false }
        return !begin.contains { tag.hasPrefix($0) }
    }
}
