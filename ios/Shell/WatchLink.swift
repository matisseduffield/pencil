// The iPhone's side of Pencil on Apple Watch (ios/Watch).
//
// The screens send the round being played, in the small form a watch needs (`L.watchCard`), and this
// passes it to the watch; nothing when no round is on. Scores tapped on the watch come back here, each
// with a number that only rises. They are kept, on disk, until the screens say they have taken them
// (`watchSeen`), because they can arrive while the app is asleep with no screen to hand them to; the
// watch is then told the last number taken (`ack`) and stops sending those.
// It all goes straight between the two devices (WatchConnectivity): no server, nothing over the internet.
import Foundation
import WatchConnectivity

final class WatchLink: NSObject, WCSessionDelegate {
    static let shared = WatchLink()

    /// Hands watch scores to the screens. Set by the shell once there is a page to take them.
    var deliver: (([[String: Any]]) -> Void)?
    /// A watch was paired, or Pencil was put on it or taken off: the screens are told again.
    var changed: (() -> Void)?

    private let keep = UserDefaults.standard
    /// Scores from the watch the screens have not yet taken, lowest number first.
    private var waiting: [[String: Any]] = []
    /// The highest number the screens have taken.
    private var ack: Double = 0
    /// The round as the screens last sent it, as text; empty for no round, nothing if not yet said.
    private var card: String?

    private override init() {
        super.init()
        ack = keep.double(forKey: "watch.ack")
        waiting = (keep.array(forKey: "watch.waiting") as? [[String: Any]]) ?? []
    }

    /// Call once, as the app starts: scores can arrive before any screen exists.
    func start() {
        guard WCSession.isSupported() else { return }
        WCSession.default.delegate = self
        WCSession.default.activate()
    }

    /// Whether a paired watch has Pencil on it. Without one the screens send nothing.
    var hasWatch: Bool {
        guard WCSession.isSupported(), WCSession.default.delegate != nil else { return false }
        let session = WCSession.default
        return session.activationState == .activated && session.isPaired && session.isWatchAppInstalled
    }

    // MARK: From the screens

    /// The round being played, or nothing when none is on.
    func show(_ round: [String: Any]?) {
        if let round, let data = try? JSONSerialization.data(withJSONObject: round), let text = String(data: data, encoding: .utf8) {
            card = text
        } else {
            card = ""
        }
        push()
    }

    /// The screens have taken every watch score up to this number.
    func seen(_ n: Double) {
        guard n > ack else { return }
        ack = n
        keep.set(ack, forKey: "watch.ack")
        waiting.removeAll { Self.number($0) <= ack }
        keep.set(waiting, forKey: "watch.waiting")
        push()
    }

    /// The page has just started (or started again): anything still waiting goes to it.
    func flush() {
        if !waiting.isEmpty { deliver?(waiting) }
    }

    // MARK: The watch

    private static func number(_ edit: [String: Any]) -> Double { (edit["n"] as? NSNumber)?.doubleValue ?? 0 }

    private func push() {
        guard hasWatch else { return }
        var context: [String: Any] = ["ack": ack]
        if let card { context["card"] = card }
        try? WCSession.default.updateApplicationContext(context)
    }

    /// Scores from the watch. It sends everything it has not had confirmed, so most of a message may be
    /// here already: only numbers not seen before are kept.
    private func take(_ message: [String: Any]) {
        guard let edits = message["edits"] as? [[String: Any]] else { return }
        var have = Set(waiting.map { Self.number($0) })
        var added = false
        for edit in edits {
            let n = Self.number(edit)
            guard n > ack, !have.contains(n), edit["round"] is String else { continue }
            // Only what an edit is made of: a number, a round, a player, a hole, a score, a time, a flag.
            var clean: [String: Any] = ["n": n, "round": edit["round"] as? String ?? ""]
            for key in ["p", "h", "v", "at"] { if let value = edit[key] as? NSNumber { clean[key] = value.doubleValue } }
            if edit["done"] as? Bool == true { clean["done"] = true }
            waiting.append(clean)
            have.insert(n)
            added = true
        }
        guard added else { return }
        waiting.sort { Self.number($0) < Self.number($1) }
        // (A watch out of reach for a whole round sends at most a few hundred.)
        if waiting.count > 2000 { waiting.removeFirst(waiting.count - 2000) }
        keep.set(waiting, forKey: "watch.waiting")
        deliver?(waiting)
    }

    func session(_ session: WCSession, activationDidCompleteWith activationState: WCSessionActivationState, error: Error?) {
        DispatchQueue.main.async {
            self.changed?()
            self.push()
        }
    }

    // An iPhone can have more than one watch: when the one in use changes, connect to the new one.
    func sessionDidBecomeInactive(_ session: WCSession) {}
    func sessionDidDeactivate(_ session: WCSession) { session.activate() }

    func sessionWatchStateDidChange(_ session: WCSession) {
        DispatchQueue.main.async {
            self.changed?()
            self.push()
        }
    }

    func session(_ session: WCSession, didReceiveUserInfo userInfo: [String: Any] = [:]) {
        DispatchQueue.main.async { self.take(userInfo) }
    }

    func session(_ session: WCSession, didReceiveMessage message: [String: Any]) {
        DispatchQueue.main.async { self.take(message) }
    }
}
