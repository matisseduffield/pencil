# Pencil

Golf scoring that looks like the card. An iPhone app and an Android app; there is no website version.
Rounds, players and settings live on the phone. The only thing shared is the course library, kept by a
small server at icant.golf (`worker/`).

The design is the Design artifact "Golf scoring app". Its boards are pictures of this app, redrawn from
the app by `scripts/boards.mjs`, so the design and the app cannot drift apart. `design/` is what is
published to the artifact (`design/project/*.dc.html` and `canvas.json`). The website is on the canvas too, in a
row to the right of the app: each page of `site/` as a computer and as a phone shows it (`Site*.dc.html`), made by
the same script from the site's own files. The pictures and fonts those boards use are stored with the artifact;
`design/site-assets.json` lists where each is, and a changed or new file in `site/img` or `site/fonts` has to be
stored again and that list updated. Privacy and Terms are far too long for a board, so theirs show the top.

## Layout

- `src/lib.js`: the rules (score colours and marks, totals, handicap arithmetic, dates, the row of scores, the round as a watch gets it). No DOM. Tested by `node --test`.
- `src/engine.js`: saved state (`localStorage` key `pencil.v1`), addresses (`#/rounds`, `#/course/<id>`) and drawing a view.
- `src/views/*.html`: one template a screen, taken from the design boards. `{{dotted.names}}`, `<sc-for>`, `<sc-if>`.
  A leading `<style>` holds rules for that view only, each prefixed `.v-Name`.
- `src/app/*.js`: what each screen shows, by area. A view is `P.views.<address> = { tpl, tab, vals(ctx) }`.
- `src/app.css`, `src/index.html`, `src/fonts/`: shared styles, the tab bar, the page shell, the two fonts and their licences.
- `scripts/build.mjs`: `src/` to `web/` (templates inlined into one `index.html`, scripts joined into `app.js`).
  The phone shells bundle `web/`. It is built output: change `src/`.
- `dev.mjs`: local server that rebuilds on each load. `node dev.mjs` then http://localhost:5198.
  `?demo=all`, `playing`, `one`, `new` or `none` loads made-up data (it replaces what the browser has saved).
- `scripts/shots.mjs`: screenshots of every screen with the demo data, for checking a change by eye.
- `scripts/boards.mjs`, `scripts/snapall.js`: redraw the design boards from the app (steps at the top of `boards.mjs`).
- `worker/worker.mjs`, `worker/schema.sql`, `worker/wrangler.toml`: the server at icant.golf. The course library
  (`GET` and `POST /api/courses`) and reading a scorecard photo (`POST /api/scan`, Claude Sonnet 5.5; see below). `scripts/d1.mjs` stands in for the database in tests and `dev.mjs`.
- `worker/rules.mjs`: what is always true of a scorecard (totals add up, each index once, a length suits its par),
  used by the photo reader and by the import. `worker/cards/<country>.json`: cards copied from clubs' own websites.
  `scripts/osm-import.mjs` and `scripts/osm.mjs`: build `worker/seed/osm-<country>.sql` from the map and those cards.
- `worker/admin.mjs`, `worker/stores.mjs`: the owner's dashboard at icant.golf/admin (Cloudflare Access in front),
  with library activity, phones using the library and both stores' downloads. See `docs/dashboard.md`.
- `site/`: the website at icant.golf (one page, plus privacy and terms built by `scripts/site.mjs` from
  `APPS/play-store/pencil/*.md`). No scripts, no cookies, no analytics.
- `scripts/import-design.mjs`: how `src/views/` was first made from `design/`. One-off; it refuses to run again.

## Decisions worth knowing

- Dark only. No light mode.
- One person keeps score for the group; their card is the one stats and handicap use.
- Accounts are optional (since 1.1.0, `src/app/50-account.js`): the Telo One account Dailies has, on the same server
  (dailies repo, `worker/worker.js` and `docs/accounts.md`), with Pencil's copy under "pencil". Email code, Apple
  (iPhone, `ios/Shell/SignIn.swift`) or Google (both; Android through `GoogleSignIn.kt`; OAuth clients in Google Cloud project telo-one: "Pencil iPhone" and three "Pencil Android" for the Play signing keys and the APK key). Shown once
  (`account.intro`): to a new phone after the welcome's first screen, to a phone with a player on its next launch;
  then Settings' first row. Signed in, the whole of `pencil.v1` (less unplayed library courses) is kept, saved a
  few minutes after a change and when the app leaves the front, read back on launch and return. Two phones are joined,
  never overwritten (`L.joinStates`): a round edited is stamped `at`, a deleted one's id goes in `gone`.
  Since 1.1.9 nothing is sent before the account's copy has been read and joined (on sign-in, on coming to the
  front, and again before a save if that read is over five minutes old): a read that fails is never followed by
  a save, which could otherwise replace the account's rounds with a new phone's empty copy. A backup put back is
  the one thing that replaces the account's copy outright (`replace` in `account.v1` until it has been taken).
  `tests/account.test.js` runs that file against a stand-in page and server. Erase signs the phone out.
- Handicap is World Handicap System arithmetic (best 8 of the last 20 differentials, net double bogey cap,
  the short-record table from 3 rounds). It is a guide for a group, not an official handicap. A course with no
  rating or slope counts as rated at its par with slope 113. Finished rounds count, nines as the World Handicap
  System counts them (since 1.0.11): with an index, a nine's own differential (half the index, half an 18-hole
  rating) plus the expected differential for the other nine, `0.52 x index + 1.2`, which matches the system's
  worked example (its own table is not published); with no index yet, a nine waits and counts together with the
  next nine as one round. Scores, averages and Home's chart still use 18-hole rounds only.
- A round keeps its own copy of the course's pars and tee, so editing a course later never changes old cards.
- Any course's card can be corrected on the phone (its page, Edit the card, or for a library course Scan new card,
  which reads a photo of the newer card into the same check screen as adding one): every tee is kept, and each tee
  takes a rating and slope. The phone uses its own copy from then on (`mine`), and the change is sent to the
  server as a correction (`fix`), which goes to everyone once it is confirmed: from 13 December 2026 by other
  senders agreeing or a clean scan, with nobody checking by hand (see "Looking after the library").
