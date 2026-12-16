// The watch's screens. One screen a hole: its number in the card's serif, par and length, and either every
// player with their score (a tap on a name opens that player's row of scores), or, playing alone, the row
// of scores itself. The row is the phone's: par in the middle, one score either side, a swipe sideways for
// the rest. Holes are pages one above the other, so a swipe up (or the crown) is the next hole and a swipe
// sideways always belongs to the scores. After the last hole comes Finish.
//
// Everything is drawn on a 208-point-wide design (the 46 mm watch) and scaled to the watch it is on (`u`).
import SwiftUI
import WatchKit

struct Root: View {
    @EnvironmentObject private var store: Store

    var body: some View {
        ZStack {
            Color.black.ignoresSafeArea()
            if let card = store.card {
                if store.finished == card.id {
                    Sized { u in Finish(card: card, saved: true, u: u) }
                } else {
                    RoundPages(card: card).id(card.id)
                }
            } else {
                Sized { u in Idle(u: u) }
            }
        }
    }
}

/// Gives its content the whole screen, clock strip included, and the scale to draw at.
struct Sized<Content: View>: View {
    @ViewBuilder let content: (CGFloat) -> Content

    var body: some View {
        GeometryReader { box in
            content(box.size.width / 208)
                .frame(width: box.size.width, height: box.size.height)
        }
        .ignoresSafeArea()
    }
}

struct RoundPages: View {
    let card: Card
    @State private var page: Int

    init(card: Card) {
        self.card = card
        // The hole being played, or the one the phone has open if that is further on (a hole was skipped).
        var first = min(max(card.playing, card.at), max(card.holes.count - 1, 0))
        #if DEBUG
        if let k = Demo.number("-hole") { first = k }
        #endif
        _page = State(initialValue: first)
    }

    var body: some View {
        TabView(selection: $page) {
            ForEach(card.holes.indices, id: \.self) { k in
                Sized { u in HolePage(card: card, k: k, u: u) }.tag(k)
            }
            Sized { u in Finish(card: card, saved: false, u: u) }.tag(card.holes.count)
        }
        .tabViewStyle(.verticalPage)
        .ignoresSafeArea()
    }
}

// MARK: A hole

struct HolePage: View {
    @EnvironmentObject private var store: Store
    let card: Card
    let k: Int
    let u: CGFloat
    /// The player whose row of scores is open (a group only).
    @State private var picking: Int?

    init(card: Card, k: Int, u: CGFloat) {
        self.card = card
        self.k = k
        self.u = u
        var open: Int?
        #if DEBUG
        if Demo.number("-hole") == k, let p = Demo.number("-pick") { open = p }
        #endif
        _picking = State(initialValue: open)
    }

    private var hole: Card.Hole { card.holes[k] }
    private var solo: Bool { card.players.count == 1 }

    var body: some View {
        VStack(spacing: 0) {
            if let p = picking, !solo, card.players.indices.contains(p) {
                pickerHead(p)
                Spacer(minLength: 0)
                Dial(card: card, p: p, k: k, u: u, tall: 92) { key in pick(p, key) }
                Spacer(minLength: 0)
                Strip(card: card, k: k, u: u, who: p)
                    .padding(.bottom, 11 * u)
            } else {
                holeHead
                if solo {
                    Dial(card: card, p: 0, k: k, u: u, tall: 72) { key in pick(0, key) }
                        .padding(.top, 12 * u)
                    Spacer(minLength: 0)
                    Text(line)
                        .font(Ink.sans(13.5 * u))
                        .foregroundStyle(Ink.dim)
                        .padding(.bottom, 9 * u)
                } else {
                    players
                    Spacer(minLength: 0)
                }
                Strip(card: card, k: k, u: u, who: card.mine)
                    .padding(.bottom, 11 * u)
            }
        }
        .frame(maxWidth: .infinity, maxHeight: .infinity, alignment: .top)
    }

    /// "7", with "Par 3" and "173 yd" beside it. The clock is at the top right, so this keeps left.
    private var holeHead: some View {
        HStack(alignment: .bottom, spacing: 9 * u) {
            Text(String(hole.n))
                .font(Ink.serif(54 * u))
                .foregroundStyle(Ink.text)
                .frame(height: 42 * u)
            VStack(alignment: .leading, spacing: 0) {
                if hole.par > 0 {
                    Text("Par \(hole.par)").font(Ink.sans(14.5 * u)).foregroundStyle(Ink.text)
                }
                if hole.len > 0 {
                    Text("\(hole.len) \(card.unit)").font(Ink.sans(13 * u)).foregroundStyle(Ink.dim)
                }
            }
            .padding(.bottom, 1 * u)
            Spacer(minLength: 0)
        }
        .padding(.leading, 18 * u)
        .padding(.top, 14 * u)
        .frame(height: 62 * u, alignment: .top)
        .accessibilityElement(children: .combine)
        .accessibilityLabel("Hole \(hole.n)" + (hole.par > 0 ? ", par \(hole.par)" : ""))
    }

