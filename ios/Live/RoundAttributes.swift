// What the lock screen shows while a round is on. Shared by the app, which starts and updates the
// Live Activity, and the widget extension, which draws it. The fields are the screens' `L.liveCard`.
import ActivityKit

struct RoundAttributes: ActivityAttributes {
    struct Player: Codable, Hashable {
        /// Cut to 14 characters by the screens.
        let name: String
        /// "+3", "E", "−2", "18 pts", or "–" before a score is in.
        let score: String
        /// Holes with a score.
        let thru: Int
    }

    struct ContentState: Codable, Hashable {
        let course: String
        /// The hole being played, counted from 1, and its par (0 when the card has none).
        let hole: Int
        let par: Int
        /// Holes in the round: 18, or 9.
        let holes: Int
        let me: Player
        /// Up to three partners.
        let others: [Player]
        /// Your card, a letter a hole in the order played (u p b d w n, or - before a score), and where the
        /// hole being played is in it.
        let strip: String
        let at: Int
    }

    /// The round this is, so a new round gets a new Live Activity and not the last one's.
    let round: String
}