- A round is scored in strokes or in Stableford points (`round.fmt`, each player's `hcp` for the day, a whole
  number; `L.shotsFor`, `L.points`, `L.stableford`). Strokes are always what is stored: points are worked out
  from them. "Pick up" records the score that earns nothing, which is also the net double bogey the handicap
  caps at. Friends' last handicaps are remembered in `state.hcps`. The handicap index only ever uses strokes.
- Settings has a backup: Save shares one file holding everything in `pencil.v1`, Restore reads one back
  (`P.read` tidies it exactly as a normal load does) and replaces everything after a second tap.
- Typed-in courses are sent to the library but should only be shown to other people once approved, so nobody
  can publish a rude name. That rule belongs to the server.
- A course with no card can be played anyway (since 1.1.8; two in five library courses have a card, so the
  first round somewhere new used to start with scanning or typing one). The scan screen for such a course has
  Skip, which opens New round at `#/new/<id>/open`: Course asks 18 or 9 holes, and the round starts with no
  pars (`round.openCard`). The hole screen then shows Par with 3, 4 and 5 beside the hole number: one tap gives
  the hole its par, and another puts it right. A hole scored before its par is given is plain, as any hole with
  no par is. When the round ends, its pars are kept on the course as `draft` (0 where a hole has none yet), and
  a later round there starts from them; once every hole has a par the draft is the course's card (`L.learnCard`,
  `S.settleCard`), saved as the phone's own and sent to the library as a typed card is. New round says so.
- Scanning a card is built end to end (`src/app/40-scan.js`): `#/scan` takes or chooses a photo with a plain file
  input (the phone's own camera screen, no live viewfinder), redraws it smaller, and sends it; `#/scan/check`
  shows what was read with doubtful numbers in amber; tapping a hole opens the type-it-in screen to fix it.
  Add a course opens on Scan, with a switch to Type it in.
- Sharing offers "Recap" (the default: the score large, a coloured block a hole, up to three best holes from
  `L.bestHoles`, 1080 x 1350 for a feed), "My card" or "Everyone". The picture is drawn on the phone.
- An 18-hole round can start on the 10th (New round, Start: Hole 10). It is stored as `round.start` 9;
  `L.playOrder` gives the holes as played (10 to 18, then 1 to 9), and only the hole screen's back and next
  buttons and its first hole use it. The card, totals and stats keep card order.
- A finished round can be corrected: its scorecard has Edit scores, which opens the hole screen on that round.
- On the hole screen the score keys and hole buttons are a sticky dock, so they stay in reach on a short phone.
- If a screen fails to draw, the engine shows "That screen didn't open" with a way home; saved data is not touched.
- `scripts/shots.mjs` takes `SIZE=360x640` to check small phones.
- Privacy rules the code keeps, and new code must keep too:
  - The course server never sends anything about the caller back, and the app saves only a course's own details.
    The account server is the one exception, and only for someone who signs in.
  - The phone's position leaves the phone rounded to two decimal places.
  - A scorecard photo is redrawn through a canvas before it is sent (`shrink()` in `src/app/40-scan.js`: at most
    1568 px on the long edge, JPEG). That strips the camera's hidden location, time and phone model, and keeps
    the cost of a scan down. Never send the file as it came from the camera.
  - Settings, Erase wipes everything on the phone. Deleting a round forgets players who are in no other round.

## What the phone apps give the screens

The screens are web code in `web/`. The app around them (Android now, iPhone next) has to give them:
- **Storage that lasts.** Everything is in `localStorage` under `pencil.v1`. The page must always load from the
  same origin, or the rounds vanish. Android: `https://appassets.androidplatform.net`.
- **The camera, live.** The scan screen shows the camera in its own frame with `getUserMedia` and takes the
  picture in one tap (`startCam`, `snap` in `src/app/40-scan.js`). Android: the `CAMERA` permission and
  `onPermissionRequest`, video only. iPhone: the camera usage text in Info.plist, and letting WKWebView's own
  capture prompt through. The first tap of the shutter asks; after that the camera comes on with the screen.
- **A file picker for Restore**: `<input type="file" accept="application/json,.json">` in Settings. Android:
  `onShowFileChooser` opens the phone's file picker for it (any file may be chosen; the screens refuse what is
  not a backup). WKWebView does this itself.
- **File inputs**, as the way without a camera: `<input type="file" accept="image/*">`, one with
  `capture="environment"`. Android: `onShowFileChooser` opens the photo picker, or the camera app when the
  camera is allowed. WKWebView does this itself.
- **Location**, only when asked: `navigator.geolocation` for "near me". Android asks for approximate location
  only. iPhone needs the usage text.
- **`window.pencilApp`**, a message port (`postMessage(text)` out, `onmessage` in, JSON both ways). Without it the
  screens fall back to what a browser can do. `src/app/00-shared.js` wraps it as `P.app`.
  - page to app: `{type:'hello'}`, `{type:'share', text}`, `{type:'shareFile', name, mime, data}` (base64; a PNG
    card picture, the CSV export or the JSON backup), `{type:'awake', on}` while the hole screen is open, `{type:'haptic', kind?}` (a tick on a
    score key; `tap` as a round starts, `ok` when something is saved, `no` when something failed), `{type:'forget'}` on Erase (the app deletes the last file it shared).
  - app to page: `{type:'info', version, location, camera}` after hello and whenever it may have changed. The
    last two say what the phone has already allowed, so nearby courses can load and the camera can come on
    without asking again.
  - for a watch (the iPhone app only, see "The Apple Watch app"): `info` carries `watch: true` when a paired watch
    has Pencil on it; the page then sends `{type:'watch', round}` (the round as `L.watchCard` makes it, or null)
    whenever it changes, takes `{type:'watch', edits}` back, and answers `{type:'watchSeen', n}`.
- **Insets.** The screens draw edge to edge and read `--sat` and `--sab` (top and bottom, in CSS pixels). The
  iPhone gets them from `env(safe-area-inset-*)`; the Android app sets them before the page starts.
