// Taps through Pencil on Apple Watch on a watch simulator, as a player would. The pictures the workflow
// takes show what each screen looks like; this shows that the screens do what they should when touched.
// A debug build takes a made-up round from `-demo` (Watch/Store.swift), so no phone is needed beside it.
// Pictures along the way go in the folder named by SHOTS, when there is one.
import XCTest

final class FlowTests: XCTestCase {
    override func setUp() {
        continueAfterFailure = false
    }

    private func launch(_ args: String...) -> XCUIApplication {
        let app = XCUIApplication()
        app.launchArguments = args
        app.launch()
        return app
    }

    private func shot(_ name: String) {
        // Let a tap's change settle before the picture.
        Thread.sleep(forTimeInterval: 0.8)
        guard let folder = ProcessInfo.processInfo.environment["SHOTS"], !folder.isEmpty else { return }
        try? XCUIScreen.main.screenshot().pngRepresentation.write(to: URL(fileURLWithPath: folder).appendingPathComponent(name + ".png"))
    }

    /// The thing on screen with this name, whatever kind of thing it is. The holes either side of the one
    /// on screen can be in the tree too, with the same names, so this picks the one that can be touched.
    private func find(_ app: XCUIApplication, _ name: String) -> XCUIElement {
        let all = app.descendants(matching: .any).matching(NSPredicate(format: "label == %@", name))
        return all.allElementsBoundByIndex.first { $0.exists && $0.isHittable } ?? all.firstMatch
    }

    private func appears(_ app: XCUIApplication, _ name: String, _ seconds: TimeInterval = 8) -> Bool {
        let end = Date().addingTimeInterval(seconds)
        while Date() < end {
            let element = find(app, name)
            if element.exists && element.isHittable { return true }
            Thread.sleep(forTimeInterval: 0.25)
        }
        return false
    }

    func testAGroupScoresAHoleAndMovesOn() {
        let app = launch("-demo", "group", "-hole", "6")
        XCTAssertTrue(appears(app, "Hole 7, par 3", 30), "the round opens on hole 7")
        XCTAssertTrue(find(app, "Sam, no score, +2").exists)
        XCTAssertTrue(find(app, "Jo, no score, +3").exists)
        XCTAssertTrue(find(app, "Alex, no score, \u{2212}1").exists)

        // A tap on a name opens that player's row of scores, par in the middle.
        find(app, "Sam, no score, +2").tap()
        XCTAssertTrue(appears(app, "Sam, back to everyone"), "Sam's row of scores opens")
        XCTAssertTrue(appears(app, "3, Par"))
        XCTAssertTrue(find(app, "2, Birdie").isHittable, "one score either side of par is in reach")
        XCTAssertTrue(find(app, "4, Bogey").isHittable)
        shot("flow-1-sam-row")

        // A score for Sam: the next player's row follows by itself.
        find(app, "3, Par").tap()
        XCTAssertTrue(appears(app, "Jo, back to everyone"), "Jo's row follows Sam's")
        find(app, "4, Bogey").tap()
        XCTAssertTrue(appears(app, "Alex, back to everyone"), "Alex's row follows Jo's")
        shot("flow-2-alex-row")
        find(app, "2, Birdie").tap()

        // Everyone is in: back to the hole, with the scores and where each player stands.
        XCTAssertTrue(appears(app, "Sam, 3, +2"), "back to everyone, with Sam's par")
        XCTAssertTrue(find(app, "Jo, 4, +4").exists)
        XCTAssertTrue(find(app, "Alex, 2, \u{2212}2").exists)
        shot("flow-3-all-in")

        // A score can be changed: the row opens on it, and a tap on another replaces it.
        find(app, "Jo, 4, +4").tap()
        XCTAssertTrue(appears(app, "Jo, back to everyone"))
        find(app, "3, Par").tap()
        XCTAssertTrue(appears(app, "Jo, 3, +3"), "Jo's bogey became a par")

        // The name at the top goes back without choosing.
        find(app, "Alex, 2, \u{2212}2").tap()
        XCTAssertTrue(appears(app, "Alex, back to everyone"))
        find(app, "Alex, back to everyone").tap()
        XCTAssertTrue(appears(app, "Alex, 2, \u{2212}2"), "back to everyone, nothing changed")

        // A swipe up is the next hole; a swipe down comes back.
        app.swipeUp()
        XCTAssertTrue(appears(app, "Hole 8, par 4"), "a swipe up goes to hole 8")
        XCTAssertTrue(find(app, "Sam, no score, +2").isHittable)
        shot("flow-4-hole-8")
        app.swipeDown()
        XCTAssertTrue(appears(app, "Hole 7, par 3"), "a swipe down comes back to hole 7")
        XCTAssertTrue(find(app, "Sam, 3, +2").isHittable)
    }

    func testPlayingAloneTheScoresAreOnTheHole() {
        let app = launch("-demo", "solo", "-hole", "6")
        XCTAssertTrue(appears(app, "3, Par", 30), "the row of scores is on the hole screen")
        XCTAssertTrue(find(app, "+2 thru 6").exists)
        find(app, "3, Par").tap()
        XCTAssertTrue(appears(app, "+2 thru 7"), "a par keeps the player at two over")
        // A tap on the lit score takes it away, as on the phone.
        find(app, "3, Par").tap()
        XCTAssertTrue(appears(app, "+2 thru 6"), "the score is taken away")
        find(app, "4, Bogey").tap()
        XCTAssertTrue(appears(app, "+3 thru 7"))
        // The row swipes sideways for the rest.
        find(app, "4, Bogey").swipeLeft()
        shot("flow-5-alone-swiped")
        // Scores past the row: the last key adds a stroke each tap.
        let more = "One more stroke"
        for _ in 0..<3 where !find(app, more).isHittable { app.swipeLeft() }
        XCTAssertTrue(appears(app, more), "the row swipes to its last key")
        find(app, more).tap()
        XCTAssertTrue(appears(app, "+7 thru 7"), "one past the row is eight on this par 3")
        find(app, more).tap()
        XCTAssertTrue(appears(app, "+8 thru 7"))
        shot("flow-6-alone-past-the-row")
    }

    func testFinishingTheRound() {
        let app = launch("-demo", "last", "-hole", "18")
        XCTAssertTrue(appears(app, "Finish", 30), "after the last hole comes Finish")
        XCTAssertTrue(find(app, "+9").exists)
        find(app, "Finish").tap()
        XCTAssertTrue(appears(app, "Saved"), "the round shows as saved")
        XCTAssertFalse(find(app, "Finish").exists)
        shot("flow-7-saved")
    }

    func testARoundCutShortCanBeSaved() {
        let app = launch("-demo", "group", "-hole", "18")
        XCTAssertTrue(appears(app, "Save 6 holes", 30), "a round cut short says how many holes it saves")
        app.swipeDown()
        XCTAssertTrue(appears(app, "Hole 18, par 5"), "the last hole is the page before")
    }

    func testWithNoRoundItSaysSo() {
        let app = launch("-demo", "none")
        XCTAssertTrue(appears(app, "Start a round on your iPhone", 30))
    }
}
