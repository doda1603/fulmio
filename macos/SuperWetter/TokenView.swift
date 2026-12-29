import SwiftUI
import WidgetCore
import WidgetKit

struct TokenView: View {
    private enum Status: Equatable {
        case idle
        case checking
        case connected(String)
        case failed(String)
    }

    @State private var input = ""
    @State private var status = Status.idle
    private let store = TokenStore()
    private let client = WeatherClient()

    var body: some View {
        VStack(alignment: .leading, spacing: 12) {
            Text(Texts.say("Wetter-Widget", "Weather widget"))
                .font(.title2.weight(.semibold))
            Text(Texts.say("Füge hier das Scriptable-Skript aus Fulmio ein, der Token allein geht auch. Ein neu erzeugtes Skript macht das alte auf dem iPhone ungültig.", "Paste the Scriptable script from Fulmio here, the token alone works too. A newly created script makes the old one on the iPhone invalid."))
                .foregroundStyle(.secondary)
                .fixedSize(horizontal: false, vertical: true)
            TextField(Texts.say("Skript oder Token", "Script or token"), text: $input, axis: .vertical)
                .lineLimit(4...4)
                .textFieldStyle(.roundedBorder)
                .font(.system(.body, design: .monospaced))
            HStack(alignment: .firstTextBaseline) {
                statusText
                Spacer()
                Button(Texts.say("Speichern", "Save"), action: save)
                    .keyboardShortcut(.defaultAction)
                    .disabled(input.isEmpty || status == .checking)
            }
        }
        .padding(20)
        .frame(width: 440)
        .task { await checkSavedToken() }
    }

    @ViewBuilder private var statusText: some View {
        switch status {
        case .idle:
            EmptyView()
        case .checking:
            ProgressView().controlSize(.small)
        case .connected(let text):
            Label(text, systemImage: "checkmark.circle.fill").foregroundStyle(.green)
        case .failed(let text):
            Label(text, systemImage: "exclamationmark.triangle.fill").foregroundStyle(.orange)
        }
    }

    private func save() {
        guard let token = TokenStore.extract(from: input) else {
            status = .failed(Texts.say("Darin steht kein Token.", "There is no token in it."))
            return
        }
        Task {
            status = .checking
            do {
                let snapshot = try await client.fetch(token: token)
                try store.save(token)
                input = ""
                status = .connected(connectedText(snapshot))
                WidgetCenter.shared.reloadAllTimelines()
            } catch {
                status = .failed(message(for: error))
            }
        }
    }

    private func checkSavedToken() async {
        guard let token = store.load() else { return }
        status = .checking
        do {
            status = .connected(connectedText(try await client.fetch(token: token)))
        } catch {
            status = .failed(message(for: error))
        }
    }

    private func connectedText(_ snapshot: WeatherSnapshot) -> String {
        "\(Texts.say("Verbunden", "Connected")): \(snapshot.place), \(WeatherFormat.temperature(snapshot.temperature))"
    }

    private func message(for error: Error) -> String {
        error as? WeatherError == .rejectedToken ? Texts.say("Der Token ist ungültig.", "The token is not valid.") : Texts.say("Server nicht erreichbar.", "The server cannot be reached.")
    }
}
