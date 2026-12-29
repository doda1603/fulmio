// swift-tools-version: 5.10
import PackageDescription

let package = Package(
    name: "WidgetCore",
    platforms: [.macOS(.v14)],
    products: [.library(name: "WidgetCore", targets: ["WidgetCore"])],
    targets: [
        .target(name: "WidgetCore"),
        .executableTarget(name: "widget-preview", dependencies: ["WidgetCore"]),
        .testTarget(name: "WidgetCoreTests", dependencies: ["WidgetCore"]),
    ]
)