    /// The name of the player being scored: a tap goes back to everyone.
    private func pickerHead(_ p: Int) -> some View {
        Button { picking = nil } label: {
            VStack(alignment: .leading, spacing: 2 * u) {
                HStack(spacing: 4 * u) {
                    Image(systemName: "chevron.left").font(.system(size: 11 * u, weight: .semibold))
                    Text(card.players[p].name).font(Ink.sans(17 * u, .semibold)).lineLimit(1)
                }
                .foregroundStyle(Ink.accent)
                Text("Hole \(hole.n)" + (hole.par > 0 ? " \u{00B7} Par \(hole.par)" : ""))
                    .font(Ink.sans(13 * u))
                    .foregroundStyle(Ink.dim)
            }
            .frame(maxWidth: .infinity, alignment: .leading)
            .padding(.leading, 18 * u)
            .padding(.trailing, 70 * u)
            .padding(.top, 11 * u)
            .contentShape(Rectangle())
        }
        .buttonStyle(.plain)
        .frame(height: 56 * u, alignment: .top)
        .accessibilityLabel("\(card.players[p].name), back to everyone")
    }

    /// Everyone on one screen, however many: the rows share the room.
    private var players: some View {
        let n = card.players.count, next = card.players.indices.first { card.score($0, k) == 0 }
        let tall: CGFloat = n >= 4 ? 39 : 46, gap: CGFloat = n >= 4 ? 2 : 4
        return VStack(spacing: gap * u) {
            ForEach(card.players.indices, id: \.self) { p in
                Button { picking = p } label: {
                    PlayerRow(card: card, p: p, k: k, on: p == next, tall: tall, u: u)
                }
                .buttonStyle(.plain)
            }
        }
        // (A little more room on the right: the dots that show which page this is sit at that edge.)
        .padding(.leading, 8 * u)
        .padding(.trailing, 12 * u)
        .padding(.top, (n >= 4 ? 0 : 6) * u)
    }

    /// Playing alone: "+2 thru 7".
    private var line: String {
        let thru = card.thru(0)
        if thru == 0 { return "Not started" }
        let standing = card.standing(0)
        return (standing == "E" ? "Level" : standing) + " thru \(thru)"
    }

    private func pick(_ p: Int, _ key: Key) {
        let current = card.score(p, k)
        // A tap on the lit score takes it away, as on the phone.
        let clear = key.kind != .more && current == key.value
        WKInterfaceDevice.current().play(.click)
        store.score(player: p, hole: k, value: clear ? 0 : key.value)
        guard !solo, !clear, key.kind != .more else { return }
        // On to the next player still without a score here, or back to everyone.
        var after = card
        after.players[p].s[k] = key.value
        withAnimation(.easeOut(duration: 0.15)) { picking = after.nextPlayer(k, after: p) }
    }
}

struct PlayerRow: View {
    let card: Card
    let p: Int
    let k: Int
    /// The next to be scored.
    let on: Bool
    let tall: CGFloat
    let u: CGFloat

    var body: some View {
        let score = card.score(p, k), tile = (tall >= 46 ? 34 : 31) * u
        HStack(spacing: 8 * u) {
            Text(card.players[p].name)
                .font(Ink.sans(17 * u, on ? .semibold : .regular))
                .foregroundStyle(on ? Ink.accent : Ink.text)
                .lineLimit(1)
            Spacer(minLength: 2 * u)
            Text(card.standing(p))
                .font(Ink.sans(14 * u))
                .foregroundStyle(Ink.dim)
                .lineLimit(1)
                .layoutPriority(1)
            ZStack {
                if score > 0 {
                    let colour = Ink.tone(Rules.tone(score, par: card.holes[k].par))
                    RoundedRectangle(cornerRadius: 11 * u, style: .continuous).fill(colour.opacity(0.15))
                    Text(String(score)).font(Ink.serif((tall >= 46 ? 21 : 19) * u)).foregroundStyle(colour)
                } else if on {
                    RoundedRectangle(cornerRadius: 11 * u, style: .continuous)
                        .strokeBorder(Ink.accent.opacity(0.55), lineWidth: 1.5 * u)
                } else {
                    Text("\u{00B7}").font(Ink.serif(22 * u)).foregroundStyle(Ink.faint)
                }
            }
            .frame(width: tile, height: tile)
        }
        .padding(.leading, 12 * u)
        .padding(.trailing, 7 * u)
        .frame(height: tall * u)
        .background(RoundedRectangle(cornerRadius: 14 * u, style: .continuous).fill(on ? Ink.row : Color.clear))
        .contentShape(Rectangle())
        .accessibilityElement(children: .ignore)
        .accessibilityLabel("\(card.players[p].name), " + (score > 0 ? "\(score)" : "no score") + ", \(card.standing(p))")
    }
}

