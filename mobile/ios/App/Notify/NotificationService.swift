import UserNotifications

/// iOS starts this when a message arrives, before it shows it, also while the app is closed. Until it is
/// done, or if it cannot read the message, there is only "New notification" (Localizable.strings).
final class NotificationService: UNNotificationServiceExtension {
    private var show: ((UNNotificationContent) -> Void)?
    private var content: UNNotificationContent?

    override func didReceive(_ request: UNNotificationRequest, withContentHandler show: @escaping (UNNotificationContent) -> Void) {
        guard let content = request.content.mutableCopy() as? UNMutableNotificationContent, let message = PushMessage(request.content.userInfo) else {
            return show(request.content)
        }
        content.title = message.title
        content.body = message.body
        content.userInfo = message.kept
        if let badge = message.badge { content.badge = NSNumber(value: badge) }

        self.show = show
        self.content = content
        let center = UNUserNotificationCenter.current()
        center.getDeliveredNotifications { shown in
            let done = shown.filter { each in
                let info = each.request.content.userInfo
                // What was sent after this message it knows nothing about
                guard let tag = info["tag"] as? String, let sent = info["sent"] as? Int, sent <= message.sent else { return false }
                // Of a channel only the newest stays. Apple sees to that itself (apns-collapse-id), then both have one identifier.
                if !tag.isEmpty, tag == message.tag { return each.request.identifier != request.identifier }
                return message.waiting.map { PushMessage.isDone(tag, begin: $0) } ?? false
            }
            center.removeDeliveredNotifications(withIdentifiers: done.map(\.request.identifier))
            // iOS ends the extension as soon as it has shown the message. Asking once more waits until they are gone.
            center.getDeliveredNotifications { _ in self.finish() }
        }
    }

    override func serviceExtensionTimeWillExpire() {
        finish()
    }

    private func finish() {
        DispatchQueue.main.async {
            if let content = self.content { self.show?(content) }
            self.show = nil
        }
    }
}
