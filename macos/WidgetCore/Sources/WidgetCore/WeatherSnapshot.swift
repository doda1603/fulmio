import Foundation

/// Answer of GET /api/widget. Everything but the place is optional, so an older backend still decodes.
public struct WeatherSnapshot: Codable, Equatable, Sendable {
    public struct Hour: Codable, Equatable, Sendable {
        public var time: String
        public var temperature: Double?
        public var code: Int?
        public var rainChance: Double?
        public var isDay: Bool?
    }

    public struct Day: Codable, Equatable, Sendable {
        public var date: String
        public var high: Double?
        public var low: Double?
        public var code: Int?
        public var rainChance: Double?
    }

    public var place: String
    public var temperature: Double?
    public var high: Double?
    public var low: Double?
    public var rainChance: Double?
    public var code: Int?
    public var isDay: Bool?
    public var condition: String?
    public var summary: String?
    public var warning: String?
    public var hours: [Hour]?
    public var days: [Day]?
    public var updatedAt: String?

    public static func decode(_ data: Data) throws -> WeatherSnapshot {
        let decoder = JSONDecoder()
        decoder.keyDecodingStrategy = .convertFromSnakeCase
        return try decoder.decode(WeatherSnapshot.self, from: data)
    }

    public func encoded() throws -> Data {
        let encoder = JSONEncoder()
        encoder.keyEncodingStrategy = .convertToSnakeCase
        return try encoder.encode(self)
    }

    /// The first hour is the one already running, the current temperature covers it.
    public func upcomingHours(_ count: Int) -> [Hour] {
        Array((hours ?? []).dropFirst().prefix(count))
    }

    public var updatedDate: Date? {
        updatedAt.flatMap { ISO8601DateFormatter().date(from: $0) }
    }

    /// Shown in the widget gallery and as the placeholder.
    public static let sample = WeatherSnapshot(
        place: "Hamburg",
        temperature: 9.6,
        high: 12.4,
        low: 4.6,
        rainChance: 60,
        code: 2,
        isDay: true,
        condition: "heiter bis wolkig",
        summary: "heiter bis wolkig · 5 bis 12° · Regen 60 %",
        hours: [
            Hour(time: "2026-10-31T13:00", temperature: 9.6, code: 2, rainChance: 10, isDay: true),
            Hour(time: "2026-10-31T14:00", temperature: 10.4, code: 2, rainChance: 10, isDay: true),
            Hour(time: "2026-10-31T15:00", temperature: 11.2, code: 3, rainChance: 20, isDay: true),
            Hour(time: "2026-10-31T16:00", temperature: 12.4, code: 61, rainChance: 60, isDay: true),
            Hour(time: "2026-10-31T17:00", temperature: 11.1, code: 61, rainChance: 70, isDay: true),
            Hour(time: "2026-10-31T18:00", temperature: 9.8, code: 3, rainChance: 30, isDay: false),
            Hour(time: "2026-10-31T19:00", temperature: 8.7, code: 1, rainChance: 10, isDay: false),
        ],
        days: [
            Day(date: "2026-10-31", high: 12.4, low: 4.6, code: 61, rainChance: 60),
            Day(date: "2026-11-01", high: 11, low: 6, code: 3, rainChance: 20),
            Day(date: "2026-11-02", high: 8, low: 3, code: 71, rainChance: 50),
            Day(date: "2026-11-03", high: 7, low: 1, code: 0, rainChance: 0),
            Day(date: "2026-11-04", high: 10, low: 2, code: 95, rainChance: 80),
            Day(date: "2026-11-05", high: 13, low: 5, code: 2, rainChance: 10),
        ]
    )
}
