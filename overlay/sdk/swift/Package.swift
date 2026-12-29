// swift-tools-version: 5.9
import PackageDescription

let package = Package(
    name: "VeklomNativeState",
    platforms: [.macOS(.v13), .iOS(.v16), .visionOS(.v1)],
    products: [
        .library(name: "VeklomNativeState", targets: ["VeklomNativeState"]),
    ],
    targets: [
        .target(name: "VeklomNativeState"),
        .testTarget(
            name: "VeklomNativeStateTests",
            dependencies: ["VeklomNativeState"]
        ),
    ]
)
