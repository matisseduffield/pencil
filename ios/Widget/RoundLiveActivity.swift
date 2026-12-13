// The round on the lock screen and in the Dynamic Island, in Pencil's own look: your score against par in
// the card's serif, your partners beside it, and your card as a strip of coloured holes in the order played.
// Drawn from what the app last sent (RoundAttributes); nothing here reads the round itself or goes online.
import ActivityKit
import SwiftUI
import WidgetKit

@main
struct PencilWidgets: WidgetBundle {
    var body: some Widget {
        RoundLiveActivity()
    }
}

/// Pencil's colours (src/app.css, src/lib.js).
enum Ink {
    static let page = Color(red: 0x17 / 255, green: 0x17 / 255, blue: 0x19 / 255)
    static let text = Color(red: 0xEA / 255, green: 0xEA / 255, blue: 0xEA / 255)
    static let dim = Color(red: 0xA0 / 255, green: 0xA0 / 255, blue: 0xA3 / 255)
    static let accent = Color(red: 0xFF / 255, green: 0x8C / 255, blue: 0x4A / 255)
    static let empty = Color(red: 0x33 / 255, green: 0x33 / 255, blue: 0x36 / 255)

    /// A hole of the strip: u under par, p par, b bogey, d double, w worse, n no par, - not yet.
    static func hole(_ c: Character) -> Color {
        switch c {
        case "u": return Color(red: 0x6A / 255, green: 0xA8 / 255, blue: 0xF0 / 255)
        case "p": return Color(red: 0x4D / 255, green: 0xBB / 255, blue: 0x7F / 255)
        case "b": return Color(red: 0xE9 / 255, green: 0xB9 / 255, blue: 0x49 / 255)
        case "d": return Color(red: 0xEF / 255, green: 0x8A / 255, blue: 0x4C / 255)
        case "w": return Color(red: 0xEC / 255, green: 0x6A / 255, blue: 0x6E / 255)
        case "n": return Color(red: 0x6E / 255, green: 0x6E / 255, blue: 0x72 / 255)
        default: return empty
        }
    }

    static func score(_ size: CGFloat) -> Font { .system(size: size, weight: .regular, design: .serif) }
}

extension RoundAttributes.ContentState {
    /// "thru 6", "all 18", or not started.
    var progress: String {
        if me.thru == 0 { return "not started" }
        if me.thru >= holes { return "all \(holes)" }
        return "thru \(me.thru)"
    }
}

struct RoundLiveActivity: Widget {
    var body: some WidgetConfiguration {
        ActivityConfiguration(for: RoundAttributes.self) { context in
            LockScreen(state: context.state)
                .activityBackgroundTint(Ink.page)
                .activitySystemActionForegroundColor(Ink.text)
        } dynamicIsland: { context in
            let s = context.state
            return DynamicIsland {
                DynamicIslandExpandedRegion(.leading) {
                    HoleLabel(state: s).padding(.leading, 6).padding(.top, 2)
                }
                DynamicIslandExpandedRegion(.trailing) {
                    HStack(alignment: .firstTextBaseline, spacing: 6) {
                        Text(s.progress).font(.caption).foregroundStyle(Ink.dim)
                        Text(s.me.score).font(Ink.score(30)).foregroundStyle(Ink.text)
                    }
                    .padding(.trailing, 6)
                }
                DynamicIslandExpandedRegion(.bottom) {
                    VStack(alignment: .leading, spacing: 10) {
                        Strip(strip: s.strip, at: s.at)
                        if !s.others.isEmpty { PartnersLine(players: s.others) }
                    }
                    .padding(.horizontal, 6).padding(.top, 4)
                }
            } compactLeading: {
                HStack(spacing: 4) {
                    Image(systemName: "flag.fill").foregroundStyle(Ink.accent)
                    Text("\(s.hole)").foregroundStyle(Ink.text)
                }
                .font(.system(size: 14, weight: .semibold))
            } compactTrailing: {
                Text(s.me.score).font(Ink.score(17)).foregroundStyle(Ink.text)
            } minimal: {
                Text(s.me.score).font(Ink.score(15)).foregroundStyle(Ink.text).minimumScaleFactor(0.6)
            }
            .keylineTint(Ink.accent)
        }
    }
}

/// "Hole 14", with its par under it.
struct HoleLabel: View {
    let state: RoundAttributes.ContentState
    var body: some View {
        VStack(alignment: .leading, spacing: 1) {
            HStack(spacing: 5) {
                Image(systemName: "flag.fill").font(.caption).foregroundStyle(Ink.accent)
                Text("Hole \(state.hole)").font(.headline).foregroundStyle(Ink.text)
            }
            if state.par > 0 { Text("Par \(state.par)").font(.caption).foregroundStyle(Ink.dim) }
        }
    }
}

struct LockScreen: View {
    let state: RoundAttributes.ContentState

    var body: some View {
        VStack(alignment: .leading, spacing: 12) {
            HStack(spacing: 6) {
                Image(systemName: "flag.fill").font(.caption).foregroundStyle(Ink.accent)
                Text(state.course).foregroundStyle(Ink.dim).lineLimit(1)
                Spacer(minLength: 8)
                Text("Hole \(state.hole)").fontWeight(.semibold).foregroundStyle(Ink.text)
                if state.par > 0 { Text("Par \(state.par)").foregroundStyle(Ink.dim) }
            }
            .font(.subheadline)
            HStack(alignment: .lastTextBaseline, spacing: 0) {
                VStack(alignment: .leading, spacing: 0) {
                    Text(state.me.score).font(Ink.score(44)).foregroundStyle(Ink.text)
                    Text(state.progress).font(.caption).foregroundStyle(Ink.dim)
                }
                Spacer(minLength: 12)
                HStack(alignment: .lastTextBaseline, spacing: 18) {
                    ForEach(state.others, id: \.self) { p in
                        VStack(alignment: .trailing, spacing: 0) {
                            Text(p.score).font(Ink.score(24)).foregroundStyle(Ink.text)
                            Text(p.name).font(.caption).foregroundStyle(Ink.dim).lineLimit(1)
                        }
                    }
                }
            }
            Strip(strip: state.strip, at: state.at)
        }
        .padding(.horizontal, 18).padding(.vertical, 16)
    }
}

/// Your card in the order played, a bar a hole, in the app's colours; the hole being played stands taller.
struct Strip: View {
    let strip: String
    let at: Int

    var body: some View {
        let holes = Array(strip)
        HStack(alignment: .center, spacing: 3) {
            ForEach(Array(holes.enumerated()), id: \.offset) { i, c in
                let here = i == at
                RoundedRectangle(cornerRadius: 2, style: .continuous)
                    .fill(here && c == "-" ? Ink.text : Ink.hole(c))
                    .frame(height: here ? 10 : 6)
                    // A little more room between the nines.
                    .padding(.leading, i == 9 && holes.count == 18 ? 4 : 0)
            }
        }
        .frame(height: 10)
        .accessibilityLabel("\(holes.filter { $0 != "-" }.count) holes scored")
    }
}

/// "Jo E   Alex +3", for the Dynamic Island.
struct PartnersLine: View {
    let players: [RoundAttributes.Player]

    var body: some View {
        HStack(spacing: 14) {
            ForEach(players, id: \.self) { p in
                HStack(alignment: .firstTextBaseline, spacing: 5) {
                    Text(p.name).font(.caption).foregroundStyle(Ink.dim).lineLimit(1)
                    Text(p.score).font(Ink.score(16)).foregroundStyle(Ink.text)
                }
            }
        }
    }
}
