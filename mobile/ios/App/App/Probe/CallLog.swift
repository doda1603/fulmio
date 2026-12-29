#if DEBUG
import Foundation

/// What the page counted since its last look, about once a second.
struct Beat: Equatable {
    let at: Date
    /// By the clock of the page. A page that stood still reports one long beat afterwards.
    let seconds: Double
    let peers: Int
    let sent: Double
    let received: Double
    /// Loudness that came from the microphone. Exactly 0 means that iOS only delivers silence.
    var energy: Double = 0
    /// iOS holds the microphone back
    var muted = false
    /// Switched off by the person in the call
    var off = false
}

/// A stretch of time in which the app was not on screen.
struct Absence: Equatable {
    let from: Date
    var to: Date?
    /// The iPhone was locked in between
    var locked = false
}

enum Outcome: Equatable {
    case held, noCall, tooShort, callEnded, silence, microphoneStopped, soundStopped, bothStopped

    var good: Bool { self == .held }
}

struct Verdict: Equatable {
    let outcome: Outcome
    /// Share of the packets that should have come, 0 to 1
    let sent: Double
    let received: Double
    /// Seconds until the microphone stopped for good or for a while, nil if it never did
    let stoppedAfter: Double?
}

enum CallLog {
    /// Opus sends one packet every 20 ms, also when nobody speaks.
    static let packetsPerSecond = 50.0
    /// Below this share of it nothing reaches the others
    static let alive = 0.2
    static let good = 0.9
    static let shortest = 20.0

    /// Judges one absence by the beats that fall into it, together with the first one afterwards: a
    /// page that stood still only reports then.
    static func judge(_ absence: Absence, beats: [Beat]) -> Verdict {
        let end = absence.to ?? .distantFuture
        let before = beats.last { $0.at <= absence.from }
        var during = beats.filter { $0.at > absence.from && $0.at <= end }
        if absence.to != nil, let next = beats.first(where: { $0.at > end }) { during.append(next) }

        guard let before, before.peers > 0 else { return Verdict(outcome: .noCall, sent: 0, received: 0, stoppedAfter: nil) }
        let whole = during.reduce(0) { $0 + $1.seconds }
        guard whole >= shortest else { return Verdict(outcome: .tooShort, sent: 0, received: 0, stoppedAfter: nil) }

        var expected = 0.0, sent = 0.0, received = 0.0, loud = 0.0, on = 0.0
        var passed = 0.0
        var stoppedAfter: Double?
        for beat in during {
            // Nobody there for a moment (a new connection) counts as if they were: they hear nothing
            let should = beat.seconds * packetsPerSecond * Double(max(beat.peers, 1))
            expected += should
            sent += beat.sent
            received += beat.received
            if !beat.off {
                on += beat.seconds
                if beat.energy > 0 { loud += beat.seconds }
            }
            if stoppedAfter == nil, beat.sent < should * alive { stoppedAfter = passed }
            passed += beat.seconds
        }
        let out = min(1, sent / expected), back = min(1, received / expected)
        return Verdict(outcome: outcome(out: out, back: back, loud: on > 0 ? loud / on : 1, ended: during.last?.peers == 0),
                       sent: out, received: back, stoppedAfter: stoppedAfter)
    }

    private static func outcome(out: Double, back: Double, loud: Double, ended: Bool) -> Outcome {
        switch (out >= good, back >= good) {
        case (true, true): return loud < alive ? .silence : .held
        case _ where ended: return .callEnded
        case (false, true): return .microphoneStopped
        case (true, false): return .soundStopped
        case (false, false): return .bothStopped
        }
    }

    static func duration(_ seconds: Double) -> String {
        let whole = Int(seconds.rounded())
        return whole < 60 ? "\(whole) s" : "\(whole / 60) min \(whole % 60) s"
    }

    static func title(_ outcome: Outcome) -> String {
        switch outcome {
        case .held: return "Gespräch hat gehalten"
        case .noCall: return "Kein Gespräch in dieser Zeit"
        case .tooShort: return "Zu kurz zum Messen"
        case .callEnded: return "Das Gespräch ist abgebrochen"
        case .silence: return "Die anderen hörten nur Stille"
        case .microphoneStopped: return "Dein Mikrofon ist ausgefallen"
        case .soundStopped: return "Von den anderen kam nichts mehr"
        case .bothStopped: return "Der Ton ist in beide Richtungen ausgefallen"
        }
    }

    static func detail(_ verdict: Verdict) -> String? {
        switch verdict.outcome {
        case .noCall: return nil
        case .tooShort: return "Bitte mindestens zwei Minuten sperren."
        default:
            var text = "Gesendet \(percent(verdict.sent)), empfangen \(percent(verdict.received))"
            if let after = verdict.stoppedAfter { text += ". Mikrofon zum ersten Mal still nach \(duration(after))" }
            return text
        }
    }

    private static func percent(_ share: Double) -> String { "\(Int((share * 100).rounded())) %" }
}
#endif