- **Outside links** (`https://icant.golf/privacy/`, `/terms/`, openstreetmap.org, `mailto:`) open outside the app.
- **The network**: only `https://icant.golf/api/*`. The server allows any origin.
- **Back**: Android's back button walks the page's own history, and leaves the app when there is none.
- **Type size** stays at 100%: the scorecard rows are sized to the type.
- Set `P.storeUrl` once a store listing exists, and the greyed-out Rate button comes alive.

What makes it an app and not a page in a frame: nothing is loaded from a website (the screens are inside the app
and work with no signal), no text can be selected or called out outside a field, a field being typed in is never
rebuilt under the keyboard (`graft` in `src/engine.js`), a new screen settles in, score keys tick, the screen
stays on while scoring, the camera is live in the scan screen, and sharing, the photo picker and location
are the phone's own.

## The Android app

`app/` is a small Kotlin shell (same build as the family's other apps: Gradle wrapper, `gradle/libs.versions.toml`,
JDK 17, SDK path in `local.properties`). It bundles `web/` as its assets, so run `node scripts/build.mjs` first.
Package `com.matisseduffield.pencil`, minimum Android 8.1.

    node scripts/build.mjs
    .\gradlew.bat :app:assemblePlayDebug        # test build, no signing key needed
    .\gradlew.bat :app:lintGithubDebug
    .\gradlew.bat :app:assembleGithubRelease    # needs keystore.properties and the release key

- Two kinds, as in the other apps: `play` (Google Play) asks Play for a newer version and offers to open the Play
  page; `github` is no longer published and never updates itself. The iPhone app asks the App Store once a day
  (`ios/App/StoreUpdate.swift`) and offers to open the App Store.
- Permissions: internet, approximate location and the camera. No storage permission.
- `MainActivity.kt` is the whole shell: the WebView, the bridge, the file chooser, the location prompt, insets,
  back, and the share sheet (files go through a `FileProvider` on the app's cache).
- A scorecard photo taken in the camera app (the way without the live camera) is written to the app's cache (`cache/camera/`) and deleted two
  minutes later, at the next photo, and when the app next starts. A shared picture or export sits in
  `cache/shared/` until the next one replaces it.
- `node dev.mjs` with `?app=1` on the address pretends to be the app around the page and records what the
  screens ask of it in `pencilApp.sent`.
- `.github/workflows/ci.yml` and `release.yml` are ready (tests, build the screens, build and lint; a `v*` tag
  makes the signed Play bundle; no APK is published any more, so `pencil-releases` holds only a README). They
  need the repos and the secrets `KEYSTORE_BASE64`, `KEYSTORE_PASSWORD`, `KEY_ALIAS`, `KEY_PASSWORD` and
  `RELEASES_DEPLOY_KEY`.
- The release key is `pencil-release.keystore` with `keystore.properties` beside it (neither is ever in git),
  made 29 November 2026, alias `pencil`, good until 2056. A second copy of both is in
  `~/android-toolchain/` as `pencil-release.keystore.backup` and `pencil-keystore.properties.backup`. Lose both
  and no installed copy of Pencil can ever be updated. Certificate SHA-256:
  `87:F3:EC:A2:CE:46:03:8B:84:4A:53:8E:F7:D7:C6:57:47:00:11:F7:66:10:7F:F4:E1:F3:3D:FE:2A:A6:0B:73`.
- Repos since 29 November 2026: `matisseduffield/pencil` (this folder; public since 30 November 2026 so Mac builds
  are free, after a scan of every commit for secrets; never commit a key, password file or build) and
  `matisseduffield/pencil-releases` (public, a placeholder until the first release). The Check workflow passes.
- The release workflow's five secrets are set, and `pencil-releases` has a write deploy key named "pencil release
  workflow" (its private half lives only in the `RELEASES_DEPLOY_KEY` secret; it was replaced on 30 November 2026
  because the first was saved with Windows line endings, which ssh cannot read. Set a key secret from bytes, never
  from text, on this computer).
- **Released: 1.0.13 on 3 December 2026** (tag `v1.0.13`, version code 10013: a new course is sent with the
  rounded position the app already holds, `near`, so the server can match it to an unnamed course on the map;
  see "A player's course gets its position from the map". The iPhone prompt and reviewer notes say so. Sent to
  the App Store the same day; Google Play still had 1.0.11 in its first review.) Before it, 1.0.12 on 2 December 2026 (tag `v1.0.12`, version code 10012: Scan card on Edit the card for a
  library course, with the clean-scan proof passed back to the server, and the notices "...once it's confirmed".
  Published file checked: checksum and release certificate. The same version went to the App Store with the
  nine-hole changes of 1.0.10 and 1.0.11; Google Play still had 1.0.11 in its first review, so 1.0.12 waits for
  Play until that review ends.) Before it, 1.0.11 on 1 December 2026 (tag `v1.0.11`, version code 10011: nine-hole rounds count towards the
  handicap as the World Handicap System counts them; see the handicap note near the top. The terms, privacy page
  and home page on icant.golf were changed and deployed with it, by hand in `site/`, because `play-store/pencil/`
  also held another session's unpublished policy edits that were not this release's to publish. The published file
  was downloaded and checked: checksum and release certificate.) Before it, 1.0.10 the same day
  (tag `v1.0.10`, version code 10010: nine-hole courses laid out for one
  nine. The course page adds each hole's index, the summary and the shared "My card" keep a running score against
  par, New round numbers every hole, the shared "Everyone" card fills the page, and Home's last round says
  "9 holes". The published file was downloaded and checked: checksum and release certificate.) Before it, 1.0.9
  the same day (tag `v1.0.9`: Home names the handicap "Unofficial handicap", as the Handicap screen always has, in both its layouts.)
