import AppKit
import SwiftUI
import WidgetCore

// Renders every widget size to PNG files, usage: swift run widget-preview <directory>

let target = URL(fileURLWithPath: CommandLine.arguments.dropFirst().first ?? ".")
let now = ISO8601DateFormatter().date(from: "2026-10-31T12:30:00Z")!

var warned = WeatherSnapshot.sample
warned.warning = "Windböen"
warned.code = 95
warned.condition = "Gewitter"

var night = WeatherSnapshot.sample
night.code = 0
night.isDay = false
night.condition = "klar"
night.temperature = -0.4

let cases: [(String, WeatherWidgetState)] = [
    ("sample", .ready(.sample, staleSince: nil)),
    ("warning", .ready(warned, staleSince: nil)),
    ("night-stale", .ready(night, staleSince: now)),
    ("no-token", .needsToken),
]
let sizes: [(String, WeatherWidgetSize, CGSize)] = [
    ("small", .small, CGSize(width: 158, height: 158)),
    ("medium", .medium, CGSize(width: 338, height: 158)),
    ("large", .large, CGSize(width: 338, height: 354)),
]

@MainActor func render() throws {
    try FileManager.default.createDirectory(at: target, withIntermediateDirectories: true)
    for (caseName, state) in cases {
        for (sizeName, size, frame) in sizes {
            let view = WeatherWidgetView(state: state, size: size, now: now)
                .padding(16)
                .frame(width: frame.width, height: frame.height)
                .background(SkyBackground(sky: state.sky))
                .clipShape(RoundedRectangle(cornerRadius: 22, style: .continuous))
            let renderer = ImageRenderer(content: view)
            renderer.scale = 2
            guard let image = renderer.cgImage,
                  let png = NSBitmapImageRep(cgImage: image).representation(using: .png, properties: [:]) else {
                throw CocoaError(.fileWriteUnknown)
            }
            try png.write(to: target.appendingPathComponent("\(caseName)-\(sizeName).png"))
        }
    }
}

try MainActor.assumeIsolated {
    try render()
}
