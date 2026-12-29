import SwiftUI

public enum WeatherWidgetSize: Sendable {
    case small, medium, large
}

extension WeatherWidgetState {
    public var sky: Sky {
        if case .ready(let snapshot, _) = self {
            return Sky(code: snapshot.code, isDay: snapshot.isDay ?? true)
        }
        return .nightCloudy
    }
}

/// The widget content without its background, which WidgetKit draws separately.
public struct WeatherWidgetView: View {
    private let state: WeatherWidgetState
    private let size: WeatherWidgetSize
    private let now: Date

    public init(state: WeatherWidgetState, size: WeatherWidgetSize, now: Date = .now) {
        self.state = state
        self.size = size
        self.now = now
    }

    public var body: some View {
        content.foregroundStyle(.white)
    }

    @ViewBuilder private var content: some View {
        switch state {
        case .ready(let snapshot, let staleSince):
            switch size {
            case .small:
                SmallLayout(snapshot: snapshot, staleSince: staleSince)
            case .medium:
                MediumLayout(snapshot: snapshot, staleSince: staleSince)
            case .large:
                LargeLayout(snapshot: snapshot, staleSince: staleSince, now: now)
            }
        case .needsToken:
            MessageLayout(symbol: "key.fill", title: Texts.say("Token fehlt", "No token"), detail: Texts.say("SuperWetter öffnen und den Token eintragen.", "Open SuperWetter and enter the token."))
        case .rejectedToken:
            MessageLayout(symbol: "key.slash.fill", title: Texts.say("Token ungültig", "Token not valid"), detail: Texts.say("In SuperWetter einen aktuellen Token eintragen.", "Enter a current token in SuperWetter."))
        case .unavailable:
            MessageLayout(symbol: "wifi.slash", title: Texts.say("Keine Daten", "No data"), detail: Texts.say("Der nächste Versuch läuft in wenigen Minuten.", "The next attempt is in a few minutes."))
        }
    }
}

private struct WeatherIcon: View {
    let code: Int?
    let isDay: Bool
    let size: CGFloat

    var body: some View {
        Image(systemName: WeatherSymbol.name(code: code, isDay: isDay))
            .symbolRenderingMode(.multicolor)
            .font(.system(size: size))
            .frame(height: size * 1.2)
    }
}

private struct CurrentBlock: View {
    let snapshot: WeatherSnapshot

    var body: some View {
        VStack(alignment: .leading, spacing: 0) {
            Text(snapshot.place)
                .font(.system(size: 14, weight: .semibold))
                .lineLimit(1)
            Text(WeatherFormat.temperature(snapshot.temperature))
                .font(.system(size: 44, weight: .light, design: .rounded))
                .lineLimit(1)
                .minimumScaleFactor(0.7)
        }
    }
}

private struct ConditionBlock: View {
    let snapshot: WeatherSnapshot

    var body: some View {
        VStack(alignment: .leading, spacing: 2) {
            WeatherIcon(code: snapshot.code, isDay: snapshot.isDay ?? true, size: 17)
            Text(WeatherFormat.condition(snapshot))
                .font(.system(size: 12, weight: .medium))
                .lineLimit(2)
            Text("H: \(WeatherFormat.temperature(snapshot.high))  \(Texts.say("T", "L")): \(WeatherFormat.temperature(snapshot.low))")
                .font(.system(size: 12))
                .foregroundStyle(.white.opacity(0.8))
                .lineLimit(1)
        }
    }
}

/// Official warnings win over a stale note, both are the most urgent thing to read.
private struct StatusLine: View {
    let warning: String?
    let staleSince: Date?

    var body: some View {
        if let warning {
            Label(warning, systemImage: "exclamationmark.triangle.fill")
                .font(.system(size: 11, weight: .semibold))
                .foregroundStyle(Color(red: 0.98, green: 0.75, blue: 0.14))
                .labelStyle(.titleAndIcon)
                .lineLimit(1)
        } else if let staleSince {
            Text("\(Texts.say("Stand", "As of")) \(WeatherFormat.clock(staleSince))")
                .font(.system(size: 11))
                .foregroundStyle(.white.opacity(0.7))
                .lineLimit(1)
        }
    }
}

private struct SmallLayout: View {
    let snapshot: WeatherSnapshot
    let staleSince: Date?

    var body: some View {
        VStack(alignment: .leading, spacing: 0) {
            CurrentBlock(snapshot: snapshot)
            Spacer(minLength: 0)
            ConditionBlock(snapshot: snapshot)
            StatusLine(warning: snapshot.warning, staleSince: staleSince)
                .padding(.top, 2)
        }
        .frame(maxWidth: .infinity, maxHeight: .infinity, alignment: .topLeading)
    }
}

private struct HourStrip: View {
    let hours: [WeatherSnapshot.Hour]

