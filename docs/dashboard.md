# The owner's dashboard

icant.golf/admin shows, for the owner only:

- **Pencil**: courses live, courses players added, new courses and corrections waiting, and a feed of what happened
  (courses added, cards filled in, corrections, courses going live or turned down, imports).
- **Phones using the course library**: how many phones looked up a course each day. Pencil keeps rounds on the
  phone, so this is the closest count of people playing. Counting started 9 December 2026: the nightly run adds up
  the day's request counts (scrambled codes kept two days, as before) into one row a day, and only the totals stay.
- **Downloads** for every app, from the App Store and Google Play, once their keys are set (below).

**Who is counted.** Players only (`worker/who.mjs`). Every counted request goes on one of four counters:
a *player* (Pencil itself, on a phone, from an ordinary connection); a *store test device* (Pencil on a known
tester, an emulator, or a connection from a cloud data centre or Apple's own network: the devices Google Play and
App Review open each upload on); the *owner* (any connection this page was opened from in the last 30 days, so
home wifi covers the owner's phones); and *other* (not Pencil at all: scripts, crawlers, browsers). The page's
numbers are the players'; the other three are kept beside them (`daily.kind` = `search-robot`, `search-owner`,
`search-other`, and the same for `scan` and `add`) so the page can say what it left out. What a store test device
saves to the library is not kept. In the first week (6 to 13 December 2026) about two thirds of all course lookups
were one Google Play tester and almost all the rest were the owner's own phones.

It only reads the numbers. Code: `worker/admin.mjs` (page), `worker/stores.mjs` (store reports), tables `daily`,
`store_daily`, `store_seen` (`worker/migrate-5.sql`). Pictures with made-up numbers: `node scripts/admin-shots.mjs` (set COURSES_FIXTURE to a JSON list of `[lat, lng, cc, status, src, holes, card_src]` to draw the real map).

Pages (a floating dock along the bottom: tiles grow as the pointer passes, like the macOS dock). Each shows something the others do not:

- **Overview**: the range at a glance. Four headline numbers (average players a day, cards scanned, sent to the library, Pencil downloads), each with a bar for this range and one for the range before. A tile is a button: it puts its number on the one big chart (a line when the number is busy and steady, a column a day when it is small or patchy; the range before is dotted). Then what needs a look and where Pencil is downloaded.
- **Players**: who plays and when. The year as a calendar, the average by weekday, who was counted and who was left out (a hundred squares), and a paged table by day.
- **Courses**: tabs for waiting, sent, scanned, approved, turned down and library changes, 12 a page; where cards come from; and the library as a world map: every country's outline (`worker/world.mjs`, made by `scripts/world.mjs` from Natural Earth, public domain), the ones with courses a shade stronger, a dot for every course and a pulsing one for each from a player. Click a country, or its row in the list beside the map, to move in; "World" or Escape goes back.
- **Downloads**: every app. Per day by store, per app, by country.

Ranges 7 days to a year. The page follows the device's light or dark setting, and its animations stay still for anyone who asks for reduced motion. `SERVE=5300 node scripts/admin-shots.mjs` runs the made-up dashboard at localhost:5300/admin.

## Who can open it

A Cloudflare Access application, "icant.golf dashboard", covers `icant.golf/admin` and `icant.golf/api/admin`.
Its policy lets in the owner's email address alone; Access emails a one-time code to sign in, then remembers
the browser for 30 days. The Worker also checks Access's signed token (`ACCESS_TEAM`, `ACCESS_AUD` in
wrangler.toml), so the page refuses everyone if Access is ever switched off. To narrow it further, set a secret
`ADMIN_EMAILS` (comma-separated) and only those addresses get in.

## Connecting the stores

Only the owner creates and handles these keys. Then, from the pencil folder on the PC:

    node scripts/store-keys.mjs

It asks where the files are, and puts them into the Worker as secrets. Nothing is written to the repo.

**App Store Connect** (all iPhone apps):
1. App Store Connect > Users and Access > Integrations > App Store Connect API > Team Keys > +.
2. Name it "icant.golf dashboard", Access **Sales**. Generate, then Download API Key (the .p8; Apple lets you download it once).
3. Note the Key ID (in the list) and the Issuer ID (above the list).
4. Vendor number: Payments and Financial Reports, top left under your name.

**Google Play** (all Android apps):
1. console.cloud.google.com, project "telo-one": IAM and Admin > Service Accounts > Create. Name it
   "play-reports", no roles. Open it > Keys > Add key > JSON. A .json file downloads.
2. Play Console > Users and permissions > Invite new users: the service account's email. Account permissions:
   **View app information and download bulk reports (read-only)**. Invite.
3. Play Console > Download reports > Statistics: Copy Cloud Storage URI (`gs://pubsite_prod_rev_...`).
4. Google can take up to a day before a new service account can read the reports.

Reports are read at 3:00 and 15:00 UTC, and by Refresh on the page. Apple's numbers start from 12 months back
(month totals) and day by day from the first of last month; Play's from each month's file.
