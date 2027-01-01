import Capacitor
import WebKit

/// The page of Fulmio, over the whole screen.
class PageViewController: CAPBridgeViewController {
    override func webView(with frame: CGRect, configuration: WKWebViewConfiguration) -> WKWebView {
        PageWebView(frame: frame, configuration: configuration)
    }

    override func capacitorDidLoad() {
        bridge?.registerPluginInstance(FulmioPlugin())
        // From the edge one page back, as in every app
        webView?.allowsBackForwardNavigationGestures = true
    }
}

/// On an iPad the keyboard has a row above the keys: undo, paste, arrows to the next field. A Mac that runs the app
/// has no such keyboard and shows the row alone, as an empty gray bar over the bottom of the page, for as long as a
/// field has the focus. Without anything in it the row stays away.
final class PageWebView: WKWebView {
    private let noShortcuts = NoShortcuts()

    override var inputAssistantItem: UITextInputAssistantItem {
        ProcessInfo.processInfo.isiOSAppOnMac ? noShortcuts : super.inputAssistantItem
    }
}

/// Stays empty: WebKit adds its arrows again with every field.
private final class NoShortcuts: UITextInputAssistantItem {
    override var leadingBarButtonGroups: [UIBarButtonItemGroup] {
        get { [] }
        set {}
    }

    override var trailingBarButtonGroups: [UIBarButtonItemGroup] {
        get { [] }
        set {}
    }
}
