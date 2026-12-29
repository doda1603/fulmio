#if DEBUG
import SwiftUI

/// Small handle at the edge of the screen. Its color says whether sound is going out right now.
struct ProbeButton: View {
    @ObservedObject var probe = CallProbe.shared
    @State private var open = false
    @State private var offset = 0.0
    @GestureState private var drag = 0.0

    private var color: Color {
        guard let beat = probe.latest, beat.peers > 0 else { return .gray }
        return beat.sent > 0 && !beat.muted ? .green : .red
    }

    var body: some View {
        Button { open = true } label: {
            HStack(spacing: 6) {
                Circle().fill(color).frame(width: 9, height: 9)
                Text("Test").font(.footnote.weight(.semibold))
            }
            .padding(.horizontal, 12)
            .frame(minHeight: 44)
            .background(.ultraThinMaterial, in: UnevenRoundedRectangle(topLeadingRadius: 14, bottomLeadingRadius: 14))
        }
        .buttonStyle(.plain)
        .offset(y: offset + drag)
        .simultaneousGesture(DragGesture(minimumDistance: 12).updating($drag) { value, state, _ in state = value.translation.height }
            .onEnded { offset += $0.translation.height })
        .sheet(isPresented: $open) { ProbeSheet(probe: probe) }
        .accessibilityLabel("Messung öffnen")
    }
}

struct ProbeSheet: View {
    @ObservedObject var probe: CallProbe
    @Environment(\.dismiss) private var dismiss

    var body: some View {
        NavigationStack {
            List {
                Section {
                    if probe.absences.isEmpty {
                        Text("Beginne in Crew ein Gespräch, sperre das iPhone für mindestens zwei Minuten und redet dabei beide. Danach steht hier, was gehalten hat.")
                    }
                    ForEach(Array(probe.absences.enumerated().reversed()), id: \.offset) { _, absence in
                        AbsenceRow(absence: absence, verdict: CallLog.judge(absence, beats: probe.beats))
                    }
                } header: {
                    Text("Außerhalb der App")
                }
                Section {
                    Toggle("Variante B", isOn: $probe.holdsSession)
                } footer: {
                    Text("Nur, wenn es ohne nicht hält: Die App hält den Ton dann selbst offen. Vor dem Gespräch umschalten.")
                }
                Section {
                    ShareLink("Protokoll teilen", item: probe.report())
                    Button("Protokoll leeren", role: .destructive) { probe.clear() }
                } footer: {
                    Text("Darin stehen nur Zeiten und Zahlen, keine Namen und nichts Gesprochenes.")
                }
            }
            .navigationTitle("Messung")
            .navigationBarTitleDisplayMode(.inline)
            .toolbar { Button("Fertig") { dismiss() } }
        }
        .presentationDetents([.medium, .large])
    }
}

private struct AbsenceRow: View {
    let absence: Absence
    let verdict: Verdict

    private var symbol: (name: String, color: Color) {
        switch verdict.outcome {
        case .held: return ("checkmark.circle.fill", .green)
        case .noCall, .tooShort: return ("minus.circle", .secondary)
        default: return ("xmark.octagon.fill", .red)
        }
    }

    var body: some View {
        Label {
            VStack(alignment: .leading, spacing: 2) {
                Text(CallLog.title(verdict.outcome)).font(.headline)
                Text("\(absence.from.formatted(date: .omitted, time: .standard)), \(CallLog.duration((absence.to ?? Date()).timeIntervalSince(absence.from)))\(absence.locked ? ", gesperrt" : "")")
                    .foregroundStyle(.secondary)
                if let detail = CallLog.detail(verdict) { Text(detail).font(.subheadline) }
            }
        } icon: {
            Image(systemName: symbol.name).foregroundStyle(symbol.color)
        }
    }
}
#endif
