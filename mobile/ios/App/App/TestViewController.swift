#if DEBUG
import Capacitor
import WebKit

/// The same with a probe in it that watches conversations. Only in the test app, see README.md.
final class TestViewController: PageViewController {
    override func capacitorDidLoad() {
        super.capacitorDidLoad()
        guard let page = webView?.configuration.userContentController else { return }
        #if targetEnvironment(simulator)
        // The simulator hands out the microphone of the Mac without asking. Nobody may listen to the room
        // because of a test, so there is only ever a tone here.
        page.addUserScript(WKUserScript(source: Self.tone, injectionTime: .atDocumentStart, forMainFrameOnly: false))
        // For tests on the Mac, to sign in
        if let script = ProcessInfo.processInfo.environment["PAGE_SCRIPT"] {
            page.addUserScript(WKUserScript(source: script, injectionTime: .atDocumentStart, forMainFrameOnly: true))
        }
        #endif
        page.add(CallProbe.shared, name: "probe")
        guard let file = Bundle.main.url(forResource: "probe", withExtension: "js"), let source = try? String(contentsOf: file, encoding: .utf8) else {
            CallProbe.shared.note("probe.js fehlt")
            return
        }
        page.addUserScript(WKUserScript(source: source, injectionTime: .atDocumentStart, forMainFrameOnly: true))
    }

    #if targetEnvironment(simulator)
    private static let tone = """
    if (window.MediaDevices) MediaDevices.prototype.getUserMedia = async (wanted) => {
        if (!wanted?.audio) throw new DOMException('Im Simulator gibt es keine Kamera', 'NotFoundError');
        const context = new AudioContext(), tone = context.createOscillator(), out = context.createMediaStreamDestination();
        tone.connect(out);
        tone.start();
        await context.resume();
        return out.stream;
    };
    """
    #endif
}
#endif
