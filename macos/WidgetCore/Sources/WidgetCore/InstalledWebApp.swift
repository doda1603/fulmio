import Foundation

/// Chromium browsers install a PWA as an app in ~/Applications/<Browser> Apps.localized
/// and write its address into the Info.plist.
public enum InstalledWebApp {
    public static func find(host: String, in directory: URL) -> URL? {
        for item in contents(of: directory) {
            if item.pathExtension == "app" {
                if serves(item, host: host) { return item }
            } else if let app = contents(of: item).first(where: { $0.pathExtension == "app" && serves($0, host: host) }) {
                return app
            }
        }
        return nil
    }

    private static func contents(of directory: URL) -> [URL] {
        (try? FileManager.default.contentsOfDirectory(at: directory, includingPropertiesForKeys: nil)) ?? []
    }

    private static func serves(_ app: URL, host: String) -> Bool {
        let file = app.appendingPathComponent("Contents/Info.plist")
        guard let data = try? Data(contentsOf: file),
              let info = try? PropertyListSerialization.propertyList(from: data, format: nil) as? [String: Any],
              let address = info["CrAppModeShortcutURL"] as? String else {
            return false
        }
        return URL(string: address)?.host == host
    }
}
