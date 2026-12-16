// What the watch knows and how it reaches the phone.
//
// The phone is the home of the round. It sends the watch a small copy (Card) whenever the round changes,
// and nothing when no round is on. A score tapped here is saved on the watch at once and shown at once;
// it is then passed to the phone, again and again if need be, until the phone's next copy says it has it
// (`ack`). So scoring works with the phone in the bag or out of reach, and nothing is lost on the way.
// Everything goes straight between the two devices (WatchConnectivity): no server, no internet.
import Foundation
import WatchConnectivity
import WatchKit

final class Store: NSObject, ObservableObject, WCSessionDelegate {
    static let shared = Store()

    /// The round to show: the phone's copy with this watch's unsent scores on top. Nothing: no round is on.
    @Published private(set) var card: Card?
    /// A round finished here, shown as saved until the phone takes the round away.
    @Published private(set) var finished: String?

    /// The round as the phone last sent it.
    private var base: Card?
    /// Scores the phone has not yet said it has.
    private var pending: [Edit] = []
    /// The last edit's number.
    private var last: Double = 0
    private let keep = UserDefaults.standard

    private override init() {
        super.init()
        if let data = keep.data(forKey: "card") { base = try? JSONDecoder().decode(Card.self, from: data) }
        if let data = keep.data(forKey: "pending") { pending = (try? JSONDecoder().decode([Edit].self, from: data)) ?? [] }
        last = keep.double(forKey: "last")
        finished = keep.string(forKey: "finished")
        #if DEBUG
        if let demo = Demo.card() { base = demo; pending = []; finished = Demo.has("-saved") ? demo.id : nil }
        if Demo.has("-demo") && Demo.card() == nil { base = nil; pending = []; finished = nil }
        #endif
        show()
    }

    /// Call once, as the app starts.
    func start() {
        #if DEBUG
        if Demo.has("-demo") { return }
        #endif
        guard WCSession.isSupported() else { return }
        WCSession.default.delegate = self
        WCSession.default.activate()
    }

    // MARK: Scoring

    /// A score for a player on a hole (its place in the order played); 0 takes it away.
    func score(player p: Int, hole k: Int, value v: Int) {
        guard let card, card.players.indices.contains(p), card.holes.indices.contains(k) else { return }
        add(Edit(n: number(), round: card.id, p: p, h: card.holes[k].i, v: max(0, min(30, v)), at: now(), done: false))
    }

    /// Finish the round. The phone does the finishing; until it has, the round shows as saved here.
    func finish() {
        guard let card else { return }
        finished = card.id
        keep.set(card.id, forKey: "finished")
        add(Edit(n: number(), round: card.id, p: 0, h: 0, v: 0, at: now(), done: true))
    }

    private func add(_ edit: Edit) {
        pending.append(edit)
        save()
        show()
        push()
    }

    private func now() -> Double { (Date().timeIntervalSince1970 * 1000).rounded() }

    private func number() -> Double {
        last = max(last + 1, now())
        keep.set(last, forKey: "last")
        return last
    }

    private func show() {
        let next = base?.applying(pending)
        if next != card { card = next }
        if let finished, finished != base?.id {
            self.finished = nil
            keep.removeObject(forKey: "finished")
        }
    }

    private func save() {
        if let base, let data = try? JSONEncoder().encode(base) { keep.set(data, forKey: "card") } else { keep.removeObject(forKey: "card") }
        if let data = try? JSONEncoder().encode(pending) { keep.set(data, forKey: "pending") }
    }

    // MARK: The phone

    /// Everything not yet confirmed goes each time; the phone leaves out what it already has, by number.
    private func push() {
        let session = WCSession.default
        guard WCSession.isSupported(), session.delegate != nil, session.activationState == .activated, !pending.isEmpty else { return }
        let message: [String: Any] = ["edits": pending.map { $0.plist }]
        // Kept by the system until the phone app next runs, even if this app is closed first.
        session.outstandingUserInfoTransfers.forEach { $0.cancel() }
        session.transferUserInfo(message)
        // And at once, where the phone can be reached: this wakes the phone app if it is asleep.
        if session.isReachable { session.sendMessage(message, replyHandler: nil, errorHandler: nil) }
    }

