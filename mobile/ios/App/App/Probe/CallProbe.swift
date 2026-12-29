#if DEBUG
import AVFAudio
import Combine
import UIKit
import WebKit

/// Watches a conversation of Crew from the side of the app: what the page counts (probe.js), when the
/// app leaves the screen, when the iPhone is locked, and when iOS takes the sound away.
@MainActor
final class CallProbe: NSObject, ObservableObject {
    static let shared = CallProbe()

    @Published private(set) var beats: [Beat] = []
    @Published private(set) var absences: [Absence] = []
    private var lines: [(at: Date, text: String)] = []

    /// Second attempt, if the background mode alone does not do: the app holds a session of its own.
    @Published var holdsSession = UserDefaults.standard.bool(forKey: "holdsSession") {
        didSet {
            UserDefaults.standard.set(holdsSession, forKey: "holdsSession")
            note(holdsSession ? "Variante B eingeschaltet" : "Variante A eingeschaltet")
            holdSession(holdsSession && inCall)
        }
    }

    private var lastTick = Date()
    private var inCall = false
    /// Six hours, more than any test
    private let most = 6 * 3600

    var latest: Beat? { beats.last }

    override private init() {
        super.init()
        let center = NotificationCenter.default
        let watch = { (name: Notification.Name, handler: @escaping @MainActor (Notification) -> Void) in
            _ = center.addObserver(forName: name, object: nil, queue: .main) { note in MainActor.assumeIsolated { handler(note) } }
        }
        watch(UIApplication.didEnterBackgroundNotification) { [weak self] _ in self?.left() }
        watch(UIApplication.willEnterForegroundNotification) { [weak self] _ in self?.returned() }
        // Only with a passcode, about ten seconds after locking
        watch(UIApplication.protectedDataWillBecomeUnavailableNotification) { [weak self] _ in self?.locked() }
        watch(AVAudioSession.interruptionNotification) { [weak self] note in
            let raw = note.userInfo?[AVAudioSessionInterruptionTypeKey] as? UInt
            self?.note(raw == AVAudioSession.InterruptionType.began.rawValue ? "iOS unterbricht den Ton" : "iOS gibt den Ton wieder frei")
        }
        watch(AVAudioSession.mediaServicesWereResetNotification) { [weak self] _ in self?.note("iOS hat den Ton neu gestartet") }

        let timer = Timer(timeInterval: 1, repeats: true) { [weak self] _ in MainActor.assumeIsolated { self?.tick() } }
        RunLoop.main.add(timer, forMode: .common)
        note("App gestartet")
    }

    func note(_ text: String) {
        lines.append((Date(), text))
    }

    func clear() {
        beats = []
        absences = []
        lines = []
        note("Protokoll geleert")
    }

    private func left() {
        note("App im Hintergrund")
        absences.append(Absence(from: Date()))
    }

    private func returned() {
        note("App wieder da")
        if let last = absences.indices.last, absences[last].to == nil { absences[last].to = Date() }
    }

    private func locked() {
        note("iPhone gesperrt")
        if let last = absences.indices.last, absences[last].to == nil { absences[last].locked = true }
    }

    /// A timer that comes late: iOS had stopped the whole app.
    private func tick() {
        let gap = Date().timeIntervalSince(lastTick)
        if gap > 4 { note("Die App stand \(CallLog.duration(gap)) still") }
        lastTick = Date()
    }

    private func take(_ beat: Beat) {
        if beats.count >= most { beats.removeFirst(most / 4) }
        beats.append(beat)
        guard inCall != (beat.peers > 0) else { return }
        inCall = beat.peers > 0
        note(inCall ? "Gespräch läuft" : "Kein Gespräch mehr")
        if holdsSession { holdSession(inCall) }
    }

    private func holdSession(_ on: Bool) {
        let session = AVAudioSession.sharedInstance()
        do {
            if on { try session.setCategory(.playAndRecord, mode: .voiceChat, options: [.allowBluetoothHFP, .defaultToSpeaker]) }
            try session.setActive(on, options: on ? [] : .notifyOthersOnDeactivation)
            note(on ? "Eigene Ton-Sitzung aktiv" : "Eigene Ton-Sitzung beendet")
        } catch {
            note("Eigene Ton-Sitzung: \(error.localizedDescription)")
        }
    }

    // MARK: - Report

    /// Everything as text, to hand on. Holds times and counts only.
    func report() -> String {
        let clock = DateFormatter()
        clock.dateFormat = "HH:mm:ss"
        let device = UIDevice.current
        var text = ["Fulmio Test, \(DateFormatter.localizedString(from: Date(), dateStyle: .medium, timeStyle: .short))",
                    "\(Self.model), iOS \(device.systemVersion), Variante \(holdsSession ? "B" : "A")", ""]
        for absence in absences {
            let verdict = CallLog.judge(absence, beats: beats)
            let length = CallLog.duration((absence.to ?? Date()).timeIntervalSince(absence.from))
            text.append("\(clock.string(from: absence.from)) \(length)\(absence.locked ? ", gesperrt" : ""): \(CallLog.title(verdict.outcome))")
            if let detail = CallLog.detail(verdict) { text.append("  \(detail)") }
        }
        text += ["", "Verlauf"]
        var rows = lines.map { (at: $0.at, text: $0.text) }
        // Ten beats to a row, that is enough to see where something stopped
        for start in stride(from: 0, to: beats.count, by: 10) {
            let part = beats[start..<min(start + 10, beats.count)]
            guard part.contains(where: { $0.peers > 0 }), let first = part.first else { continue }
            let sum = { (value: (Beat) -> Double) in Int(part.reduce(0) { $0 + value($1) }) }
            let marks = [part.contains(where: \.muted) ? "Mikrofon angehalten" : nil, part.contains(where: \.off) ? "stumm" : nil,
                         part.contains { $0.energy > 0 } ? nil : "nur Stille"].compactMap { $0 }
            rows.append((first.at, "\(sum(\.seconds)) s: \(sum(\.sent)) gesendet, \(sum(\.received)) empfangen, \(first.peers) verbunden" + (marks.isEmpty ? "" : " (\(marks.joined(separator: ", ")))")))
        }
        text += rows.sorted { $0.at < $1.at }.map { "\(clock.string(from: $0.at)) \($0.text)" }
        return text.joined(separator: "\n")
    }

    private static var model: String {
        var info = utsname()
        uname(&info)
        return withUnsafeBytes(of: &info.machine) { String(decoding: $0.prefix { $0 != 0 }, as: UTF8.self) }
    }
}

extension CallProbe: WKScriptMessageHandler {
    func userContentController(_ controller: WKUserContentController, didReceive message: WKScriptMessage) {
        guard let body = message.body as? [String: Any] else { return }
        if let text = body["note"] as? String {
            note(text)
            return
        }
        let number = { (key: String) in (body[key] as? NSNumber)?.doubleValue ?? 0 }
        take(Beat(at: Date(), seconds: number("seconds"), peers: Int(number("peers")), sent: number("sent"), received: number("received"),
                  energy: number("energy"), muted: body["muted"] as? Bool ?? false, off: body["off"] as? Bool ?? false))
    }
}
#endif