    var body: some View {
        HStack(alignment: .top, spacing: 0) {
            ForEach(hours, id: \.time) { hour in
                VStack(spacing: 3) {
                    Text(WeatherFormat.hour(hour.time))
                        .font(.system(size: 11, weight: .medium))
                        .foregroundStyle(.white.opacity(0.8))
                    WeatherIcon(code: hour.code, isDay: hour.isDay ?? true, size: 18)
                    Text(WeatherFormat.temperature(hour.temperature))
                        .font(.system(size: 13, weight: .medium, design: .rounded))
                    Text(WeatherFormat.rain(hour.rainChance) ?? " ")
                        .font(.system(size: 10, weight: .medium))
                        .foregroundStyle(Color(red: 0.49, green: 0.83, blue: 0.99))
                }
                .lineLimit(1)
                .frame(maxWidth: .infinity)
            }
        }
    }
}

private struct MediumLayout: View {
    let snapshot: WeatherSnapshot
    let staleSince: Date?

    var body: some View {
        HStack(alignment: .top, spacing: 12) {
            VStack(alignment: .leading, spacing: 0) {
                CurrentBlock(snapshot: snapshot)
                Spacer(minLength: 0)
                ConditionBlock(snapshot: snapshot)
            }
            .frame(width: 112, alignment: .leading)
            VStack(alignment: .leading, spacing: 0) {
                Spacer(minLength: 0)
                HourStrip(hours: snapshot.upcomingHours(5))
                Spacer(minLength: 0)
                StatusLine(warning: snapshot.warning, staleSince: staleSince)
            }
        }
        .frame(maxWidth: .infinity, maxHeight: .infinity, alignment: .topLeading)
    }
}

/// Bar of one day inside the temperature span of the whole list.
private struct TemperatureRange: View {
    let low: Double
    let high: Double
    let lowest: Double
    let highest: Double

    var body: some View {
        GeometryReader { geometry in
            let span = max(highest - lowest, 1)
            let start = (low - lowest) / span
            let width = max((high - low) / span, 0.08)
            ZStack(alignment: .leading) {
                Capsule().fill(.white.opacity(0.18))
                Capsule()
                    .fill(LinearGradient(colors: [Color(red: 0.49, green: 0.83, blue: 0.99), Color(red: 0.98, green: 0.75, blue: 0.14)], startPoint: .leading, endPoint: .trailing))
                    .frame(width: geometry.size.width * width)
                    .offset(x: geometry.size.width * min(start, 1 - width))
            }
        }
        .frame(height: 4)
    }
}

private struct DayList: View {
    let days: [WeatherSnapshot.Day]
    let now: Date

    var body: some View {
        let lowest = days.compactMap(\.low).min() ?? 0
        let highest = days.compactMap(\.high).max() ?? 0
        VStack(spacing: 0) {
            ForEach(days, id: \.date) { day in
                HStack(spacing: 8) {
                    Text(WeatherFormat.weekday(day.date, today: now))
                        .font(.system(size: 13, weight: .medium))
                        .frame(width: 42, alignment: .leading)
                    WeatherIcon(code: day.code, isDay: true, size: 15)
                        .frame(width: 24)
                    Text(WeatherFormat.rain(day.rainChance) ?? "")
                        .font(.system(size: 10, weight: .medium))
                        .foregroundStyle(Color(red: 0.49, green: 0.83, blue: 0.99))
                        .frame(width: 32, alignment: .leading)
                    Text(WeatherFormat.temperature(day.low))
                        .font(.system(size: 13, design: .rounded))
                        .foregroundStyle(.white.opacity(0.7))
                        .frame(width: 30, alignment: .trailing)
                    if let low = day.low, let high = day.high {
                        TemperatureRange(low: low, high: high, lowest: lowest, highest: highest)
                    } else {
                        Spacer(minLength: 0)
                    }
                    Text(WeatherFormat.temperature(day.high))
                        .font(.system(size: 13, weight: .medium, design: .rounded))
                        .frame(width: 30, alignment: .trailing)
                }
                .lineLimit(1)
                .frame(maxHeight: .infinity)
            }
        }
    }
}

private struct LargeLayout: View {
    let snapshot: WeatherSnapshot
    let staleSince: Date?
    let now: Date

    var body: some View {
        VStack(alignment: .leading, spacing: 8) {
            HStack(alignment: .top) {
                CurrentBlock(snapshot: snapshot)
                Spacer(minLength: 8)
                ConditionBlock(snapshot: snapshot)
                    .frame(width: 120, alignment: .leading)
            }
            HourStrip(hours: snapshot.upcomingHours(6))
            if let days = snapshot.days, !days.isEmpty {
                Divider().overlay(.white.opacity(0.3))
                DayList(days: days, now: now)
            } else {
                Spacer(minLength: 0)
            }
            StatusLine(warning: snapshot.warning, staleSince: staleSince)
        }
        .frame(maxWidth: .infinity, maxHeight: .infinity, alignment: .topLeading)
    }
}

struct MessageLayout: View {
    let symbol: String
    let title: String
    let detail: String

    var body: some View {
        VStack(alignment: .leading, spacing: 4) {
            Image(systemName: symbol)
                .font(.system(size: 20))
            Spacer(minLength: 0)
            Text(title)
                .font(.system(size: 14, weight: .semibold))
            Text(detail)
                .font(.system(size: 12))
                .foregroundStyle(.white.opacity(0.8))
                .lineLimit(3)
        }
        .frame(maxWidth: .infinity, maxHeight: .infinity, alignment: .topLeading)
    }
}