    /// What the phone last sent: `card` (the round as text, or empty for none) and `ack`, the number of
    /// the last score it has taken.
    private func take(_ context: [String: Any]) {
        if let text = context["card"] as? String {
            base = text.isEmpty ? nil : (try? JSONDecoder().decode(Card.self, from: Data(text.utf8)))
        }
        if let ack = (context["ack"] as? NSNumber)?.doubleValue {
            pending.removeAll { $0.n <= ack }
        }
        save()
        show()
        push()
    }

    func session(_ session: WCSession, activationDidCompleteWith activationState: WCSessionActivationState, error: Error?) {
        let context = session.receivedApplicationContext
        DispatchQueue.main.async {
            if !context.isEmpty { self.take(context) } else { self.push() }
        }
    }

    func session(_ session: WCSession, didReceiveApplicationContext applicationContext: [String: Any]) {
        DispatchQueue.main.async { self.take(applicationContext) }
    }

    func sessionReachabilityDidChange(_ session: WCSession) {
        DispatchQueue.main.async { self.push() }
    }
}

#if DEBUG
/// For pictures in the simulator, which has no phone beside it: `-demo group|solo|four|last|none` starts
/// with a made-up round and leaves the phone out of it. Not in a release build.
enum Demo {
    static let args = ProcessInfo.processInfo.arguments

    static func has(_ flag: String) -> Bool { args.contains(flag) }

    static func value(_ flag: String) -> String? {
        guard let at = args.firstIndex(of: flag), at + 1 < args.count else { return nil }
        return args[at + 1]
    }

    static func number(_ flag: String) -> Int? { value(flag).flatMap { Int($0) } }

    static func card() -> Card? {
        guard let kind = value("-demo"), kind != "none" else { return nil }
        let par = [4, 4, 3, 5, 4, 4, 3, 4, 5, 4, 3, 5, 4, 4, 3, 4, 4, 5]
        let len = [406, 381, 177, 535, 440, 388, 173, 412, 560, 399, 187, 545, 420, 373, 163, 433, 396, 570]
        let holes = par.indices.map { Card.Hole(i: $0, n: $0 + 1, par: par[$0], len: len[$0]) }
        func row(_ scores: [Int]) -> [Int] { scores + Array(repeating: 0, count: 18 - scores.count) }
        let sam = [4, 5, 3, 5, 4, 5], jo = [5, 4, 4, 6, 4, 4], alex = [4, 4, 3, 3, 5, 4]
        var players = [Card.Player(name: "Sam", me: true, s: row(sam), shots: nil)]
        switch kind {
        case "solo": break
        case "four":
            players = [
                Card.Player(name: "Sam", me: true, s: row(sam + [3, 5, 6, 5, 4, 5]), shots: nil),
                Card.Player(name: "Jo", me: false, s: row(jo + [4, 5, 6, 5, 4, 7]), shots: nil),
                Card.Player(name: "Alex", me: false, s: row(alex + [3, 4, 5, 4, 3, 6]), shots: nil),
                Card.Player(name: "Charlotte", me: false, s: row([6, 5, 4, 6, 5, 6, 4, 5, 7, 5, 4]), shots: nil),
            ]
        case "last":
            players = [
                Card.Player(name: "Sam", me: true, s: [4, 5, 3, 5, 4, 5, 3, 4, 6, 5, 3, 5, 5, 4, 4, 5, 5, 6], shots: nil),
                Card.Player(name: "Jo", me: false, s: [5, 4, 4, 6, 4, 4, 4, 5, 6, 5, 4, 7, 5, 5, 3, 5, 5, 5], shots: nil),
                Card.Player(name: "Alex", me: false, s: [4, 4, 3, 3, 5, 4, 2, 4, 5, 5, 3, 5, 4, 5, 3, 5, 4, 7], shots: nil),
            ]
        default:
            players += [Card.Player(name: "Jo", me: false, s: row(jo), shots: nil), Card.Player(name: "Alex", me: false, s: row(alex), shots: nil)]
        }
        var card = Card(id: "demo", course: "Riverside", stableford: false, unit: "yd", at: 0, holes: holes, players: players)
        // `-scored 2`: the first players already have a score on the hole being played.
        if let scored = number("-scored") {
            let k = card.playing
            for (p, v) in zip(0..<scored, [3, 4, 2, 5]) where card.players.indices.contains(p) { card.players[p].s[k] = v }
        }
        return card
    }
}
#endif
