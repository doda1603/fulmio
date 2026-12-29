import SwiftUI
import WidgetCore
import WidgetKit

struct WeatherEntry: TimelineEntry {
    let date: Date
    let state: WeatherWidgetState
}

struct WeatherProvider: TimelineProvider {
    private let loader = WeatherLoader.live

    func placeholder(in context: Context) -> WeatherEntry {
        WeatherEntry(date: .now, state: .ready(.sample, staleSince: nil))
    }

    func getSnapshot(in context: Context, completion: @escaping (WeatherEntry) -> Void) {
        if context.isPreview {
            completion(placeholder(in: context))
            return
        }
        Task {
            let result = await loader.load(now: .now)
            completion(WeatherEntry(date: .now, state: result.state))
        }
    }

    func getTimeline(in context: Context, completion: @escaping (Timeline<WeatherEntry>) -> Void) {
        Task {
            let now = Date.now
            let result = await loader.load(now: now)
            let entry = WeatherEntry(date: now, state: result.state)
            completion(Timeline(entries: [entry], policy: .after(result.nextRefresh)))
        }
    }
}

struct WeatherEntryView: View {
    @Environment(\.widgetFamily) private var family
    let entry: WeatherEntry

    var body: some View {
        WeatherWidgetView(state: entry.state, size: size, now: entry.date)
            .containerBackground(for: .widget) {
                SkyBackground(sky: entry.state.sky)
            }
            .widgetURL(WeatherLinks.widgetClick)
    }

    private var size: WeatherWidgetSize {
        switch family {
        case .systemSmall: return .small
        case .systemMedium: return .medium
        default: return .large
        }
    }
}

struct WeatherWidget: Widget {
    var body: some WidgetConfiguration {
        StaticConfiguration(kind: "SuperWetter", provider: WeatherProvider()) { entry in
            WeatherEntryView(entry: entry)
        }
        .configurationDisplayName(Texts.say("Wetter", "Weather"))
        .description(Texts.say("Das Wetter an deinem Standardort in Fulmio.", "The weather at your default place in Fulmio."))
        .supportedFamilies([.systemSmall, .systemMedium, .systemLarge])
    }
}

@main
struct SuperWetterWidgets: WidgetBundle {
    var body: some Widget {
        WeatherWidget()
    }
}
