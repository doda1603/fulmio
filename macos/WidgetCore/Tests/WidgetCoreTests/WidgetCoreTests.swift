import Foundation
import XCTest
@testable import WidgetCore

final class SnapshotTests: XCTestCase {
    func testDecodesTheFullAnswer() throws {
        let json = """
        {"place": "Hamburg", "temperature": 9.6, "high": 12.4, "low": 4.6, "rain_chance": 70, "code": 61,
         "is_day": false, "condition": "Regen", "summary": "Regen · 5 bis 12° · Regen 70 %", "warning": "Windböen",
         "hours": [{"time": "2026-10-31T20:00", "temperature": null, "code": null, "rain_chance": 80, "is_day": true}],
         "days": [{"date": "2026-10-31", "high": 12.4, "low": 4.6, "code": 61, "rain_chance": 70}],
         "updated_at": "2026-10-31T19:00:00Z"}
        """
        let snapshot = try WeatherSnapshot.decode(Data(json.utf8))
        XCTAssertEqual(snapshot.rainChance, 70)
        XCTAssertEqual(snapshot.isDay, false)
        XCTAssertEqual(snapshot.hours?.first?.rainChance, 80)
        XCTAssertNil(snapshot.hours?.first?.temperature)
        XCTAssertEqual(snapshot.updatedDate, ISO8601DateFormatter().date(from: "2026-10-31T19:00:00Z"))
    }

    func testDecodesTheAnswerOfAnOlderBackend() throws {
        let json = #"{"place": "Hamburg", "temperature": 9.6, "summary": "bedeckt", "updated_at": "2026-10-31T19:00:00Z"}"#
        let snapshot = try WeatherSnapshot.decode(Data(json.utf8))
        XCTAssertNil(snapshot.hours)
        XCTAssertEqual(snapshot.upcomingHours(5), [])
        XCTAssertEqual(WeatherFormat.condition(snapshot), "Bedeckt")
    }

    func testDecodesTheHintWithoutFavorite() throws {
        let json = #"{"place": "Kein Standardort", "temperature": null, "high": null, "low": null, "rain_chance": null, "code": null, "is_day": false, "summary": "Bitte in der App einen Favoriten speichern.", "hours": null, "days": null, "updated_at": ""}"#
        let snapshot = try WeatherSnapshot.decode(Data(json.utf8))
        XCTAssertEqual(WeatherFormat.temperature(snapshot.temperature), "–")
        XCTAssertNil(snapshot.updatedDate)
    }

    func testSurvivesTheCacheRoundTrip() throws {
        XCTAssertEqual(try WeatherSnapshot.decode(WeatherSnapshot.sample.encoded()), WeatherSnapshot.sample)
    }

    func testUpcomingHoursSkipTheRunningHour() {
        let hours = WeatherSnapshot.sample.upcomingHours(2).map(\.time)
        XCTAssertEqual(hours, ["2026-10-31T14:00", "2026-10-31T15:00"])
    }
}

final class FormatTests: XCTestCase {
    func testTemperature() {
        XCTAssertEqual(WeatherFormat.temperature(9.6), "10°")
        XCTAssertEqual(WeatherFormat.temperature(-0.4), "0°")
        XCTAssertEqual(WeatherFormat.temperature(-3.5), "-4°")
        XCTAssertEqual(WeatherFormat.temperature(nil), "–")
    }

    func testHourKeepsTheLocalTimeOfThePlace() {
        XCTAssertEqual(WeatherFormat.hour("2026-10-31T07:00"), "07")
    }

    func testWeekday() {
        var calendar = Calendar(identifier: .gregorian)
        calendar.timeZone = TimeZone(identifier: "Europe/Berlin")!
        let today = ISO8601DateFormatter().date(from: "2026-10-31T23:30:00Z")! // already Sunday in Berlin
        XCTAssertEqual(WeatherFormat.weekday("2026-11-01", today: today, calendar: calendar, german: true), "Heute")
        XCTAssertEqual(WeatherFormat.weekday("2026-11-02", today: today, calendar: calendar, german: true), "Mo")
        XCTAssertEqual(WeatherFormat.weekday("2026-11-01", today: today, calendar: calendar, german: false), "Today")
        XCTAssertEqual(WeatherFormat.weekday("2026-11-02", today: today, calendar: calendar, german: false), "Mon")
        XCTAssertEqual(WeatherFormat.weekday("2026-11-08", today: today, calendar: calendar), "So")
        XCTAssertEqual(WeatherFormat.weekday("kaputt", today: today, calendar: calendar), "")
    }

