// Pencil on Apple Watch: scores the round that is on in the iPhone app.
//
// A round is started on the phone, where there is room to choose a course and players. The watch shows
// that round a hole at a time and takes the scores (Screens.swift), keeps them itself and passes them to
// the phone (Store.swift). With no round on it says so. It has no screens of the phone's: a watch cannot
// show those, so these are drawn here to match them (Look.swift).
import SwiftUI

@main
struct PencilWatch: App {
    @StateObject private var store = Store.shared

    init() { Store.shared.start() }

    var body: some Scene {
        WindowGroup {
            Root()
                .environmentObject(store)
                .preferredColorScheme(.dark)
        }
    }
}
