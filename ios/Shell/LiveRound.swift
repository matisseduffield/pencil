// The round being played, on the lock screen and in the Dynamic Island, as a Live Activity.
// The screens send what to show after each change, or nothing when no round is on (it was finished,
// deleted, or there is none), and this starts, updates or ends the Live Activity to match.
// It is drawn by the widget extension, ios/Widget. Nothing goes over the network: it changes only
// when a score is put in on this phone.
import ActivityKit
import Foundation

func liveNote(_ line: String) {
    let file = FileManager.default.urls(for: .documentDirectory, in: .userDomainMask)[0].appendingPathComponent("live.txt")
    let old = (try? String(contentsOf: file, encoding: .utf8)) ?? ""
    try? (old + line + "\n").write(to: file, atomically: true, encoding: .utf8)
}

@MainActor
enum LiveRound {
    /// One change at a time, in the order the screens sent them.
    private static var queue: Task<Void, Never>?
    /// A round whose Live Activity the player took off the lock screen: it is not put back while the app runs.
    private static var off: String?
    /// Live Activities this app ended itself, as against ones the player swiped away.
    private static var ended: Set<String> = []
    /// Live Activities whose dismissal is being watched, including ones left running by an earlier launch.
    private static var watched: Set<String> = []

    static func show(_ card: [String: Any]?) {
        var next: (id: String, state: RoundAttributes.ContentState)?
        liveNote("show \(card != nil)")
        if let card, let id = card["id"] as? String,
           let data = try? JSONSerialization.data(withJSONObject: card),
           let state = try? JSONDecoder().decode(RoundAttributes.ContentState.self, from: data) {
            next = (id, state)
        }
        let before = queue
        queue = Task {
            await before?.value
            await apply(next)
        }
    }

    private static func apply(_ next: (id: String, state: RoundAttributes.ContentState)?) async {
        liveNote("apply \(next?.id ?? "nil") enabled=\(ActivityAuthorizationInfo().areActivitiesEnabled) existing=\(Activity<RoundAttributes>.activities.count)")
        var current: Activity<RoundAttributes>?
        for activity in Activity<RoundAttributes>.activities {
            if let next, activity.attributes.round == next.id, activity.activityState == .active, current == nil {
                current = activity
            } else {
                ended.insert(activity.id)
                await activity.end(nil, dismissalPolicy: .immediate)
            }
        }
        guard let next else { return }
        let content = ActivityContent(state: next.state, staleDate: nil)
        if let current {
            liveNote("update existing")
            watch(current)
            await current.update(content)
            return
        }
        guard ActivityAuthorizationInfo().areActivitiesEnabled,
              off != next.id else { return }
        do {
            let activity = try Activity.request(attributes: RoundAttributes(round: next.id), content: content)
            LivePreview.render(next.state)
            liveNote("started \(activity.id) state=\(activity.activityState) count=\(Activity<RoundAttributes>.activities.count)")
            watch(activity)
        } catch {
            liveNote("request failed: \(error)")
        }
    }

    /// If the player swipes it away, it stays away for the rest of that round.
    private static func watch(_ activity: Activity<RoundAttributes>) {
        guard watched.insert(activity.id).inserted else { return }
        let id = activity.attributes.round
        Task {
            for await state in activity.activityStateUpdates where state == .dismissed {
                // Ended here first means the app took it away, not the player.
                if !ended.contains(activity.id) { off = id }
                return
            }
        }
    }
}
