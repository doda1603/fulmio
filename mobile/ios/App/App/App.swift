import SwiftUI
import Capacitor

@main
struct FulmioApp: App {
    @UIApplicationDelegateAdaptor(AppDelegate.self) var appDelegate

    var body: some Scene {
        WindowGroup {
            CapacitorView()
                .background(Color(red: 7 / 255, green: 10 / 255, blue: 28 / 255))
                #if DEBUG
                .overlay(alignment: .trailing) { ProbeButton() }
                #endif
                // The page makes room for the clock, the bar at the bottom and the keyboard itself. Has to stand
                // last: otherwise SwiftUI makes everything smaller for the keyboard, and the page moves twice.
                .ignoresSafeArea(.all, edges: .all)
        }
    }
}
