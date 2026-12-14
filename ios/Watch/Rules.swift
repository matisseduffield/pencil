// The round as the watch holds it, and the few rules it needs to score it without the phone.
//
// The card is what the phone's screens send (`L.watchCard` in src/lib.js): the holes in the order played and
// every player's scores in that order. The rules here are the phone's own, written again in Swift, and
// ios/WatchCheck runs them against answers worked out by src/lib.js (scripts/watch-fixtures.mjs), so the
// two cannot drift apart. Foundation only: no screens in this file.
import Foundation

struct Card: Codable, Equatable {
    struct Hole: Codable, Equatable {
        /// Where the hole is on the card, counted from 0, and its number.
        let i: Int
        let n: Int
        /// 0 when the card has none.
        let par: Int
        /// In the player's units; 0 when the card has none.
        let len: Int
    }

    struct Player: Codable, Equatable {
        let name: String
        let me: Bool
        /// A score a hole in the order played; 0 before one is in.
        var s: [Int]
        /// Stableford only: the shots this player gets on each hole.
        let shots: [Int]?
    }

    /// The round this is.
    let id: String
    let course: String
    let stableford: Bool
    /// "yd" or "m".
    let unit: String
    /// Where the hole being played is, in the order played.
    let at: Int
    let holes: [Hole]
    var players: [Player]
}

/// A score tapped on the watch, kept until the phone says it has it.
struct Edit: Codable, Equatable {
    /// Rises with every edit, on this watch and after a reinstall: the time in milliseconds, or one more
    /// than the last. (A Double: an Int is 32 bits on a watch.)
    let n: Double
    let round: String
    /// The player, the hole's place on the card, and the score (0 takes it away).
    let p: Int
    let h: Int
    let v: Int
    /// When it was tapped, in milliseconds.
    let at: Double
    /// Finish the round: p, h and v mean nothing.
    let done: Bool

    /// As it travels to the phone.
    var plist: [String: Any] {
        done ? ["n": n, "round": round, "done": true, "at": at]
             : ["n": n, "round": round, "p": p, "h": h, "v": v, "at": at]
    }
}

/// One score of the row a player picks from.
struct Key: Equatable, Identifiable {
    enum Kind: Equatable { case score, pickUp, more }
    let kind: Kind
    /// The score a tap gives.
    let value: Int
    /// What the key shows: the score, or "+" for one more.
    let label: String
    /// "Par", "Birdie", "2 pts", "Pick up", "More"; nothing where the hole has no par.
    let word: String
    var id: Int { kind == .more ? 0 : value }
}

enum Rules {
    static let dash = "\u{2013}"

    /// How a score stands against its par, as a letter: u under, p par, b bogey, d double, w worse,
    /// n a score on a hole with no par, - no score yet. The colours are in Look.swift.
    static func tone(_ score: Int, par: Int) -> Character {
        if score <= 0 { return "-" }
        if par <= 0 { return "n" }
        switch score - par {
        case ..<0: return "u"
        case 0: return "p"
        case 1: return "b"
        case 2: return "d"
        default: return "w"
        }
    }

    /// "Ace", "Birdie", "Par", "Bogey"; past a triple, "+4".
    static func word(_ score: Int, par: Int) -> String {
        if score == 1 { return "Ace" }
        let d = score - par
        switch d {
        case -3: return "Albatross"
        case -2: return "Eagle"
        case -1: return "Birdie"
        case 0: return "Par"
        case 1: return "Bogey"
        case 2: return "Double"
        case 3: return "Triple"
        default: return d > 0 ? "+\(d)" : "\(d)"
        }
    }

    /// "+4", "−1" (a real minus sign) or "E".
    static func versus(_ n: Int) -> String {
        if n == 0 { return "E" }
        return n > 0 ? "+\(n)" : "\u{2212}\(-n)"
    }

    /// Stableford: net par is 2 points, one better 3, one worse 1; never less than nothing.
    static func points(_ score: Int, par: Int, shots: Int) -> Int? {
        if score <= 0 || par <= 0 { return nil }
        return max(0, par + shots + 2 - score)
    }

    static func pts(_ n: Int) -> String { "\(n) \(n == 1 ? "pt" : "pts")" }
}

extension Card {
    /// The player wearing the watch.
    var mine: Int { players.firstIndex(where: { $0.me }) ?? 0 }

    func score(_ p: Int, _ k: Int) -> Int {
        guard players.indices.contains(p), players[p].s.indices.contains(k) else { return 0 }
        return players[p].s[k]
    }

