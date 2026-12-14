// Pencil's look on the watch: the phone's colours (src/app.css, src/lib.js) and its two typefaces,
// which are in the app as Fonts/*.ttf (the same files as src/fonts, in the form a watch can load).
import SwiftUI

enum Ink {
    static let text = Color(red: 0xEA / 255, green: 0xEA / 255, blue: 0xEA / 255)
    static let dim = Color(red: 0xA0 / 255, green: 0xA0 / 255, blue: 0xA3 / 255)
    static let faint = Color(red: 0x6E / 255, green: 0x6E / 255, blue: 0x72 / 255)
    static let accent = Color(red: 0xFF / 255, green: 0x8C / 255, blue: 0x4A / 255)
    static let empty = Color(red: 0x33 / 255, green: 0x33 / 255, blue: 0x36 / 255)
    /// The row of the player being scored.
    static let row = Color(red: 0x23 / 255, green: 0x23 / 255, blue: 0x26 / 255)
    /// Text on a lit key.
    static let onKey = Color(red: 0x14 / 255, green: 0x14 / 255, blue: 0x16 / 255)

    /// A score's colour from its letter (Rules.tone): under par blue, par green, bogey amber, double
    /// orange, worse red; plain where the hole has no par.
    static func tone(_ c: Character) -> Color {
        switch c {
        case "u": return Color(red: 0x6A / 255, green: 0xA8 / 255, blue: 0xF0 / 255)
        case "p": return Color(red: 0x4D / 255, green: 0xBB / 255, blue: 0x7F / 255)
        case "b": return Color(red: 0xE9 / 255, green: 0xB9 / 255, blue: 0x49 / 255)
        case "d": return Color(red: 0xEF / 255, green: 0x8A / 255, blue: 0x4C / 255)
        case "w": return Color(red: 0xEC / 255, green: 0x6A / 255, blue: 0x6E / 255)
        case "n": return text
        default: return empty
        }
    }

    /// The card's serif, for numbers. Sizes are fixed, as on the phone: the screens are sized to the type.
    static func serif(_ size: CGFloat) -> Font { .custom("Source Serif 4", fixedSize: size) }
    static func sans(_ size: CGFloat, _ weight: Font.Weight = .regular) -> Font {
        .custom("Hanken Grotesk", fixedSize: size).weight(weight)
    }
}

/// The flag from the lock screen.
struct Flag: View {
    var size: CGFloat = 13
    var body: some View {
        Image(systemName: "flag.fill").font(.system(size: size)).foregroundStyle(Ink.accent)
    }
}
