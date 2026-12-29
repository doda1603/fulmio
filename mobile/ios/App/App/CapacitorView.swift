import SwiftUI
import Capacitor

struct CapacitorView: UIViewControllerRepresentable {
    func makeUIViewController(context: Context) -> CAPBridgeViewController {
        #if DEBUG
        TestViewController()
        #else
        PageViewController()
        #endif
    }

    func updateUIViewController(_ vc: CAPBridgeViewController, context: Context) {}
}
