import Foundation

public enum WeatherFormat {
    private static func weekdays(german: Bool) -> [String] {
        german ? ["So", "Mo", "Di", "Mi", "Do", "Fr", "Sa"] : ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"]
    }

    public static func temperature(_ value: Double?) -> String {
        guard let value else { return "–" }
        return "\(Int(value.rounded()))°"
    }

    /// "2026-10-31T20:00" becomes "20". The time is local to the place, so it is not converted.
    public static func hour(_ time: String) -> String {
        guard let clock = time.split(separator: "T").last else { return "" }
        return String(clock.prefix(2))
    }

    public static func weekday(_ date: String, today: Date, calendar: Calendar = .current, german: Bool = Texts.german) -> String {
        let parts = date.split(separator: "-").compactMap { Int($0) }
        guard parts.count == 3 else { return "" }
        let wanted = DateComponents(year: parts[0], month: parts[1], day: parts[2])
        let now = calendar.dateComponents([.year, .month, .day], from: today)
        if wanted.year == now.year, wanted.month == now.month, wanted.day == now.day {
            return german ? "Heute" : "Today"
        }
        guard let day = calendar.date(from: wanted) else { return "" }
        return weekdays(german: german)[calendar.component(.weekday, from: day) - 1]
    }

    /// Rain only counts from 20 %, everything below is noise in a small column.
    public static func rain(_ chance: Double?, german: Bool = Texts.german) -> String? {
        guard let chance, chance >= 20 else { return nil }
        return "\(Int(chance.rounded()))\(german ? " " : "")%"
    }

    public static func condition(_ snapshot: WeatherSnapshot) -> String {
        guard let text = snapshot.condition ?? snapshot.summary, let first = text.first else { return "" }
        return first.uppercased() + text.dropFirst()
    }

    public static func clock(_ date: Date, timeZone: TimeZone = .current) -> String {
        let formatter = DateFormatter()
        formatter.locale = Locale(identifier: "de_DE")
        formatter.timeZone = timeZone
        formatter.dateFormat = "HH:mm"
        return formatter.string(from: date)
    }
}