// MARK: The row of scores

struct Dial: View {
    let card: Card
    let p: Int
    let k: Int
    let u: CGFloat
    /// How tall a score is: taller where the row has the screen to itself.
    let tall: CGFloat
    let pick: (Key) -> Void

    var body: some View {
        let keys = card.keys(p, k), current = card.score(p, k), par = card.holes[k].par
        let wide = 54 * u, focus = card.focus(p, k)
        let lit = keys.first { $0.kind != .more && $0.value == current } ?? (current > 0 ? keys.last : nil)
        ScrollViewReader { reader in
            ScrollView(.horizontal, showsIndicators: false) {
                HStack(alignment: .top, spacing: 8 * u) {
                    ForEach(keys) { key in
                        Button { pick(key) } label: {
                            KeyView(key: key, par: par, lit: key == lit, middle: key.kind == .score && key.value == (par > 0 ? par : 4), tall: tall, u: u)
                        }
                        .buttonStyle(.plain)
                        .id(key.id)
                    }
                }
                .scrollTargetLayout()
            }
            // Room either side, so the first and last scores can sit in the middle too.
            .contentMargins(.horizontal, (208 * u - wide) / 2, for: .scrollContent)
            .scrollTargetBehavior(.viewAligned)
            .onAppear {
                let to = keys.first { $0.kind != .more && $0.value == focus }?.id ?? 0
                DispatchQueue.main.async { reader.scrollTo(to, anchor: .center) }
            }
            .onChange(of: current) { _, now in
                guard now > 0 else { return }
                let to = keys.first { $0.kind != .more && $0.value == now }?.id ?? 0
                withAnimation { reader.scrollTo(to, anchor: .center) }
            }
        }
        .frame(height: (tall + 24) * u)
        // The scores fade out at the edges, as on the phone.
        .mask(
            LinearGradient(stops: [
                .init(color: .clear, location: 0), .init(color: .black, location: 0.1),
                .init(color: .black, location: 0.9), .init(color: .clear, location: 1),
            ], startPoint: .leading, endPoint: .trailing)
        )
    }
}

struct KeyView: View {
    let key: Key
    let par: Int
    let lit: Bool
    /// Par: ringed, so the middle of the row is plain to see.
    let middle: Bool
    let tall: CGFloat
    let u: CGFloat

    var body: some View {
        let plain = key.kind == .more && !lit
        let colour = plain ? Ink.dim : Ink.tone(Rules.tone(lit && key.kind == .more ? max(1, key.value - 1) : key.value, par: par))
        VStack(spacing: 7 * u) {
            ZStack {
                RoundedRectangle(cornerRadius: 18 * u, style: .continuous).fill(lit ? colour : colour.opacity(0.15))
                if middle && !lit {
                    RoundedRectangle(cornerRadius: 18 * u, style: .continuous).strokeBorder(colour, lineWidth: 1.5 * u)
                }
                Text(key.label)
                    .font(plain ? Ink.sans(28 * u) : Ink.serif((tall > 80 ? 40 : 36) * u))
                    .foregroundStyle(lit ? Ink.onKey : colour)
            }
            .frame(width: 54 * u, height: tall * u)
            Text(key.word)
                .font(Ink.sans(12 * u))
                .foregroundStyle(lit ? Ink.text : Ink.dim)
                .lineLimit(1)
                .fixedSize()
                .frame(width: 54 * u)
        }
        .contentShape(Rectangle())
        .accessibilityElement(children: .ignore)
        .accessibilityLabel(key.kind == .more ? "One more stroke" : "\(key.value)" + (key.word.isEmpty ? "" : ", \(key.word)"))
    }
}

// MARK: The strip

/// The nine being played, a piece a hole in the app's colours; the hole on screen stands taller.
/// The same strip as the lock screen's. While a player is being scored it shows that player's card.
struct Strip: View {
    let card: Card
    let k: Int
    let u: CGFloat
    /// Whose card: the wearer's, or the player being scored.
    let who: Int