- 1.0.8 on 30 November 2026 (tag `v1.0.8`: the icon redrawn, with a thicker pencil, a larger flag
  and a flatter green; on Android it now sits wholly inside the launcher's safe circle. The drawings in `design/`
  still hold the old logo, so do not run `scripts/import-design.mjs --force` over `src/views/About.html` or
  `Welcome.html` without carrying the new one across). Before it, 1.0.7 (tag `v1.0.7`: the settle-in effect no longer replays on every redraw,
  which showed as a flicker; Back from a round goes Home; and ten more fixes from a bug sweep, listed in the commit).
  Before it, 1.0.6 (tag `v1.0.6`: on the welcome screens, "I don't have one yet" and
  "Not now" sit under the orange button, which now keeps the same place on every step). Before it, 1.0.5 (tag `v1.0.5`: long names fit on the scoring screen, scorecard,
  end-of-round sheet and shared card; the scorecard's Total line stays on one line; Home's chart starts from
  the first round; What's new lists Stableford). Before it, 1.0.4 (tag `v1.0.4`: blank Home fitted to the phone with the whole name, a
  putt for the first-round hint, Rounds before a first round). Before it, 1.0.3 (tag `v1.0.3`: blank card on the empty Home, empty boxes for courses
  with no card, position retry). Before it, 1.0.2 (tag `v1.0.2`: the handicap is labelled "Unofficial handicap"; no screen says
  "Handicap index", the official system's own name). 1.0.1 went out earlier the same day (tag `v1.0.1`).
  `pencil-releases` holds the latest `Pencil-vX.Y.Z.apk`, `Pencil.apk`
  and `latest.json`; the published file was downloaded and checked (checksum, release certificate, version code
  10001). To release again: an annotated tag whose message has a "- " line for each thing that is new (they become
  the GitHub release notes), then `git push origin vX.Y.Z`. Before each release the policy and terms are checked
  against the code (`play-store/pencil/policy-check.md`). Store notes (`store/ios/metadata/*/release_notes.txt`,
  and the same text on Google Play) are a few short lines on what a player will notice that is new. Fixes are
  never listed one by one: a last line, "Bug fixes and improvements.", covers them all (the owner's rule, 12 Dec 2026).
- The owner's phone took the in-app update to 1.0.2 on 30 November 2026 ("it updated"), so the update prompt,
  download and install are confirmed on a real phone. The emulator does not run on this computer.
- The website's hero shows the two stores' badges and no longer links to the Android file (since 1 December 2026).
  The App Store badge links to the listing since 2 December 2026, and the Google Play badge links to Pencil's Play
  listing since 5 December 2026 (both through `.soon a` in `site/styles.css`).

## The iPhone app

`ios/` is a small Swift shell (XcodeGen makes the Xcode project from `ios/project.yml`; nothing here can build it,
so `.github/workflows/ios.yml` does, by hand, on a GitHub Mac, and keeps screenshots from the simulator).
Bundle id `com.matisseduffield.pencil`, iPhone only, iOS 17 or later, dark only.

- It bundles `ios/bundle/web`, a copy of `web/` made and checked by `node scripts/ios-bundle.mjs`. The check
  stops the build on a file it was not told about and on any word on its `FORBIDDEN` list (Android, the
  other store, the updater): the iPhone app must hold nothing meant for another phone. Keep comments in `src/`
  free of those words.
- `ios/Shell/Shell.swift` is the whole shell: the screens are served from `app://pencil/`, the bridge is the same
  `window.pencilApp` messages, the phone's position comes through the app (one system prompt, accuracy about a
  kilometre), the camera is granted to the app's own screens only, links open in Safari or Mail, and a copy of
  what the screens have saved is kept in `Application Support/storage.json` in case iOS clears web storage.
- In a debug build, `-seed` starts with a player set up and `-page '/#/courses'` opens a given screen
  (`ios/shots.sh` uses both for the simulator screenshots).
- `ios/App/PrivacyInfo.xcprivacy` declares what leaves the phone: a scanned photo, a course or card added to the
  library, and a rounded position. None is tied to a person.
- **Builds and opens in the simulator** (30 November 2026, after the repo was made public): compiled first time with
  no warnings of ours. Seen in the simulator: Welcome, Home, Courses, the course picker, the scan screen and About
  (which shows the version the app hands over). A debug build started with `-probe` writes what its page can reach
  to `Documents/probe.txt`, kept with the screenshots: the page is a secure context, has the camera interface,
  the bridge and its storage, and reaches icant.golf. GitHub's Mac is in America, so "near you" finds no courses
  there; the screens now say so, which is also what an App Store reviewer in America will see.
- **Not checked, and cannot be in a simulator:** the camera itself, the location prompt, the share sheet, the tick,
  and the copy of storage being put back. These need a real iPhone through TestFlight.
- **On the App Store since 2 December 2026** (Australian time): version 1.0.9, "Pencil: Golf Scorecard",
  https://apps.apple.com/au/app/pencil-golf-scorecard/id6840923291 (App Store Connect id 6840923291). Builds go
  up with `ios-release.yml`; the listing words and screenshots with `ios-listing.yml` (`store/ios/`).
- Next iPhone version (1.0.11 or later, with the nine-hole changes): before sending it, change the description's
  "After three finished 18-hole rounds" and the reviewer notes' "A round of fewer than 18 holes ... does not count
  toward the handicap" in `store/ios/`, and set `P.storeUrl` (`src/app/60-misc.js`) so About's Rate button opens
  the listing (then add to the privacy policy that Rate opens the store page).

## The Apple Watch app

`ios/Watch/` is Pencil on Apple Watch: a small SwiftUI app that scores the round that is on in the iPhone app. A
watch cannot show the phone's screens, so these are drawn to match them, with the same two typefaces
(`ios/Watch/Fonts`, the files of `src/fonts` as TTF) and colours. It rides inside the iPhone app (target
`PencilWatch` in `ios/project.yml`, bundle `com.matisseduffield.pencil.watchkitapp`, watchOS 11 or later), so there
is one listing and one download. A round is started on the phone; the watch never chooses a course or players.

- **Screens** (`Screens.swift`): one screen a hole, with its number, par and length, and every player with where
  they stand. A tap on a name opens that player's row of scores: par in the middle, one score either side, a swipe
  sideways for the rest, as on the phone; the next player still without a score follows by itself. Playing alone,
  the row is on the hole screen. Holes are pages one above the other (a swipe up or the crown), so a sideways swipe
  always belongs to the scores. After the last hole: the total and Finish, or "Save 7 holes" for a round cut short.
  Everything is drawn on a 208-point-wide design and scaled to the watch.
- **The rules, once more** (`Rules.swift`, Foundation only): where a player stands, the strip, Stableford points
  and the row of scores, written again in Swift. `scripts/watch-fixtures.mjs` makes test rounds with the answers
  `src/lib.js` gives, and `ios/WatchCheck/main.swift` works each one out again and fails on any difference. The
  row of scores itself is `L.scoreKeys`, which the phone's hole screen draws too, so there is one definition of it.
- **Staying in step** (`Store.swift` on the watch, `ios/Shell/WatchLink.swift` on the phone, WatchConnectivity:
  straight between the two devices, no server). The page sends the round as `L.watchCard` makes it (the holes in
  the order played, every score), only when the app says a paired watch has Pencil on it. A score tapped on the
  watch is saved there first and shown at once, so it works with the phone out of reach; it goes to the phone
  with a number that only rises, again and again until the phone's next copy of the round says it has it (`ack`).
  On the phone the shell keeps those scores on disk until the page has taken them (`watchSeen`), because they can
  arrive while the app is asleep with no page running. `L.watchApply` adds them to the round: a score the phone
  changed after it was tapped on the watch is not undone when the watch's copy arrives late (`P.touch` remembers
  when, under `pencil.watch`), and Finish on the watch finishes the round as the phone's own button does.
