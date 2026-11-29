import UIKit

/// Pencil on iPhone: the screens, kept in the app.
///
/// The screens are the folder `web` in the app, which is `ios/bundle/web`: a copy of `web/` made and
/// checked by scripts/ios-bundle.mjs. What they can ask of the app is in Shell.swift: the share sheet,
/// a tick on score keys, the camera in the scan screen's frame, the phone's position for nearby
/// courses, and keeping the screen on while scoring. Nothing else.
enum App {
    static let config = ShellConfig(
        bridge: "pencilApp",
        host: "pencil",
        root: "/",
        start: "/",
        background: UIColor(named: "Page") ?? UIColor(red: 0x17 / 255, green: 0x17 / 255, blue: 0x19 / 255, alpha: 1)
    )
}
