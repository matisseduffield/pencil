// Checks the watch's rules (ios/Watch/Rules.swift) against the phone's (src/lib.js).
// scripts/watch-fixtures.mjs writes test rounds with the phone's answers; this works each answer out
// again in Swift and stops with an error if any differs. Run on a Mac, by .github/workflows/watch.yml:
//   node scripts/watch-fixtures.mjs > fixtures.json
//   swiftc ios/Watch/Rules.swift ios/WatchCheck/main.swift -o check && ./check fixtures.json
import Foundation

struct Expect: Codable {
    let standing: [String]
    let thru: [Int]
    let strip: String
    let tones: [String]
    let played: Int
    let everyoneDone: Bool
    let playing: Int
    let keys: [[[String]]]
}

struct Fixture: Codable {
    let name: String
    let card: Card
    let expect: Expect
}

guard CommandLine.arguments.count > 1, let data = FileManager.default.contents(atPath: CommandLine.arguments[1]) else {
    print("usage: check fixtures.json")
    exit(2)
}
let fixtures: [Fixture]
do { fixtures = try JSONDecoder().decode([Fixture].self, from: data) } catch {
    print("The test rounds could not be read: \(error)")
    exit(2)
}

var wrong = 0, checked = 0
func same<T: Equatable>(_ got: T, _ want: T, _ what: String) {
    checked += 1
    if got != want {
        wrong += 1
        print("DIFFERENT \(what): the watch says \(got), the phone says \(want)")
    }
}

for f in fixtures {
    let card = f.card, e = f.expect, players = card.players.indices
    same(players.map { card.standing($0) }, e.standing, "\(f.name): standing")
    same(players.map { card.thru($0) }, e.thru, "\(f.name): holes scored")
    same(card.strip(card.mine), e.strip, "\(f.name): my strip")
    same(players.map { card.strip($0) }, e.tones, "\(f.name): colours")
    same(card.played, e.played, "\(f.name): holes played")
    same(card.everyoneDone, e.everyoneDone, "\(f.name): everyone done")
    same(card.playing, e.playing, "\(f.name): the hole being played")
    same(card.playing, card.at, "\(f.name): the hole the phone says is being played")
    for p in players {
        for k in card.holes.indices {
            let got = card.keys(p, k).map { key -> String in
                let kind = key.kind == .score ? "score" : key.kind == .pickUp ? "pickUp" : "more"
                return "\(kind)|\(key.value)|\(key.label)|\(key.word)"
            }
            same(got, e.keys[p][k], "\(f.name): the row of scores for player \(p) on hole \(card.holes[k].n)")
        }
    }
    // A score tapped on the watch lands on the right hole of the card, whatever order it is played in.
    if let k = card.holes.indices.last {
        let edit = Edit(n: 1, round: card.id, p: 0, h: card.holes[k].i, v: 7, at: 1, done: false)
        same(card.applying([edit]).score(0, k), 7, "\(f.name): a score put on the last hole")
        let other = Edit(n: 2, round: "another round", p: 0, h: card.holes[k].i, v: 9, at: 2, done: false)
        same(card.applying([other]).score(0, k), card.score(0, k), "\(f.name): a score for another round")
        same(card.applying([edit, Edit(n: 3, round: card.id, p: 0, h: card.holes[k].i, v: 0, at: 3, done: false)]).score(0, k), 0, "\(f.name): a score taken away")
    }
}

print("\(checked) answers checked over \(fixtures.count) rounds, \(wrong) different")
exit(wrong == 0 ? 0 : 1)