    func testRainHidesSmallChances() {
        XCTAssertNil(WeatherFormat.rain(10))
        XCTAssertNil(WeatherFormat.rain(nil))
        XCTAssertEqual(WeatherFormat.rain(20), "20 %")
    }

    func testClock() {
        let date = ISO8601DateFormatter().date(from: "2026-10-31T19:05:00Z")!
        XCTAssertEqual(WeatherFormat.clock(date, timeZone: TimeZone(identifier: "Europe/Berlin")!), "20:05")
    }
}

final class SymbolTests: XCTestCase {
    func testEveryCodeOfTheBackendTableHasASymbol() {
        let codes = [0, 1, 2, 3, 45, 48, 51, 53, 55, 56, 57, 61, 63, 65, 66, 67, 71, 73, 75, 77, 80, 81, 82, 85, 86, 95, 96, 99]
        for code in codes {
            XCTAssertTrue(WeatherSymbol.name(code: code, isDay: true).hasPrefix("cloud") || code == 0, "code \(code)")
        }
    }

    func testNightSymbols() {
        XCTAssertEqual(WeatherSymbol.name(code: 0, isDay: true), "sun.max.fill")
        XCTAssertEqual(WeatherSymbol.name(code: 0, isDay: false), "moon.stars.fill")
        XCTAssertEqual(WeatherSymbol.name(code: 2, isDay: false), "cloud.moon.fill")
    }

    func testSpecialGroups() {
        XCTAssertEqual(WeatherSymbol.name(code: 65, isDay: true), "cloud.heavyrain.fill")
        XCTAssertEqual(WeatherSymbol.name(code: 67, isDay: true), "cloud.sleet.fill")
        XCTAssertEqual(WeatherSymbol.name(code: 86, isDay: true), "cloud.snow.fill")
        XCTAssertEqual(WeatherSymbol.name(code: 96, isDay: true), "cloud.bolt.rain.fill")
    }

    func testSky() {
        XCTAssertEqual(Sky(code: 0, isDay: true), .clear)
        XCTAssertEqual(Sky(code: 0, isDay: false), .night)
        XCTAssertEqual(Sky(code: 3, isDay: false), .nightCloudy)
        XCTAssertEqual(Sky(code: 63, isDay: false), .rain)
        XCTAssertEqual(Sky(code: 75, isDay: true), .snow)
        XCTAssertEqual(Sky(code: 95, isDay: true), .storm)
        XCTAssertEqual(Sky(code: nil, isDay: true), .overcast)
    }
}

final class TokenStoreTests: XCTestCase {
    private let token = String(repeating: "ab12", count: 16)

    private func temporaryDirectory() -> URL {
        let url = FileManager.default.temporaryDirectory.appendingPathComponent(UUID().uuidString)
        addTeardownBlock { try? FileManager.default.removeItem(at: url) }
        return url
    }

    func testExtractsTheBareToken() {
        XCTAssertEqual(TokenStore.extract(from: "  \(token)\n"), token)
    }

    func testExtractsTheTokenOfAScript() {
        let script = #"const request = new Request("https://x/api/widget");\#nrequest.headers = { "X-Widget-Token": "\#(token)" };"#
        XCTAssertEqual(TokenStore.extract(from: script), token)
    }

    func testRejectsEverythingElse() {
        XCTAssertNil(TokenStore.extract(from: "kein Token"))
        XCTAssertNil(TokenStore.extract(from: String(token.dropLast())))
        XCTAssertNil(TokenStore.extract(from: token + "a"))
    }

    func testSavesWithPrivatePermissions() throws {
        let store = TokenStore(directory: temporaryDirectory())
        XCTAssertNil(store.load())
        try store.save(token)
        XCTAssertEqual(store.load(), token)
        let path = store.directory.appendingPathComponent("widget-token").path
        let mode = try FileManager.default.attributesOfItem(atPath: path)[.posixPermissions] as? Int
        XCTAssertEqual(mode, 0o600)
    }
}

final class InstalledWebAppTests: XCTestCase {
    private let host = "superapp-io32.onrender.com"

    private func applications() -> URL {
        let url = FileManager.default.temporaryDirectory.appendingPathComponent(UUID().uuidString)
        addTeardownBlock { try? FileManager.default.removeItem(at: url) }
        return url
    }