- **In the watch's widget stack** the system already shows the iPhone's lock-screen score by itself. A tap on it
  opens the watch app (`WKSupportsLiveActivityLaunchAttributeTypes`). It has no layout of Pencil's own yet.
- **Checking it**: `.github/workflows/watch.yml` runs on pull requests that touch any of this. It checks the rules,
  builds the watch app and the iPhone app that carries it for the simulator, and takes pictures of every screen on
  a watch simulator (`ios/watch-shots.sh`; a debug build takes a made-up round from `-demo`, so no phone is needed
  beside it), on the largest ordinary watch and a few again on the smallest. It builds the watch app once more the
  way it ships, for a real watch, and taps through it as a player would (`ios/WatchUITests`, made into its own
  project by `ios/watch-tests.yml` so the project that ships has no tests in it). The pictures are in the log as
  `SHOT` lines and in the run's files; the App Store's Apple Watch screenshots
  (`store/ios/screenshots/en-AU/watch-*.png`, 416 by 496) are five of them. What a simulator cannot show is
  the link between a real phone and a real watch: that needs a round with both, through TestFlight.
- Not there yet: starting a round on the watch, giving a hole its par on the watch, a complication, Wear OS.

## The website

`site/` is plain HTML and CSS (no scripts; the headers forbid them). `site/index.html` is written by hand;
`node scripts/site.mjs` writes the privacy and terms pages from `play-store/pencil/`. It only lays the words out
(numbered sections, a contents list that stays in view on a computer and folds away on a phone, and a small table for
each "**Name**" followed by "Label: text" lines); it never changes them. It also writes the not-found page.

The home page is laid out like Pencil's page on teloone.au (since 12 December 2026): the name and the store
badges beside a phone that changes screen, a row of the store pictures with dots under it, six "What it does"
tiles and four "What it doesn't do" tiles. Its styles are `site/home.css`, taken from that page's; the other
pages keep `site/styles.css`, which still holds the old home page's rules, unused. teloone.au moves its page
with a script and icant.golf has none, so here the phone's screens, the label beside it and the bars under it
change on timed CSS animations, the dots are links to the pictures (a mouse cannot drag the row), and the
lit dot follows the row with scroll-driven animations where the browser has them (plain dots where not).
There is no "More apps" row: the privacy policy says what the home page links to. The pictures:
- `site/img/screen-1..4.webp` (600 x 1298): the phone's screens. Each is the app at 414 x 810, twice as
  sharp, dark, in metres (`?demo=playing`, `?demo=all`), with a status bar and home bar drawn on.
- `site/img/panel-0..8.webp`: the store pictures as teloone.au shows them (the wide one first). 0, 1 and 3
  were made again from the app on 12 December 2026 because the store's then still showed the Card page the app no longer has (the store's own, `store/ios/screenshots` and `store/play`, were replaced with the same three the same day);
  the rest are teloone.au's files.
  The stores' own pictures (`store/ios/screenshots`, `store/play`) were all made again on 14 December 2026 from
  1.1.11, every one upright: the App Store turns a wide picture on its side when the rest of the set is upright.
  Each is laid out in its final pixels with the screens photographed at the size they are shown, so nothing is
  scaled afterwards. The site's panels are still the earlier set.
  `store/ios/header/` holds the App Store's product page header (iOS 27 and later): a 3840 x 1646 picture and a
  ten second loop of the same card filling in, headline inside Apple's safe area. fastlane does not send these: the
  `ios-listing` workflow's `header-send` does (`store/ios/header.mjs`), putting the video on a version that is
  still open, or sending it for review on its own when none is.
Picture addresses carry `?v=1`; change it when a picture changes. The design boards of the home page
(`SiteHome`, `SiteHomePhone`) are still the old page: `scripts/boards.mjs` reads only `styles.css`, and
`design/site-assets.json` lists the old pictures.

The picture chat apps show beside a link (`site/img/share-card.png`, 1200 x 630) is `scripts/share-card.html` opened at that size: the name, one line and nine holes of a card, laid out like Muster's and Dailies' pictures (drawn on 12 December 2026). `node scripts/serve-site.mjs 5199` (launch entry
`pencil-site`) shows the site on this computer. The Worker serves `site/` when it is deployed. The privacy, terms and not-found pages went live as they stand on 30 November 2026.
Cloudflare was adding its Web Analytics script to every page it served to a browser. The site's headers now
carry `Cache-Control: no-transform` on its pages, which makes Cloudflare serve them untouched: checked on
30 November 2026, no page carries the script. The cost is that Cloudflare no longer compresses those pages
(the privacy page is about 97 KB). Switching Web Analytics off for icant.golf in the Cloudflare dashboard
(Analytics & Logs, Web Analytics) would let `no-transform` come out of `scripts/site.mjs` and bring compression back.