    var body: some View {
        let all = Array(card.strip(who)), from = (k / 9) * 9, to = min(from + 9, all.count)
        HStack(spacing: 3 * u) {
            ForEach(Array(from..<max(from, to)), id: \.self) { i in
                let here = i == k, c = all[i]
                RoundedRectangle(cornerRadius: 2 * u, style: .continuous)
                    .fill(here && c == "-" ? Ink.text : Ink.tone(c))
                    .frame(height: (here ? 8 : 4) * u)
            }
        }
        .frame(height: 8 * u)
        .padding(.horizontal, 34 * u)
        .accessibilityHidden(true)
    }
}

// MARK: After the last hole

struct Finish: View {
    @EnvironmentObject private var store: Store
    let card: Card
    /// Finish has been tapped: the phone is saving it.
    let saved: Bool
    let u: CGFloat

    var body: some View {
        let me = card.mine, played = card.played, others = card.players.indices.filter { $0 != me }
        VStack(spacing: 0) {
            Text(card.standing(me))
                .font(Ink.serif((card.stableford ? 46 : 66) * u))
                .foregroundStyle(Ink.text)
                .lineLimit(1)
                .minimumScaleFactor(0.6)
                .frame(height: 70 * u)
                // (A little higher with three others, whose names can take a second line.)
                .padding(.top, (others.count > 2 ? 28 : 36) * u)
            Text((card.stableford || card.thru(me) == 0 ? "" : "\(card.strokes(me)) \u{00B7} ") + card.course)
                .font(Ink.sans(14 * u))
                .foregroundStyle(Ink.dim)
                .lineLimit(1)
                .padding(.horizontal, 16 * u)
            // The others on one line where their names fit, on two where they do not (three long names).
            ViewThatFits(in: .horizontal) {
                HStack(spacing: 14 * u) {
                    ForEach(others, id: \.self) { other($0) }
                }
                VStack(spacing: 3 * u) {
                    HStack(spacing: 14 * u) {
                        ForEach(Array(others.prefix(2)), id: \.self) { other($0) }
                    }
                    HStack(spacing: 14 * u) {
                        ForEach(Array(others.dropFirst(2)), id: \.self) { other($0) }
                    }
                }
            }
            .padding(.top, 10 * u)
            .padding(.horizontal, 12 * u)
            Spacer(minLength: 0)
            if saved {
                HStack(spacing: 6 * u) {
                    Image(systemName: "checkmark.circle.fill").font(.system(size: 17 * u)).foregroundStyle(Ink.accent)
                    Text("Saved").font(Ink.sans(17 * u, .semibold)).foregroundStyle(Ink.text)
                }
                .frame(height: 44 * u)
                .padding(.bottom, 14 * u)
            } else if played == 0 {
                Text("No scores yet").font(Ink.sans(15 * u)).foregroundStyle(Ink.dim)
                    .frame(height: 44 * u)
                    .padding(.bottom, 14 * u)
            } else {
                Button {
                    WKInterfaceDevice.current().play(.success)
                    store.finish()
                } label: {
                    Text(card.everyoneDone ? "Finish" : "Save \(played) \(played == 1 ? "hole" : "holes")")
                        .font(Ink.sans(17 * u, .semibold))
                        .foregroundStyle(Ink.onKey)
                        .frame(maxWidth: .infinity)
                        .frame(height: 44 * u)
                        .background(Capsule().fill(Ink.accent))
                }
                .buttonStyle(.plain)
                .padding(.horizontal, 14 * u)
                .padding(.bottom, 14 * u)
            }
        }
        .frame(maxWidth: .infinity, maxHeight: .infinity, alignment: .top)
    }
}

extension Finish {
    /// Another player and where they stand: "Jo +14".
    private func other(_ p: Int) -> some View {
        HStack(alignment: .firstTextBaseline, spacing: 5 * u) {
            Text(card.players[p].name).font(Ink.sans(13.5 * u)).foregroundStyle(Ink.dim).lineLimit(1)
            Text(card.standing(p)).font(Ink.serif(17 * u)).foregroundStyle(Ink.text).fixedSize()
        }
    }
}

// MARK: No round on

struct Idle: View {
    let u: CGFloat

    var body: some View {
        VStack(spacing: 12 * u) {
            Flag(size: 30 * u)
            Text("Start a round on your iPhone")
                .font(Ink.sans(16 * u))
                .foregroundStyle(Ink.dim)
                .multilineTextAlignment(.center)
        }
        .padding(.horizontal, 26 * u)
        .frame(maxWidth: .infinity, maxHeight: .infinity)
    }
}
