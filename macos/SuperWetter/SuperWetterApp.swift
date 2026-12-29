import AppKit
import SwiftUI
import WidgetCore

@main
struct SuperWetterApp: App {
    @NSApplicationDelegateAdaptor(AppDelegate.self) private var appDelegate

    // The window belongs to the delegate, a widget click must not show it.
    var body: some Scene {
        Settings { EmptyView() }
            .commands { CommandGroup(replacing: .appSettings) {} }
    }
}

final class AppDelegate: NSObject, NSApplicationDelegate {
    private var launched = false
    private var launchedForClick = false
    private var window: NSWindow?

    // At launch this runs before applicationDidFinishLaunching.
    func application(_ application: NSApplication, open urls: [URL]) {
        launchedForClick = !launched
        open(WeatherLinks.web) { [launchedForClick] in
            if launchedForClick {
                DispatchQueue.main.async { NSApp.terminate(nil) }
            }
        }
    }

    func applicationDidFinishLaunching(_ notification: Notification) {
        launched = true
        if !launchedForClick {
            showWindow()
        }
    }

    func applicationShouldHandleReopen(_ sender: NSApplication, hasVisibleWindows flag: Bool) -> Bool {
        showWindow()
        return true
    }

    func applicationShouldTerminateAfterLastWindowClosed(_ sender: NSApplication) -> Bool {
        true
    }

    /// The app is an agent so a click leaves no trace in the Dock, only the window makes it a regular app.
    private func showWindow() {
        NSApp.setActivationPolicy(.regular)
        if window == nil {
            let window = NSWindow(contentViewController: NSHostingController(rootView: TokenView()))
            window.title = "SuperWetter"
            window.styleMask = [.titled, .closable, .miniaturizable]
            window.isReleasedWhenClosed = false
            window.center()
            self.window = window
        }
        window?.makeKeyAndOrderFront(nil)
        NSApp.activate(ignoringOtherApps: true)
    }

    /// Prefers the installed PWA and falls back to the default browser.
    private func open(_ page: URL, completion: @escaping @Sendable () -> Void) {
        let applications = FileManager.default.homeDirectoryForCurrentUser.appendingPathComponent("Applications")
        guard let host = page.host, let app = InstalledWebApp.find(host: host, in: applications) else {
            NSWorkspace.shared.open(page)
            completion()
            return
        }
        NSWorkspace.shared.open([page], withApplicationAt: app, configuration: NSWorkspace.OpenConfiguration()) { _, error in
            if error != nil {
                NSWorkspace.shared.open(page)
            }
            completion()
        }
    }
}
