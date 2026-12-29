import Capacitor
import WebKit

/// The page of Fulmio, over the whole screen.
class PageViewController: CAPBridgeViewController {
    override func capacitorDidLoad() {
        bridge?.registerPluginInstance(FulmioPlugin())
        // From the edge one page back, as in every app
        webView?.allowsBackForwardNavigationGestures = true
    }
}