    func shots(_ p: Int, _ k: Int) -> Int {
        guard stableford, players.indices.contains(p), let all = players[p].shots, all.indices.contains(k) else { return 0 }
        return all[k]
    }

    /// Holes this player has a score on.
    func thru(_ p: Int) -> Int { holes.indices.filter { score(p, $0) > 0 }.count }

    func strokes(_ p: Int) -> Int { holes.indices.reduce(0) { $0 + score(p, $1) } }

    /// Against par over the holes scored; nothing if one of them has no par.
    func over(_ p: Int) -> Int? {
        var total = 0
        for k in holes.indices where score(p, k) > 0 {
            if holes[k].par <= 0 { return nil }
            total += score(p, k) - holes[k].par
        }
        return total
    }

    func points(_ p: Int) -> (total: Int, thru: Int) {
        var total = 0, thru = 0
        for k in holes.indices {
            if let n = Rules.points(score(p, k), par: holes[k].par, shots: shots(p, k)) { total += n; thru += 1 }
        }
        return (total, thru)
    }

    /// Where a player stands, as the lock screen says it: "+3", "E", "−2", "18 pts", strokes where a hole
    /// has no par, or a dash before a score is in.
    func standing(_ p: Int) -> String {
        if stableford {
            let got = points(p)
            return got.thru > 0 ? Rules.pts(got.total) : Rules.dash
        }
        if thru(p) == 0 { return Rules.dash }
        if let over = over(p) { return Rules.versus(over) }
        return String(strokes(p))
    }

    /// A player's card as letters, a hole each in the order played (Rules.tone).
    func strip(_ p: Int) -> String {
        String(holes.indices.map { Rules.tone(score(p, $0), par: holes[$0].par) })
    }

    /// Holes anyone has a score on.
    var played: Int {
        holes.indices.filter { k in players.indices.contains { score($0, k) > 0 } }.count
    }

    var everyoneDone: Bool {
        players.indices.allSatisfy { p in holes.indices.allSatisfy { score(p, $0) > 0 } }
    }

    /// The hole to open on: the one after the last hole anyone has scored, as on the lock screen.
    var playing: Int {
        var last = -1
        for k in holes.indices where players.indices.contains(where: { score($0, k) > 0 }) { last = k }
        return min(max(holes.count - 1, 0), last + 1)
    }

    /// After a score goes in: the next player on this hole still without one, or nobody.
    func nextPlayer(_ k: Int, after p: Int) -> Int? {
        let n = players.count
        for step in 1..<max(n, 1) {
            let c = (p + step) % n
            if score(c, k) == 0 { return c }
        }
        return nil
    }

    /// The row of scores for one player on one hole, as the phone has it: every score from an ace to four
    /// over, par in the middle; in Stableford the score that earns nothing, where it is past those; and a
    /// last key that adds a stroke.
    func keys(_ p: Int, _ k: Int) -> [Key] {
        guard holes.indices.contains(k) else { return [] }
        let par = holes[k].par, base = par > 0 ? par : 4, top = base + 4, current = score(p, k), given = shots(p, k)
        var out: [Key] = []
        for v in 1...top {
            var word = ""
            if par > 0 {
                word = stableford ? Rules.pts(Rules.points(v, par: par, shots: given) ?? 0) : Rules.word(v, par: par)
            }
            out.append(Key(kind: .score, value: v, label: String(v), word: word))
        }
        let wipe = par > 0 && stableford ? par + 2 + given : 0
        if wipe > top { out.append(Key(kind: .pickUp, value: wipe, label: String(wipe), word: "Pick up")) }
        let next = min(30, max(top, current) + 1)
        let past = current > top && !(stableford && current == wipe)
        out.append(Key(kind: .more, value: next, label: past ? String(current) : "+", word: past ? "Add one" : "More"))
        return out
    }

    /// The score that sits in the middle of the row when it opens: the one already given, or par.
    func focus(_ p: Int, _ k: Int) -> Int {
        let current = score(p, k), par = holes.indices.contains(k) ? holes[k].par : 0
        return current > 0 ? current : (par > 0 ? par : 4)
    }

    /// This card with scores tapped on the watch put on top (those for another round are left out).
    func applying(_ edits: [Edit]) -> Card {
        var out = self
        for e in edits where e.round == id && !e.done {
            guard out.players.indices.contains(e.p), let k = holes.firstIndex(where: { $0.i == e.h }),
                  out.players[e.p].s.indices.contains(k) else { continue }
            out.players[e.p].s[k] = max(0, e.v)
        }
        return out
    }
}
