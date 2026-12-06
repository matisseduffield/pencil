// SCREENSHOT BRANCH ONLY: draws the Live Activity's own views (copied from ios/Widget at build time) to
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
        let wall = LinearGradient(colors: [Color(red: 0.12, green: 0.25, blue: 0.2), Color(red: 0.05, green: 0.07, blue: 0.12)], startPoint: .top, endPoint: .bottom)
        // The lock screen: clock above, the Live Activity below it, as iOS places it.
        save("ios-lock-screen.png", ZStack(alignment: .top) {
            wall
            VStack(spacing: 0) {
                Text("Sunday 6 December").font(.system(size: 20, weight: .semibold)).foregroundStyle(.white.opacity(0.85)).padding(.top, 70)
                Text("12:48").font(.system(size: 96, weight: .bold, design: .rounded)).foregroundStyle(.white.opacity(0.9))
                Spacer()
                LockScreen(state: s)
                    .background(Color(red: 0x17 / 255, green: 0x17 / 255, blue: 0x19 / 255))
                    .clipShape(RoundedRectangle(cornerRadius: 24, style: .continuous))
                    .padding(.horizontal, 14).padding(.bottom, 120)
            }
        }.frame(width: 402, height: 874))
        // The Dynamic Island, small: hole on the left of the camera, score on the right.
        save("ios-dynamic-island.png", ZStack(alignment: .top) {
            Color(red: 0x17 / 255, green: 0x17 / 255, blue: 0x19 / 255)
            HStack {
                HStack(spacing: 3) {
                    Image(systemName: "flag.fill").foregroundStyle(Color(red: 1, green: 0x8C / 255, blue: 0x4A / 255))
                    Text("\(s.hole)").foregroundStyle(.white)
                }.font(.caption.weight(.semibold))
                Spacer()
                Text(s.me.score).font(.caption.weight(.semibold)).foregroundStyle(Color(red: 1, green: 0x8C / 255, blue: 0x4A / 255))
            }
            .padding(.horizontal, 16)
            .frame(width: 250, height: 37)
            .background(Capsule().fill(.black))
            .padding(.top, 11)
        }.frame(width: 402, height: 90))
        // Touch and hold: the Dynamic Island opened out.
        save("ios-dynamic-island-open.png", ZStack(alignment: .top) {
            Color(red: 0x17 / 255, green: 0x17 / 255, blue: 0x19 / 255)
            VStack(alignment: .leading, spacing: 8) {
                HStack(alignment: .top) {
                    VStack(alignment: .leading, spacing: 2) {
                        Text("Hole \(s.hole)").font(.headline).foregroundStyle(.white)
                        if s.par > 0 { Text("Par \(s.par)").font(.caption).foregroundStyle(.gray) }
                    }
                    Spacer()
                    VStack(alignment: .trailing, spacing: 2) {
                        Text(s.me.score).font(.title2.weight(.semibold)).foregroundStyle(Color(red: 1, green: 0x8C / 255, blue: 0x4A / 255))
                        Text("thru \(s.me.thru)").font(.caption).foregroundStyle(.gray)
                    }
                }
                Text(s.course).font(.caption).foregroundStyle(.gray)
                Partners(players: s.others).foregroundStyle(.white)
            }
            .padding(.horizontal, 22).padding(.vertical, 16)
            .frame(width: 380)
            .background(RoundedRectangle(cornerRadius: 44, style: .continuous).fill(.black))
            .padding(.top, 10)
        }.frame(width: 402, height: 190))
    }
}
