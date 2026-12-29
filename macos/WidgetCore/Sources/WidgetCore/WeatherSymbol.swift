import SwiftUI

public enum WeatherSymbol {
    /// SF Symbol for a WMO weather code.
    public static func name(code: Int?, isDay: Bool) -> String {
        guard let code else { return "cloud.fill" }
        switch code {
        case 0: return isDay ? "sun.max.fill" : "moon.stars.fill"
        case 1, 2: return isDay ? "cloud.sun.fill" : "cloud.moon.fill"
        case 3: return "cloud.fill"
        case 45...48: return "cloud.fog.fill"
        case 51...57: return "cloud.drizzle.fill"
        case 61, 63, 80, 81: return "cloud.rain.fill"
        case 65, 82: return "cloud.heavyrain.fill"
        case 66, 67: return "cloud.sleet.fill"
        case 71...77, 85, 86: return "cloud.snow.fill"
        default: return "cloud.bolt.rain.fill"
        }
    }
}

/// The same gradients as `lib/weather/skyScene.ts`, tuned there for white text.
public enum Sky: Equatable, Sendable {
    case clear, partly, overcast, rain, storm, snow, fog, night, nightCloudy

    public init(code: Int?, isDay: Bool) {
        guard let code else {
            self = isDay ? .overcast : .nightCloudy
            return
        }
        switch code {
        case 0: self = isDay ? .clear : .night
        case 1, 2: self = isDay ? .partly : .night
        case 3: self = isDay ? .overcast : .nightCloudy
        case 45...48: self = .fog
        case 51...67, 80...82: self = .rain
        case 71...77, 85, 86: self = .snow
        default: self = .storm
        }
    }

    var hexColors: [UInt32] {
        switch self {
        case .clear: return [0x0a4aa8, 0x0b5c94, 0x0c4a6e]
        case .partly: return [0x1d4ed8, 0x1e40af, 0x334155]
        case .overcast: return [0x475569, 0x334155, 0x1e293b]
        case .rain: return [0x334155, 0x1e293b, 0x0f172a]
        case .storm: return [0x3b0764, 0x1e1b4b, 0x0b0a1a]
        case .snow: return [0x475569, 0x52627a, 0x334155]
        case .fog: return [0x52525b, 0x475569, 0x3f3f46]
        case .night: return [0x020617, 0x0b1739, 0x1e3a5f]
        case .nightCloudy: return [0x1e293b, 0x111827, 0x0f172a]
        }
    }
}

public struct SkyBackground: View {
    private let sky: Sky

    public init(sky: Sky) {
        self.sky = sky
    }

    public var body: some View {
        LinearGradient(
            colors: sky.hexColors.map { hex in
                Color(
                    red: Double((hex >> 16) & 0xff) / 255,
                    green: Double((hex >> 8) & 0xff) / 255,
                    blue: Double(hex & 0xff) / 255
                )
            },
            startPoint: .top,
            endPoint: .bottom
        )
    }
}