## Looking after the library

    node scripts/courses.mjs pending            # courses players added, waiting to be approved
    node scripts/courses.mjs approve <id> ...
    node scripts/courses.mjs reject <id> ...
    node scripts/courses.mjs find <text>        # any course, with its card
    node scripts/courses.mjs clear <id>         # take a wrong card off, so the next player can add it again
    node scripts/courses.mjs fixes              # corrections players sent for cards already there, with what differs
    node scripts/courses.mjs accept <fix id>    # put one in place for everyone
    node scripts/courses.mjs drop <fix id> ...
    node scripts/courses.mjs history <id>       # every card a course has had, and when each was replaced
    node scripts/courses.mjs undo <id>          # put back what a course was before its last change

`pending` also says how many corrections are waiting. A correction is a row in `fixes`: the whole card as the
player's phone has it, under the course's own name.

**The library decides for itself from 13 December 2026** (`AUTO_FROM` in `wrangler.toml`; asked for on 2 December
2026: "I have absolutely no interest in manually checking anything"). Nobody checks by hand; the commands above
still work if a card ever needs putting right. The rules are in `worker/agree.mjs` and `worker/worker.mjs`:

- **Corrections** are votes. Each sender's latest correction for a course is kept for 90 days (one a sender, up to
  30 a course). For every number on the card (each hole's par, the indexes, the tees as a whole, then each tee's
  lengths, rating and slope) the answer with the most votes wins if it has at least two and strictly more than any
  other. A sender's vote counts once; a clean scan of the course's own card counts twice, except on a card from the
  club's website. So one clean scan changes a card at once, one typed correction never does, two senders who agree
  do, and a tie changes nothing (no flip-flopping). A different number of holes needs two senders with the same card.
- **A clean scan** is a read with nothing in doubt and a name printed: `/api/scan` returns a `proof`, an HMAC of the
  day, the name read and every number read, signed with the salt in `meta`. It counts only if it is from that day
  or the day before, the numbers sent are exactly those read, and every telling word of the printed name is in the
  course's name, other names or town. Nothing is stored to check it.
- **New courses** go live from a clean scan whose printed name is the name given, or when a second sender adds a
  course with the same telling words and the same pars (the first goes live, later copies become 'no'). A name with
  no telling words, or one the library already has, stays waiting. Unconfirmed after 90 days: deleted, history too.
- **Senders** are told apart by a code from their connection (`senderOf()`: the salt and the IP network, hashed,
  no date), kept on what waits and cleared when a course goes live. People on one connection are one sender, and
  someone with two connections can be two: without accounts that is the limit.
