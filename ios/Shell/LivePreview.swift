// SCREENSHOT BRANCH ONLY: draws the Live Activity's own views (ios/Widget, copied in at build time) to
// pictures in Documents, because the simulator's screenshots leave out the lock screen and Dynamic Island.
import SwiftUI
import UIKit

@MainActor
enum LivePreview {
    static func render(_ s: RoundAttributes.ContentState) {
        let dir = FileManager.default.urls(for: .documentDirectory, in: .userDomainMask)[0]
        func save<V: View>(_ name: String, _ view: V) {
            let r = ImageRenderer(content: view.environment(\.colorScheme, .dark))
            r.scale = 3
            if let img = r.uiImage, let data = img.pngData() { try? data.write(to: dir.appendingPathComponent(name)) }
        }
        let wall = LinearGradient(colors: [Color(red: 0.16, green: 0.30, blue: 0.24), Color(red: 0.06, green: 0.09, blue: 0.13)], startPoint: .top, endPoint: .bottom)
        save("ios-lock-screen.png", ZStack(alignment: .top) {
            wall
            VStack(spacing: 0) {
                Text("Sunday 6 December").font(.system(size: 20, weight: .semibold)).foregroundStyle(.white.opacity(0.85)).padding(.top, 70)
                Text("12:48").font(.system(size: 96, weight: .bold, design: .rounded)).foregroundStyle(.white.opacity(0.9))
                Spacer()
                LockScreen(state: s)
                    .background(Ink.page)
                    .clipShape(RoundedRectangle(cornerRadius: 24, style: .continuous))
                    .padding(.horizontal, 12).padding(.bottom, 120)
            }
        }.frame(width: 402, height: 874))
        // Small: the hole to the left of the camera, your score to the right.
        save("ios-dynamic-island.png", ZStack(alignment: .top) {
            wall
            HStack {
                HStack(spacing: 4) {
                    Image(systemName: "flag.fill").foregroundStyle(Ink.accent)
                    Text("\(s.hole)").foregroundStyle(Ink.text)
                }.font(.system(size: 14, weight: .semibold))
                Spacer()
                Text(s.me.score).font(Ink.score(17)).foregroundStyle(Ink.text)
            }
            .padding(.horizontal, 16)
            .frame(width: 250, height: 37)
            .background(Capsule().fill(.black))
            .padding(.top, 11)
        }.frame(width: 402, height: 70))
        // Touch and hold: opened out.
        save("ios-dynamic-island-open.png", ZStack(alignment: .top) {
            wall
            VStack(alignment: .leading, spacing: 12) {
                HStack(alignment: .top) {
                    HoleLabel(state: s)
                    Spacer()
                    HStack(alignment: .firstTextBaseline, spacing: 6) {
                        Text(s.progress).font(.caption).foregroundStyle(Ink.dim)
                        Text(s.me.score).font(Ink.score(30)).foregroundStyle(Ink.text)
                    }
                }
                Strip(strip: s.strip, at: s.at)
                PartnersLine(players: s.others)
            }
            .padding(.horizontal, 24).padding(.vertical, 18)
            .frame(width: 382)
            .background(RoundedRectangle(cornerRadius: 46, style: .continuous).fill(.black))
            .padding(.top, 10)
        }.frame(width: 402, height: 200))
    }
}