    @discardableResult
    private func addApp(_ path: String, in directory: URL, info: [String: Any]) throws -> URL {
        let app = directory.appendingPathComponent(path)
        let contents = app.appendingPathComponent("Contents")
        try FileManager.default.createDirectory(at: contents, withIntermediateDirectories: true)
        let data = try PropertyListSerialization.data(fromPropertyList: info, format: .xml, options: 0)
        try data.write(to: contents.appendingPathComponent("Info.plist"))
        return app
    }

    func testFindsTheWebAppInsideTheBrowserFolder() throws {
        let directory = applications()
        let app = try addApp(
            "Brave Browser Apps.localized/Fulmio - Wetter & Mehr.app",
            in: directory,
            info: ["CrAppModeShortcutURL": "https://\(host)/"]
        )
        XCTAssertEqual(InstalledWebApp.find(host: host, in: directory)?.resolvingSymlinksInPath(), app.resolvingSymlinksInPath())
    }

    func testFindsTheWebAppAtTheTopLevel() throws {
        let directory = applications()
        let app = try addApp("Fulmio.app", in: directory, info: ["CrAppModeShortcutURL": "https://\(host)/"])
        XCTAssertEqual(InstalledWebApp.find(host: host, in: directory)?.resolvingSymlinksInPath(), app.resolvingSymlinksInPath())
    }

    func testIgnoresOtherApps() throws {
        let directory = applications()
        try addApp("SuperWetter.app", in: directory, info: ["CFBundleIdentifier": "app.fulmio.mac"])
        try addApp(
            "Brave Browser Apps.localized/Andere.app",
            in: directory,
            info: ["CrAppModeShortcutURL": "https://example.com/"]
        )
        XCTAssertNil(InstalledWebApp.find(host: host, in: directory))
    }

    func testMissingFolderFindsNothing() {
        XCTAssertNil(InstalledWebApp.find(host: host, in: applications()))
    }
}

final class LoaderTests: XCTestCase {
    private let now = ISO8601DateFormatter().date(from: "2026-10-31T19:00:00Z")!

    private func cache() -> SnapshotCache {
        let url = FileManager.default.temporaryDirectory.appendingPathComponent(UUID().uuidString)
        addTeardownBlock { try? FileManager.default.removeItem(at: url) }
        return SnapshotCache(file: url.appendingPathComponent("last.json"))
    }

    func testMissingTokenAsksForIt() async {
        let loader = WeatherLoader(token: { nil }, fetch: { _ in .sample }, cache: cache())
        let result = await loader.load(now: now)
        XCTAssertEqual(result.state, .needsToken)
    }

    func testSuccessRefreshesInHalfAnHourAndKeepsACopy() async {
        let store = cache()
        let loader = WeatherLoader(token: { "t" }, fetch: { _ in .sample }, cache: store)
        let result = await loader.load(now: now)
        XCTAssertEqual(result.state, .ready(.sample, staleSince: nil))
        XCTAssertEqual(result.nextRefresh, now.addingTimeInterval(1800))
        XCTAssertEqual(store.load(), .sample)
    }

    func testRejectedTokenIgnoresTheCopy() async {
        let store = cache()
        store.save(.sample)
        let loader = WeatherLoader(token: { "t" }, fetch: { _ in throw WeatherError.rejectedToken }, cache: store)
        let result = await loader.load(now: now)
        XCTAssertEqual(result.state, .rejectedToken)
    }

    func testFailureWithoutCopyIsUnavailable() async {
        let loader = WeatherLoader(token: { "t" }, fetch: { _ in throw URLError(.timedOut) }, cache: cache())
        let result = await loader.load(now: now)
        XCTAssertEqual(result.state, .unavailable)
        XCTAssertEqual(result.nextRefresh, now.addingTimeInterval(600))
    }

    func testFreshCopyStaysQuiet() async {
        var snapshot = WeatherSnapshot.sample
        snapshot.updatedAt = "2026-10-31T18:30:00Z"
        let store = cache()
        store.save(snapshot)
        let loader = WeatherLoader(token: { "t" }, fetch: { _ in throw URLError(.timedOut) }, cache: store)
        let result = await loader.load(now: now)
        XCTAssertEqual(result.state, .ready(snapshot, staleSince: nil))
    }

    func testOldCopySaysSo() async {
        var snapshot = WeatherSnapshot.sample
        snapshot.updatedAt = "2026-10-31T17:00:00Z"
        let store = cache()
        store.save(snapshot)
        let loader = WeatherLoader(token: { "t" }, fetch: { _ in throw URLError(.timedOut) }, cache: store)
        let result = await loader.load(now: now)
        XCTAssertEqual(result.state, .ready(snapshot, staleSince: snapshot.updatedDate))
    }
}
