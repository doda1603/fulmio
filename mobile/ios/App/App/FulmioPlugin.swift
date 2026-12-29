import Capacitor
import CoreLocation
import UIKit
import UserNotifications

/// What the page cannot do by itself on iOS. The other side is `frontend/src/lib/native/bridge.ts`.
@objc(FulmioPlugin)
final class FulmioPlugin: CAPPlugin, CAPBridgedPlugin {
    let identifier = "FulmioPlugin"
    let jsName = "Fulmio"
    let pluginMethods: [CAPPluginMethod] = [
        CAPPluginMethod(name: "openFile", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "addToFile", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "share", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "keepAwake", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "locate", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "pushState", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "askForPush", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "pushSubscription", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "subscribePush", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "unsubscribePush", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "shownNotices", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "closeNotice", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "setBadge", returnType: CAPPluginReturnPromise)
    ]

    private let outgoing = OutgoingFiles()
    private let locator = Locator()

    override func load() {
        // Whatever was shared last time has long been read
        outgoing.clear()
        DispatchQueue.main.async { PushCenter.shared.page = self }
    }

    @objc func openFile(_ call: CAPPluginCall) {
        do {
            call.resolve(["id": try outgoing.open(name: call.getString("name") ?? "")])
        } catch {
            call.reject("Die Datei ließ sich nicht anlegen", nil, error)
        }
    }

    @objc func addToFile(_ call: CAPPluginCall) {
        guard let id = call.getString("id"), let text = call.getString("data"), let data = Data(base64Encoded: text) else {
            return call.reject("Das Stück der Datei ist unlesbar")
        }
        do {
            try outgoing.add(data, to: id)
            call.resolve()
        } catch {
            call.reject("Die Datei ließ sich nicht schreiben", nil, error)
        }
    }

    @objc func share(_ call: CAPPluginCall) {
        var items: [Any] = (call.getArray("files", String.self) ?? []).compactMap(outgoing.file)
        if let text = call.getString("text"), !text.isEmpty { items.append(text) }
        if let address = call.getString("url"), let url = URL(string: address) { items.append(url) }
        guard !items.isEmpty else { return call.reject("Es gibt nichts zu teilen") }
        DispatchQueue.main.async { [weak self] in
            guard let page = self?.bridge?.viewController else { return call.reject("Die App ist nicht zu sehen") }
            let menu = UIActivityViewController(activityItems: items, applicationActivities: nil)
            menu.setValue(call.getString("title"), forKey: "subject")
            menu.completionWithItemsHandler = { _, done, _, error in
                if let error { return call.reject("Das Teilen hat nicht geklappt", nil, error) }
                call.resolve(["shared": done])
            }
            // An iPad shows it as a bubble and wants to know where
            menu.popoverPresentationController?.sourceView = page.view
            menu.popoverPresentationController?.sourceRect = CGRect(x: page.view.bounds.midX, y: page.view.bounds.maxY - 60, width: 0, height: 0)
            page.present(menu, animated: true)
        }
    }

    @objc func keepAwake(_ call: CAPPluginCall) {
        let on = call.getBool("on") ?? false
        DispatchQueue.main.async {
            UIApplication.shared.isIdleTimerDisabled = on
            call.resolve()
        }
    }

    @objc func locate(_ call: CAPPluginCall) {
        let precise = call.getBool("precise") ?? false
        let timeout = (call.getDouble("timeout") ?? 30_000) / 1000
        let maximumAge = (call.getDouble("maximumAge") ?? 0) / 1000
        DispatchQueue.main.async { [weak self] in
            self?.locator.find(precise: precise, timeout: timeout, maximumAge: maximumAge) { result in
                switch result {
                case .success(let place):
                    call.resolve([
                        "latitude": place.coordinate.latitude,
                        "longitude": place.coordinate.longitude,
                        "accuracy": place.horizontalAccuracy,
                        "timestamp": place.timestamp.timeIntervalSince1970 * 1000
                    ])
                case .failure(let problem):
                    call.reject(problem.localizedDescription, problem.code)
                }
            }
        }
    }
}

/// Messages. The page finds them under the names of the browser, see `frontend/src/lib/native/push.ts`.
extension FulmioPlugin {
    /// Kept until the page listens, after a cold start that takes a moment.
    func opened(_ url: String) {
        notifyListeners("pushOpened", data: ["url": url], retainUntilConsumed: true)
    }

    func arrived(_ mark: String) {
        notifyListeners("pushArrived", data: ["mark": mark])
    }

    func pushChanged() {
        notifyListeners("pushChanged", data: [:])
    }

    private func answerState(_ call: CAPPluginCall) {
        UNUserNotificationCenter.current().getNotificationSettings { settings in
            let permission = switch settings.authorizationStatus {
            case .notDetermined: "default"
            case .denied: "denied"
            default: "granted"
            }
            call.resolve(["available": PushCenter.available, "permission": permission])
        }
    }

    @objc func pushState(_ call: CAPPluginCall) {
        answerState(call)
    }

    @objc func askForPush(_ call: CAPPluginCall) {
        UNUserNotificationCenter.current().requestAuthorization(options: [.alert, .sound, .badge]) { [weak self] _, _ in self?.answerState(call) }
    }

    @objc func pushSubscription(_ call: CAPPluginCall) {
        DispatchQueue.main.async {
            // Without anything the page would get undefined instead of an empty answer
            call.resolve(PushCenter.shared.subscription.map { ["subscription": $0] } ?? [:])
        }
    }

    @objc func subscribePush(_ call: CAPPluginCall) {
        guard PushCenter.available else { return call.reject("Diese App ist ohne Push gebaut") }
        DispatchQueue.main.async {
            PushCenter.shared.subscribe { result in
                switch result {
                case .success(let subscription): call.resolve(["subscription": subscription])
                case .failure(let error): call.reject("Apple antwortet nicht", nil, error)
                }
            }
        }
    }

