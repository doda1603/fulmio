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
            Text("Wetter-Widget")
                .font(.title2.weight(.semibold))
            Text("Füge hier das Scriptable-Skript aus Fulmio ein, der Token allein geht auch. Ein neu erzeugtes Skript macht das alte auf dem iPhone ungültig.")
                .foregroundStyle(.secondary)
                .fixedSize(horizontal: false, vertical: true)
            TextField("Skript oder Token", text: $input, axis: .vertical)
                .lineLimit(4...4)
                .textFieldStyle(.roundedBorder)
                .font(.system(.body, design: .monospaced))
            HStack(alignment: .firstTextBaseline) {
                statusText
                Spacer()
                Button("Speichern", action: save)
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
            status = .failed("Darin steht kein Token.")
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
        "Verbunden: \(snapshot.place), \(WeatherFormat.temperature(snapshot.temperature))"
    }

    private func message(for error: Error) -> String {
        error as? WeatherError == .rejectedToken ? "Der Token ist ungültig." : "Server nicht erreichbar."
    }
}
