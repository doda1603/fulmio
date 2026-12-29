import Foundation

/// The widget token lives in one file: the app writes it, the sandboxed widget may read it
/// through the file exception in `Config/Widget.entitlements`.
public struct TokenStore: Sendable {
    public var directory: URL

    public init(directory: URL = TokenStore.defaultDirectory) {
        self.directory = directory
    }

    /// Inside the sandbox NSHomeDirectory() is the container, so the home comes from the user database.
    public static var defaultDirectory: URL {
        let home = getpwuid(getuid()).map { String(cString: $0.pointee.pw_dir) } ?? NSHomeDirectory()
        return URL(fileURLWithPath: home).appendingPathComponent("Library/Application Support/SuperWetter")
    }

    private var file: URL { directory.appendingPathComponent("widget-token") }

    public func load() -> String? {
        guard let text = try? String(contentsOf: file, encoding: .utf8) else { return nil }
        return TokenStore.extract(from: text)
    }

    public func save(_ token: String) throws {
        let manager = FileManager.default
        try manager.createDirectory(at: directory, withIntermediateDirectories: true, attributes: [.posixPermissions: 0o700])
        try Data(token.utf8).write(to: file, options: .atomic)
        try manager.setAttributes([.posixPermissions: 0o600], ofItemAtPath: file.path)
    }

    /// Takes the bare token or a whole Scriptable script, the app shows only the script.
    public static func extract(from text: String) -> String? {
        guard let range = text.range(of: "(?<![0-9a-f])[0-9a-f]{64}(?![0-9a-f])", options: .regularExpression) else {
            return nil
        }
        return String(text[range])
    }
}