    @objc func unsubscribePush(_ call: CAPPluginCall) {
        DispatchQueue.main.async {
            PushCenter.shared.unsubscribe()
            call.resolve()
        }
    }

    @objc func shownNotices(_ call: CAPPluginCall) {
        Task { call.resolve(["notices": await PushCenter.shared.shown().map { ["tag": $0.tag, "at": $0.at] }]) }
    }

    @objc func closeNotice(_ call: CAPPluginCall) {
        let tag = call.getString("tag") ?? "", at = call.getInt("at") ?? 0
        Task {
            await PushCenter.shared.close(tag: tag, at: at)
            call.resolve()
        }
    }

    @objc func setBadge(_ call: CAPPluginCall) {
        UNUserNotificationCenter.current().setBadgeCount(call.getInt("count") ?? 0) { error in
            if let error { call.reject("Die Zahl am Symbol ließ sich nicht setzen", nil, error) } else { call.resolve() }
        }
    }
}

/// Files on their way to another app. They lie in the folder iOS clears by itself, each in one of its
/// own, so that the name stays the one people know.
final class OutgoingFiles {
    private let folder = FileManager.default.temporaryDirectory.appendingPathComponent("teilen", isDirectory: true)
    private var files: [String: URL] = [:]
    private let lock = NSLock()

    func clear() {
        try? FileManager.default.removeItem(at: folder)
    }

    /// The name comes from the page, sometimes from somebody else: it must not lead anywhere.
    static func safeName(_ name: String) -> String {
        let clean = name.components(separatedBy: CharacterSet(charactersIn: "/\\:").union(.controlCharacters)).joined(separator: "_")
        let trimmed = clean.trimmingCharacters(in: CharacterSet(charactersIn: ". ").union(.whitespacesAndNewlines))
        return trimmed.isEmpty ? "Datei" : String(trimmed.suffix(120))
    }

    func open(name: String) throws -> String {
        let id = UUID().uuidString
        let place = folder.appendingPathComponent(id, isDirectory: true)
        try FileManager.default.createDirectory(at: place, withIntermediateDirectories: true)
        let url = place.appendingPathComponent(Self.safeName(name), isDirectory: false)
        try Data().write(to: url, options: .completeFileProtectionUnlessOpen)
        lock.withLock { files[id] = url }
        return id
    }

    func file(_ id: String) -> URL? {
        lock.withLock { files[id] }
    }

    func add(_ data: Data, to id: String) throws {
        guard let url = file(id) else { throw CocoaError(.fileNoSuchFile) }
        let handle = try FileHandle(forWritingTo: url)
        defer { try? handle.close() }
        try handle.seekToEnd()
        try handle.write(contentsOf: data)
    }
}

enum LocateProblem: LocalizedError {
    case denied, unavailable, timeout

    var code: String {
        switch self {
        case .denied: "DENIED"
        case .unavailable: "UNAVAILABLE"
        case .timeout: "TIMEOUT"
        }
    }

    var errorDescription: String? {
        switch self {
        case .denied: "Der Standort ist für Fulmio nicht freigegeben"
        case .unavailable: "Der Standort ist gerade nicht zu bestimmen"
        case .timeout: "Der Standort kam nicht rechtzeitig"
        }
    }
}

/// Finds out once where the iPhone is, after asking. Several questions at the same time share one answer.
final class Locator: NSObject, CLLocationManagerDelegate {
    typealias Answer = (Result<CLLocation, LocateProblem>) -> Void

    private let manager = CLLocationManager()
    private var waiting: [Answer] = []
    private var timer: Timer?
    private var timeout: TimeInterval = 30

    override init() {
        super.init()
        manager.delegate = self
    }

    func find(precise: Bool, timeout: TimeInterval, maximumAge: TimeInterval, answer: @escaping Answer) {
        if maximumAge > 0, let last = manager.location, -last.timestamp.timeIntervalSinceNow <= maximumAge { return answer(.success(last)) }
        waiting.append(answer)
        manager.desiredAccuracy = precise ? kCLLocationAccuracyBest : kCLLocationAccuracyKilometer
        self.timeout = timeout
        if waiting.count == 1 { go() }
    }

    private func go() {
        switch manager.authorizationStatus {
        case .notDetermined:
            // However long somebody thinks about it, the time only runs afterwards
            manager.requestWhenInUseAuthorization()
        case .denied, .restricted:
            finish(.failure(.denied))
        default:
            timer?.invalidate()
            timer = Timer.scheduledTimer(withTimeInterval: timeout, repeats: false) { [weak self] _ in self?.finish(.failure(.timeout)) }
            manager.requestLocation()
        }
    }

    private func finish(_ result: Result<CLLocation, LocateProblem>) {
        timer?.invalidate()
        timer = nil
        let all = waiting
        waiting = []
        for answer in all { answer(result) }
    }

    func locationManagerDidChangeAuthorization(_ manager: CLLocationManager) {
        // Also comes once at the start, before anybody has asked for anything
        if !waiting.isEmpty, manager.authorizationStatus != .notDetermined { go() }
    }

    func locationManager(_ manager: CLLocationManager, didUpdateLocations locations: [CLLocation]) {
        if let place = locations.last { finish(.success(place)) }
    }

    func locationManager(_ manager: CLLocationManager, didFailWithError error: Error) {
        // "Unknown" only means not yet, iOS goes on searching
        switch (error as? CLError)?.code {
        case .locationUnknown: break
        case .denied: finish(.failure(.denied))
        default: finish(.failure(.unavailable))
        }
    }
}