- Edit the card has **Scan card** (app 1.0.12). The daily notice that once listed what was waiting was retired the
  same day (issue #1 closed).
## Reading a scorecard photo (`POST /api/scan`)

Claude reads the photo and plain arithmetic checks what it read. The answer is held to a fixed shape. The key
is the Worker secret `ANTHROPIC_API_KEY` (Console key `pencil-server`, set by the owner on 2026-11-29).

**Who reads it.** `READERS` in `worker/worker.mjs` has two; `SCAN_FIRST` and `SCAN_SECOND` in `wrangler.toml` pick.
Measured on 2026-11-29 through the live server on five made-up cards of 90 numbers each (a sharp photo, a
small blurred one, a second layout in yards with men's and ladies' rows, and two rough ones: tilted, in
perspective, with glare, shadow, noise and handwriting):

| Reader | Sharp photos | Rough photos | Cost a photo |
|---|---|---|---|
| `quick`: Claude Haiku 5.5, no thinking, low effort | 0 or 1 wrong of 90 | 10 and 13 wrong of 90 | about 0.05 US cents |
| `careful`: Claude Sonnet 5.5, adaptive thinking, medium effort | 0 wrong | 0 wrong | about 1 US cent (0.9 to 1.5) |

The owner chose accuracy over cost (a course is only scanned once, by one person), so `careful` reads every
photo. Daily caps: 12 photos a connection, 300 in all. These were generated cards, not real phone photos.
The test cards and the checker are not kept in the repo; make new ones the same way if this is revisited.

**The checks that are not AI** (all in `build()`, `sums()` and `doubts()`), each of which flags cells for the
player to look at on the review screen (designed, not built):
- The card adds itself up. The model copies the printed OUT and IN totals, and each row as read must add up
  to the total printed beside it.
- Hole lengths check pars: a par that is impossible for its hole's length is corrected from the length.
- Each stroke index appears once. A hole's length suits its par. The total par is believable.

**What was learned.** The prompt has to say a card is two tables with their own rows, or the small model
repeats the front nine's pars for the back nine. Lengths (three digits) are read far more reliably than pars
and indexes (one or two digits in a dense row). Setting `SCAN_FIRST = "quick"` and `SCAN_SECOND = "careful"`
gives a cheap first read with the careful one only when a check fails; it was not chosen because a wrong
number that passes every check would slip through.

## The course library

One Cloudflare D1 database (`worker/schema.sql`). About 20,400 courses in Australia, New Zealand, the US,
the UK, Ireland, Canada and South Africa take about 9 MB; the whole world would be about 15 MB, so nothing about its size needs care. Each course is one row:
its name, place, website and other names in columns, and its card as JSON (`par`, `si`, `tees` with lengths,
rating and slope, and `women` where a club prints its own par for women; a tee's `wr` and `ws` are the
women's rating and slope). The app does not use the women's figures yet; they are kept because clubs print them.

**Where a card came from is recorded** (`card_src`, `card_url`, `card_at`): `osm` the map, `club` the club's
own website with the page and the day it was read, `user` or `scan` a player. `GET /api/export` hands this out.

**A player's course gets its position from the map** (`worker/place.mjs`, from `PLACE_FROM`, 4 December 2026). The map
has many courses drawn with no name (Lochiel Park's par 3 in Campbelltown is one, with all nine holes). The
import keeps those in `spots`: only a position, and the pars if every hole is drawn; nobody sees them and they
are not in the export. A new course is matched to one near where it was sent from: the phone's rounded
position (`near`, sent with a new course from app 1.0.13) within 3 km, or Cloudflare's guess within 50 km if
the map's pars are exactly the card's. Different pars on the map rule a drawing out; two that fit equally mean
no match. The course takes the drawing's position and its id in `osm`, and a later import never adds that
drawing as a course of its own. Nobody's position is stored, and a position sent in a body is never used.

**If no drawing fits, the course takes the place of a town** (`worker/town.mjs`, from `TOWN_FROM`, 14 December 2026).
The `towns` table holds the world's cities and towns of about a thousand people or more (GeoNames, CC BY 4.0;
`scripts/towns.mjs` makes the file to load). A new course takes a town its name mentions within 300 km of where
it was sent from, or else, only with the phone's rounded position, the nearest town within 30 km. The course keeps
the town's position, name (`place`) and country (`cc`), so every course a player adds can be on the map. A live
course with no position is looked at again each night and on the dashboard's Refresh: it takes the town it names
only if no other town shares the name.
Commercial maps (Apple, Google) know more courses, but their terms restrict storing and republishing their
results, which an open library does, so only OpenStreetMap's drawings are used.

**Every change is kept.** Two triggers copy a course into `history` before its card, name or status changes,
whoever makes the change. `courses.mjs history` shows it and `undo` puts the last one back.

**Search** is on `find`: the name, the other names and the town, in small letters with accents and
punctuation taken out (`searchKey` in `src/lib.js`). Every word typed has to be in it, in any order, so
"st michaels", "adelaide royal" and "aston hills" (a new name for an old club) all work. The app filters
its own saved courses the same way from the release after 1.0.7; older apps only show a result whose name
holds exactly what was typed.

### Building it

    node scripts/osm-import.mjs AU NZ           # writes worker/seed/osm-AU.sql and osm-NZ.sql, and a summary
    npx.cmd --yes wrangler@4 d1 export pencil --remote --output backups\pencil-<date>.sql --config worker\wrangler.toml
    npx.cmd --yes wrangler@4 d1 execute pencil --remote --yes --file worker\seed\osm-AU.sql --config worker\wrangler.toml

**Countries the cloud cannot reach the map from.** Claude's cloud sessions cannot reach the map's servers, so
`.github/workflows/course-fetch.yml` asks for them: change `.github/course-fetch.txt` on a `claude/` branch to
the country codes wanted and push: each line is one job, its codes asked one after another (`ES PT IT` on a
line; a long line takes about a minute a country). Each answer comes back gzipped in `raw/` on that branch;
unzip it into `.cache/osm-<code>.json` and build as above. `raw/` is deleted before the branch is merged. The US
and Canada are asked state by state (`BY_STATE` in `scripts/osm-import.mjs`).

**How far the map's cards can be trusted** (spot checks, 8 December 2026). Agents checked 191 sampled courses
in the UK, Ireland, South Africa, Canada and the US against the clubs' own websites. About 97% were real, open courses
in the right place. Cards were the weak part: pars put on the wrong holes, a few stroke indexes given and
wrong, and nine holes of an eighteen-hole course. So a card from the map is now kept only when each hole's
drawn length (tee to green) suits its par, stroke indexes only when every hole has one, and never nine holes
of a course the map says has eighteen. Of the cards the length check turned away in Canada and the US, 13 of 16 were wrong.
Where cards are in yards (US, UK, Canada) a hole length on the map counts only when its unit is written.
The US is fetched one state per job (`US-CA` in `.github/course-fetch.txt`), each saved as `.cache/osm-US-CA.json`.
A club entry with `"nocard": true` takes away a map card the club's own figures show is wrong.
Closed courses ("(closed)", `disused=yes`), practice grounds and driving ranges stay out, and a course the map
calls only "Old Course" takes its venue's or owner's name ("St Andrews Links (Old Course)").
**The rest of the world** (13 December 2026). Every other country the map has courses for is loaded: about
9,200 courses in 180 countries and territories. What the importer learned for them: mini golf, ranges, park
golf, football golf, schools, clubhouses and single holes in other languages stay out; a point or a small
outline needs golf, links, country or course in its name (in Japan, Korea and China a club, country, course or
links word, as "… Golf" there is a range as often as not); a name in other writing goes by its English or Latin
name where the map has one, with the name as written kept as another name and searchable; a hole that names its
course goes to the outline of that name, as the boxes of courses lying in among each other overlap. `"keep":
true` in a club entry keeps a real course the name rules would drop; `"hide": true` takes out one that is not a
course. Cards were checked against published ones for 16 courses: 12 exact. The four wrong were at resorts with
courses side by side (one hole's par wrong on the map at Camiral Tour, Emirates Faldo and Teeth of the Dog;
the neighbour's holes at Tucker's Point): each is put right or held back in `worker/cards/`.
OpenGolfAPI (US) was looked at and not used for cards: its bulk list has only names and total pars, and its
hole data showed stroke indexes that were simply 1 to 18 in order.

The map's answer is kept for a week in `.cache/` (not committed), so adding a club's card and building again
does not ask the map each time; `--fresh` asks again. `backups/` is not committed either: a backup holds the
secret used to scramble callers' addresses. Loading is safe to repeat. What a load may change is written
above `toSql()` in `scripts/osm.mjs`; in short, the place and name follow the file, a club's card beats the
map's, the map's card only replaces the map's, and a card a player typed stays until a club's own card is
read after it.

From the map (`scripts/osm.mjs`): every named course with its position, website, other names and town; a card
where every hole is drawn with a par; stroke indexes only when no number is used twice; tee lengths only when
every hole has one that suits its par. Three checks keep bad cards out:

- A course whose holes do not add up to the total par the map gives for it goes in with no card. This caught
  Echunga, where the map was one stroke out against the club's own card.
- The same hole drawn twice is fine if both say the same par. More than three such holes means two courses
  with nothing to tell them apart, and no card.
- Holes that name their course ("Moonah 7") are dealt out to a course of their own, "The National Golf Club
  (Moonah)", when at least nine say the same name.

From clubs (`worker/cards/AU.json`): one entry a course, with the page it was read from, the day, and the
totals as the club prints them. `checkCard` in `worker/rules.mjs` turns away an entry whose pars or lengths
do not add up to those totals, or whose stroke indexes are not one each. An entry may also only put a name
or website right, add a course at a venue (`at`), or hide a venue's own row (`hide`).

**Rules for a club's card.** Only the club's own website (its pages, or a card it hosts). Only numbers that
can be checked against something else the club prints: pars against the printed par, a tee's lengths against
its printed total (where only the lengths are printed in total, lengths that add up vouch for the pars on
the same pages). A stroke index only if it is one each and current. A rating only as a scratch rating with
its slope, on the club's current card, course page or a dated chart, and never when two of the club's pages
disagree; an old whole-number rating with no slope is left out. What cannot be checked is left out and said
so in the entry's `note`, not guessed. A tee that plays to a different par is a different card ("Echunga Golf
Club (Orange)"). A club's entry may also name a course the map draws without a name (its map id), place a
course the map does not have at all (`lat`, `lng`, an id starting `au-`), say the map had a name wrong
(`"was": false`, so the old one is not kept as another name), or take away a website that is not the club's
(`"website": null`).

**What the first twenty clubs showed** (South Australia, 30 November 2026). Six published a card with
lengths that added up to its printed totals, six more gave pars (and sometimes an index or ratings) that
could be checked, eight had nothing that could be. On eight of the nine courses where both the map and the
club gave pars, they agreed hole for hole, and the ninth was the one the total-par check had already
caught; stroke indexes on the map were out of date at two of three. So the map's pars can be trusted where they are
complete, its indexes less so, and lengths and ratings only come from clubs. Clubs' websites disagree with
themselves often (hole pages against the card, last year's ratings against this year's), which is why the
totals check matters. Reading one club's site took an AI reader about 40,000 tokens and 10 to 30 pages.

**The next fifty** (the rest of South Australia, 30 November 2026) gave 14 more cards: 10 with lengths that
add up to the club's totals, and pars (with ratings for Kapunda) for the other four. A third of country clubs have no website of their own
or one that has lapsed, and the map's address for some was by then another club's or a gambling site, so
those were taken away. Two courses on the map's own evidence: Robe's holes and the club's pages agree on
par 70, where the map's total said 72, and the Patawalonga at West Beach, missing because the map draws its
holes but no outline, went in where its holes are. The map also had three courses with no name (Lady Bay,
Barmera, Mount Pleasant) that clubs' sites and street addresses could put a name to, and nine names out of
date.

**Fifty in Victoria** (mostly Melbourne, 30 November 2026) gave 27 cards, 20 of them with lengths that add
up and 11 with ratings and slopes (three more with slopes only), including both Royal Melbourne courses, Long Island's three routings at The National and
Peninsula Kingswood's two. City clubs publish more than country ones, but often as hole pages with no
totals; where those pars agree hole for hole with the map's, they are taken (Medway, Victoria, Moonah
Links). Some clubs print a different men's stroke index for each tee; then none is given, since the app
holds one. A tee that plays to its own par is its own card ("Royal Melbourne Golf Club (West, Red)").
Venues with more than one eighteen are now listed by course: the venue's row becomes the first course and
the others are added at it.

**Fifty in Sydney** (30 November 2026) gave 29 cards, 18 with lengths that add up and 12 with ratings and
slopes, among them The Australian, both Royal Sydney courses, Elanora and The Lakes. Sydney's clubs change
often: Moore Park and Chatswood now play 12 holes (which the library cannot hold yet), Lane Cove plays a
temporary par 60 during building works, The Coast moved to new tees in April 2026, Warringah renumbers its
holes on 9 December 2026, and Kogarah has closed. Where the map's stroke index is out of date and the club
gives none, the entry says `"si": null` so the map's is not kept.

**Fifty in south-east Queensland** (Brisbane, Gold Coast, Sunshine Coast; 30 November to 1 December 2026)
gave 23 cards, 15 with lengths that add up and 14 with ratings and slopes: Indooroopilly's six eighteens
(rated, with the club's 2025 indexes), Coolangatta & Tweed Heads' River and West, Lakelands, Palm Meadows,
Maroochy River and The Pines at Sanctuary Cove among them. Several big clubs (Royal Queensland, Brookwater,
Royal Pines, Twin Waters) publish only totals, and Keperra's three eighteens give pars with nothing to check
them against.

**Every other club with a website** (1 December 2026): about 870 courses in the rest of Australia and in New
Zealand, plus a second look at every South Australian course still without a club card. At this size the
readers answer set questions (`docs/club-cards/brief.md`: is the website still the club's, has it closed or
been renamed, does a tee play its own par, does another page dispute these lengths, are the ratings current)
and one script applies the rules above to every answer the same way (`docs/club-cards/rules.mjs`;
`held-back.json` lists the few cards held back by hand, with why). It gave 224 more cards, so 331 courses now
have their club's own card. What it showed:

- About a third of clubs publish nothing usable, and another third only totals or hole pages with no totals.
- Websites decay: dozens of recorded addresses had lapsed, moved, or been taken over by casinos, betting
  sites or parked-domain sellers. Those are taken away or replaced with the club's new site.
- Courses change: closures, renamed clubs, 27-hole venues played as three eighteens, nines played twice,
  temporary layouts during works, renumbered holes. Second courses at a venue are listed by name; a course
  that is no longer 9 or 18 holes keeps no card.
- Clubs often print a different men's index for each tee, and their own pages disagree with their cards.
- A reader's guess is never taken: a par filled in from a total, a length read under an arrow, a rename taken
  from a directory, a card made with an AI image tool.

### It is open data

The library starts from OpenStreetMap. That data is under the Open Database License, which asks that a
database built from it is shared the same way. So:

- The library is open: `GET https://icant.golf/api/export` hands it out, a page at a time, with the licence
  and the credit. Courses players add become part of it.
- The app credits "Course data © OpenStreetMap contributors" on Choose a course, Courses and About, and the
  website does too.
- Nothing personal is in the library. Rounds, scores and names stay on the phone.
- A course can be in the library with a name and no card (`par: []`, "No card yet"). The first player to
  choose it types the card, which fills it for everyone at once: only numbers are taken, the name and place
  stay the library's, so there is nothing rude to approve. A course that is not in the library at all is
  still held back until the owner approves it. A different card for a course that has one waits as a
  correction (`courses.mjs fixes`).
- Do not copy from Golf Australia, the USGA rating database or scorecard sites: their terms forbid it
  (`docs/course-data-research.md`). Lengths, ratings and slopes come from clubs' own cards.

## Checking a change

    node --test
    node scripts/build.mjs
    node dev.mjs            # then, in another terminal:
    node scripts/shots.mjs shots
