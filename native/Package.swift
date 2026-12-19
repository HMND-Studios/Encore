// swift-tools-version: 6.0
import PackageDescription

let package = Package(
    name: "Encore",
    platforms: [
        .macOS(.v15)
    ],
    products: [
        .executable(name: "Encore", targets: ["Encore"])
    ],
    targets: [
        .executableTarget(
            name: "Encore",
            path: "Sources/Encore",
            linkerSettings: [
                .linkedFramework("AppKit"),
                .linkedFramework("WebKit"),
                .linkedFramework("CoreAudio"),
                .linkedFramework("AudioToolbox"),
                .linkedFramework("AVFoundation"),
                .linkedFramework("Accelerate"),
                .linkedFramework("GameController"),
                .linkedFramework("CoreHaptics"),
                .linkedFramework("UniformTypeIdentifiers"),
                .linkedFramework("Carbon")
            ]
        ),
        .testTarget(name: "EncoreTests", dependencies: ["Encore"])
    ],
    swiftLanguageModes: [.v5]
)
