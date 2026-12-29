import Foundation

public enum WeatherLinks {
    public static let api = URL(string: "https://superapp-backend-2zm5.onrender.com/api/widget")!
    public static let web = URL(string: "https://superapp-io32.onrender.com/weather")!
    /// A click on the widget, the app decides between the installed PWA and the browser.
    public static let widgetClick = URL(string: "superwetter://open")!
}

public enum WeatherError: Error, Equatable {
    case rejectedToken
    case badResponse
}

public struct WeatherClient: Sendable {
    public init() {}

    public func fetch(token: String) async throws -> WeatherSnapshot {
        // Generous, the server may have to wake up first.
        var request = URLRequest(url: WeatherLinks.api, timeoutInterval: 25)
        request.setValue(token, forHTTPHeaderField: "X-Widget-Token")
        let (data, response) = try await URLSession.shared.data(for: request)
        guard let status = (response as? HTTPURLResponse)?.statusCode else { throw WeatherError.badResponse }
        if status == 401 { throw WeatherError.rejectedToken }
        guard status == 200 else { throw WeatherError.badResponse }
        return try WeatherSnapshot.decode(data)
    }
}

public struct SnapshotCache: Sendable {
    public var file: URL

    public init(file: URL) {
        self.file = file
    }

    /// Inside the widget this is its own sandbox container.
    public static var standard: SnapshotCache {
        let base = FileManager.default.urls(for: .cachesDirectory, in: .userDomainMask)[0]
        return SnapshotCache(file: base.appendingPathComponent("last-weather.json"))
    }

    public func load() -> WeatherSnapshot? {
        (try? Data(contentsOf: file)).flatMap { try? WeatherSnapshot.decode($0) }
    }

    public func save(_ snapshot: WeatherSnapshot) {
        try? FileManager.default.createDirectory(at: file.deletingLastPathComponent(), withIntermediateDirectories: true)
        try? snapshot.encoded().write(to: file, options: .atomic)
    }
}

public enum WeatherWidgetState: Equatable, Sendable {
    /// `staleSince` is set when the widget falls back to old data.
    case ready(WeatherSnapshot, staleSince: Date?)
    case needsToken
    case rejectedToken
    case unavailable
}

public struct WeatherLoader: Sendable {
    public static let refreshInterval: TimeInterval = 30 * 60
    public static let retryInterval: TimeInterval = 10 * 60
    private static let staleAfter: TimeInterval = 60 * 60

    public struct Result: Equatable, Sendable {
        public var state: WeatherWidgetState
        public var nextRefresh: Date
    }

    var token: @Sendable () -> String?
    var fetch: @Sendable (String) async throws -> WeatherSnapshot
    var cache: SnapshotCache

    public init(
        token: @escaping @Sendable () -> String?,
        fetch: @escaping @Sendable (String) async throws -> WeatherSnapshot,
        cache: SnapshotCache
    ) {
        self.token = token
        self.fetch = fetch
        self.cache = cache
    }

    public static var live: WeatherLoader {
        let client = WeatherClient()
        return WeatherLoader(
            token: { TokenStore().load() },
            fetch: { try await client.fetch(token: $0) },
            cache: .standard
        )
    }

    public func load(now: Date) async -> Result {
        guard let token = token() else {
            return Result(state: .needsToken, nextRefresh: now.addingTimeInterval(Self.retryInterval))
        }
        do {
            let snapshot = try await fetch(token)
            cache.save(snapshot)
            return Result(state: .ready(snapshot, staleSince: nil), nextRefresh: now.addingTimeInterval(Self.refreshInterval))
        } catch WeatherError.rejectedToken {
            return Result(state: .rejectedToken, nextRefresh: now.addingTimeInterval(Self.refreshInterval))
        } catch {
            return Result(state: fallback(now: now), nextRefresh: now.addingTimeInterval(Self.retryInterval))
        }
    }

    private func fallback(now: Date) -> WeatherWidgetState {
        guard let snapshot = cache.load() else { return .unavailable }
        let updated = snapshot.updatedDate
        let isOld = updated.map { now.timeIntervalSince($0) > Self.staleAfter } ?? false
        return .ready(snapshot, staleSince: isOld ? updated : nil)
    }
}
