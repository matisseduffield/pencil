// The round on the lock screen and in the Dynamic Island: your score against par, the hole you are on,
// and your partners' scores. Drawn from what the app last sent (RoundAttributes); nothing here reads
// the round itself or goes online.
import ActivityKit
import SwiftUI
import WidgetKit

@main
struct PencilWidgets: WidgetBundle {
    var body: some Widget {
        RoundLiveActivity()
    }
}

private let accent = Color(red: 1, green: 0x8C / 255, blue: 0x4A / 255)
private let page = Color(red: 0x17 / 255, green: 0x17 / 255, blue: 0x19 / 255)
private let dim = Color(red: 0xA0 / 255, green: 0xA0 / 255, blue: 0xA3 / 255)

private extension RoundAttributes.ContentState {
    /// "thru 6", "all 18", or nothing yet.
    var progress: String {
        if me.thru == 0 { return "Not started" }
        if me.thru >= holes { return "all \(holes)" }
        return "thru \(me.thru)"
    }
    var holeLine: String { par > 0 ? "Hole \(hole) · Par \(par)" : "Hole \(hole)" }
}

struct RoundLiveActivity: Widget {
    var body: some WidgetConfiguration {
        ActivityConfiguration(for: RoundAttributes.self) { context in
            LockScreen(state: context.state)
                .activityBackgroundTint(page)
                .activitySystemActionForegroundColor(.white)
        } dynamicIsland: { context in
            let s = context.state
            return DynamicIsland {
                DynamicIslandExpandedRegion(.leading) {
                    VStack(alignment: .leading, spacing: 2) {
                        Text("Hole \(s.hole)").font(.headline)
                        if s.par > 0 { Text("Par \(s.par)").font(.caption).foregroundStyle(dim) }
                    }
                    .padding(.leading, 4)
                }
                DynamicIslandExpandedRegion(.trailing) {
                    VStack(alignment: .trailing, spacing: 2) {
                        Text(s.me.score).font(.title2.weight(.semibold)).foregroundStyle(accent)
                        Text(s.progress).font(.caption).foregroundStyle(dim)
                    }
                    .padding(.trailing, 4)
                }
                DynamicIslandExpandedRegion(.bottom) {
                    VStack(alignment: .leading, spacing: 4) {
                        Text(s.course).font(.caption).foregroundStyle(dim).lineLimit(1)
                        if !s.others.isEmpty { Partners(players: s.others) }
                    }
                    .frame(maxWidth: .infinity, alignment: .leading)
                    .padding(.horizontal, 4)
                }
            } compactLeading: {
                HStack(spacing: 3) {
                    Image(systemName: "flag.fill").foregroundStyle(accent)
                    Text("\(s.hole)")
                }
                .font(.caption.weight(.semibold))
            } compactTrailing: {
                Text(s.me.score).font(.caption.weight(.semibold)).foregroundStyle(accent)
            } minimal: {
                Text(s.me.score).font(.caption2.weight(.semibold)).foregroundStyle(accent)
            }
        }
    }
}

private struct LockScreen: View {
    let state: RoundAttributes.ContentState

    var body: some View {
        VStack(alignment: .leading, spacing: 6) {
            HStack {
                Text(state.course).lineLimit(1)
                Spacer(minLength: 8)
                Text(state.holeLine).fontWeight(.semibold).foregroundStyle(.white)
            }
            .font(.footnote)
            .foregroundStyle(dim)
            HStack(alignment: .firstTextBaseline) {
                Text(state.me.score)
                    .font(.system(size: 38, weight: .semibold, design: .rounded))
                    .foregroundStyle(accent)
                Text(state.progress).font(.subheadline).foregroundStyle(dim)
                Spacer(minLength: 8)
                if !state.others.isEmpty {
                    VStack(alignment: .trailing, spacing: 2) {
                        ForEach(state.others, id: \.self) { p in
                            HStack(spacing: 6) {
                                Text(p.name).foregroundStyle(dim).lineLimit(1)
                                Text(p.score).fontWeight(.semibold).foregroundStyle(.white)
                            }
                            .font(.caption)
                        }
                    }
                }
            }
        }
        .padding(16)
    }
}

private struct Partners: View {
    let players: [RoundAttributes.Player]

    var body: some View {
        HStack(spacing: 12) {
            ForEach(players, id: \.self) { p in
                HStack(spacing: 4) {
                    Text(p.name).foregroundStyle(dim).lineLimit(1)
                    Text(p.score).fontWeight(.semibold)
                }
            }
        }
        .font(.caption)
    }
}
