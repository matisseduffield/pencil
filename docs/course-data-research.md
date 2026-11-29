# Pencil: where to get golf course data

Researched 29 November 2026. Read-only web research plus a handful of live OpenStreetMap queries. Nothing was signed up for, no API keys were requested, and no site that forbids automated access was scraped.

**How to read the source notes.** I am limited to one verbatim quotation in this document, so licence and terms claims are given as close paraphrases with the clause number and the URL, so each can be checked in a few seconds. The one verbatim quote is the OpenStreetMap rule in section 3.1, because the whole plan turns on it. This is research, not legal advice.

---

## 1. Recommendation

1. **Seed every course's name and location from OpenStreetMap (OSM).** It is free, worldwide, and close to complete for Australia: 1,562 golf course objects (1,468 named) against an older published estimate of about 1,616 courses. South Australia has 153 objects (136 named), roughly 120 to 125 real courses once duplicates, driving ranges and the single-hole Nullarbor Links stops are removed.
2. **Import OSM's hole pars and stroke indexes where a course has them**, flagged as unchecked. That is about 383 Australian courses (25%) with nine or more pars, and 33 in SA. Stroke index is much rarer: 77 courses nationally, 12 in SA.
3. **Type in metropolitan Adelaide by hand before launch** (roughly 35 to 40 courses) from each club's own scorecard: par, stroke index, metres per tee, scratch rating and slope. Nothing free and reusable supplies lengths or ratings for Australia, so this is the only way to have complete cards on day one.
4. **Let users fill the rest.** When a course has a name but no card, the first player types it once and everyone gets it. Say in the terms that course details people add are shared and published openly.
5. **Treat the whole course library as open data under OSM's licence (ODbL)** and publish a periodic export. Keep rounds, players and scores in separate tables; those stay private and are not affected.
6. **Do not copy from Golf Australia, the USGA rating database, or scorecard websites.** Their terms forbid automated collection. Ask Golf Australia directly for permission instead.
7. **Skip paid APIs at launch.** None allows pre-filling a library, the two affordable ones could not be confirmed for Australia, and their data cannot legally be mixed into an openly published table.
8. **For the United States later**, OpenGolfAPI (16,845 courses, same licence as OSM, free) fits this plan with no extra legal work.

**What an Adelaide user finds on day one:** every SA course by name or "near me"; full cards with lengths and ratings for the metro courses you typed in; pars already present from OSM for a further dozen or so country courses (for example Echunga, Robe, Tumby Bay, Ardrossan, Mount Gambier); and a one-time "add the card" prompt for the remaining country courses.

---

## 2. Source-by-source table

Fields: N = name and location, P = par per hole, SI = stroke index, L = length per hole per tee, R = course rating and slope.

| Source | Fields | Australian coverage | Cost | Store and serve to our users? | Attribution |
|---|---|---|---|---|---|
| **OpenStreetMap** | N strong; P partial; SI thin; L almost none; R none | 1,562 courses; 25% with 9+ pars; 5% with 9+ stroke indexes (measured) | Free | **OK**, with share-alike on the course library | Yes: credit OpenStreetMap and point to the ODbL |
| **Hand entry from club scorecards** | All five | Whatever you type; metro Adelaide is a weekend's work | Your time | **OK** (facts, your own transcription) | None |
| **User contributions** | All five | Grows with use | Free | **OK** if your terms say contributions are shared openly | None |
| **Golf Australia / GOLF Link / GA CONNECT** | R (official), plus club details | All affiliated clubs | No public feed | **Not OK** without written permission | n/a |
| **USGA Course Rating database (NCRDB)** | R per tee | Australia is in its country list | Free to look up | **Not OK** to copy | n/a |
| **England Golf, Golf Canada, Golf NZ** | R | n/a | Free to look up | **Unclear, assume not OK** | n/a |
| **GolfCourseAPI** | N, P, SI, L, R | Claims 30,000+ worldwide; Australia **not verified** | Free 35 requests a day; US$9.99 a month for 10,000 a day | **Partly**: caching what users look up is allowed; pre-filling is forbidden; no onward sharing | Not required |
| **GolfAPI.io** | N, P, SI, L, R, coordinates | Claims 40,000+ in 160+ countries; Australia **not verified** | Not published | **OK** to store and cache for own product; no redistribution | Not stated |
| **Golf Intelligence (Stracka)** | N, P, SI, L, GPS shapes; ratings not mentioned | 135 countries claimed | US$49 a month (100 credits), US$399 a month (10,000) | **Not OK** as a library: terms forbid a local copy | Required |
| **OpenGolfAPI** | N, P, L, R for many | **None** (US only) | Free | **OK**, same share-alike as OSM | Yes |
| **Golfbert** | N, P, SI, L, R, shapes | **None** (top US courses) | Paid, by contact | Not assessed | n/a |
| **iGolf, Zyla marketplace, TeeRadar** | Various | Unknown | Unknown | **Could not verify** (sites blocked or unreachable) | n/a |
| **Overture Maps / Foursquare open places** | N only | Not measured | Free | **OK**, no share-alike | Licence notice |
| **Wikidata** | N only | 71 Australian courses | Free | **OK** (public domain) | None |
| **data.sa.gov.au / data.gov.au** | N only, patchy | A few council lists | Free | **OK** (CC BY) | Yes |

---

## 3. Details per source

### 3.1 OpenStreetMap

**What it has.** Courses are mapped as `leisure=golf_course`. Individual holes are lines tagged `golf=hole`, with `ref` (hole number), `par`, and `handicap` (stroke index). Tees are `golf=tee`, sometimes with `tee=<colour>`. The tagging pages are https://wiki.openstreetmap.org/wiki/Tag:golf%3Dhole and https://wiki.openstreetmap.org/wiki/Tag:golf%3Dtee. Neither page documents a tag for hole length, and in practice almost nobody adds one.

**Worldwide (taginfo, 29 Nov 2026):** 39,684 golf courses; 286,351 holes, of which 80% have par, 36% have stroke index and 95% have a hole number; a length tag appears on about 0.4%. 720,341 tees, 8% with a colour. About 80% of courses have a name. Most of the world's mapped holes are in the United States, so the worldwide percentages flatter the picture for everywhere else.

**Australia and South Australia:** see section 4 for the queries. In short, names and locations are very good, par is there for about a quarter of courses, stroke index for about one in twenty, and per-tee lengths and ratings are effectively absent. A hole's drawn line can give an approximate length from the back tee to the green, which is useful as a placeholder but is not a scorecard figure.

**Quality cautions.** Anyone can edit OSM, so pars can be wrong or out of date. Venues with 27 or 36 holes often have holes numbered ambiguously. SA has 17 unnamed course objects and a few duplicates. A spot check did not find The Links Lady Bay, Westward Ho, West Beach Parks or Playford Lakes by those names; they may be among the unnamed ones. Plan a manual tidy of the SA list.

**The licence (ODbL 1.0)** is at https://opendatacommons.org/licenses/odbl/1-0/. Three obligations matter:

- **Attribution.** Clause 4.3 requires a notice that makes anyone who sees your output aware that the content came from the database and that it is available under the ODbL. The OSM Foundation's attribution guidelines (https://osmfoundation.org/wiki/Licence/Attribution_Guidelines) say the credit must name OpenStreetMap, must make the ODbL clear (a link to openstreetmap.org/copyright does this), should sit near the content or where users would expect it, and should not need a tap to reveal. They also allow the credit to be shown once at app start-up, provided it can still be found afterwards from an About or similar menu entry.
  - **Practical wording:** `Course data © OpenStreetMap contributors`, linked to https://www.openstreetmap.org/copyright.
  - **Where:** one small line at the foot of the course search screen (the only place OSM data appears), and again on the About page with the words "available under the Open Database License". This is the one legal line that should not live only on the About page.
  - **In the published export:** a readme naming OpenStreetMap and linking to the ODbL (guidelines, "Databases" section).
- **Share-alike.** Clause 4.4 says a database derived from OSM that you use publicly must itself be under the ODbL. Clause 4.4(c) makes clear that showing results from it in an app counts as public use. Clause 4.6 then requires you to offer the derived database, or a file of your changes, free of charge. Clause 4.4(d) forbids adding content that cannot be released on those terms.
- **The exception: collective databases.** Clause 4.5(a) says independent databases kept alongside OSM data are not caught. The OSM Foundation's Collective Database Guideline (https://osmfoundation.org/wiki/Licence/Community_Guidelines/Collective_Database_Guideline_Guideline) draws the line: OSM and other data stay independent so long as each type of data is, in the guideline's words, "either all OSM or all non-OSM within the same regional cut". A regional cut is, roughly, a country.

**What that means for Pencil.**

- *Rounds, players, scores, groups:* your own data that merely refers to a course by ID. The guideline's first example (a business's own phone numbers linked to OSM restaurants) says such data is not subject to share-alike. Keep it in separate tables.
- *The course library itself:* here OSM rows, hand-typed rows and user-typed rows are the same kind of thing, de-duplicated into one list. The guideline's third example (a proprietary restaurant list topped up from OSM with duplicates removed) says that case is not protected and may fall under share-alike. Likewise, if par comes from OSM for some Australian courses and from users for others, par is neither all-OSM nor all-non-OSM for Australia.
- **So assume the course library is a derivative database and must be shared.** For a free app with a community library this costs almost nothing: publish a monthly export of the course tables (name, location, holes, tees, ratings) at a public address with the readme above. That satisfies clause 4.6.
- **Two consequences to design for.** First, users must agree that course details they add are shared under the ODbL; one sentence in the terms does it. Second, nothing with a no-redistribution condition (any commercial API below) can go into those tables.
- **The alternative, if you ever want the scorecards to stay private:** take only name and location from OSM, never import OSM pars or stroke indexes, and source every scorecard field from elsewhere. Under the guideline's third and fourth bullets that is a collective database, and only the name-and-location layer carries OSM's terms. You would give up the 383 Australian courses' worth of free pars.

**How to import.** Australia's courses and holes came back from one Overpass request at about 2.5 MB, so Overpass is fine for Australia. For the whole world, use country extracts from Geofabrik filtered with osmium rather than leaning on the public Overpass servers.

### 3.2 Golf Australia, GOLF Link and GA CONNECT

- Golf Australia is retiring GOLF Link in favour of GA CONNECT and has moved its website to golf.com.au. The old ratings page (golf.org.au/courseratings) now redirects to a not-found page. I did not go looking for the new location with automated browsing, because of the term below.
- The current terms are the Australian Golf Terms of Service, version 1.0, effective 1 October 2025: https://golf.com.au/terms.
  - Clause 6.2(c) lists, among things users must not do, using scraping tools, bots or other automated methods.
  - Clause 7.1 grants only a personal, non-transferable, revocable licence for personal, non-commercial purposes.
  - The definition of "Services" in clause 19 expressly includes their websites, apps and APIs.
- There is no public API or open dataset. Access for software companies is by accreditation (the older Tier 3 provider scheme, now GA-licensed software such as MiClub, SimpleGolf, Golf Genius and GolfBox). That last point comes from a search-result summary of https://help.golf.com.au/support/solutions/articles/51000417574-how-does-this-affect-us-as-a-t3-club- and I did not open the page.
- **Verdict: not OK to copy.** The ratings themselves are facts printed on every club's scorecard, so typing them in from a scorecard is a different matter (see 3.9).

### 3.3 USGA National Course Rating Database (NCRDB)

- https://ncrdb.usga.org/ is a public lookup of course rating, bogey rating and slope per tee. Its country list includes Australia, New Zealand, England, Scotland, Wales, Ireland, Northern Ireland and Canada, so it is effectively the shared World Handicap System ratings lookup. It does not give hole-by-hole par, stroke index or lengths.
- The lookup page shows no terms link of its own. The USGA's general Terms of Use (https://www.usga.org/terms-and-conditions.html, last updated February 2019) cover its websites:
  - Section 1(a): access is limited, personal and non-commercial.
  - Section 4(c): no copying, distributing or offering the services or their content as a service.
  - Section 7: no commercial reuse or republication of content, and no spidering, screen scraping or database scraping.
- **Verdict: not OK to copy.** Fine for a person to look up a rating by hand.

### 3.4 England Golf, Golf Canada, Golf New Zealand

- Their ratings are in the NCRDB above. Golf Canada also runs its own course lookup; its terms (https://www.golfcanada.ca/terms-of-service/) say the services remain Golf Canada's exclusive property and bar reproducing its material, but I found no clause aimed specifically at scraping or at ratings data.
- I did not find a reusable ratings download, an open licence, or an API from any of them. England Golf's and Golf New Zealand's own terms were not checked.
- **Verdict: unclear; assume not OK** without written permission. In the UK and Ireland, databases also have a separate legal protection that Australia does not have, which makes bulk copying riskier there.

### 3.5 GolfCourseAPI (golfcourseapi.com)

- **Claims:** data for over 30,000 courses worldwide. No country breakdown, and no stated source for the data.
- **Fields** (from https://api.golfcourseapi.com/docs/api/openapi.yml, version 1.4.0): club and course name, address, latitude and longitude, and per tee: name, course rating, slope, bogey rating, front and back nine ratings, total length, and per hole par, yardage, stroke index, and metres where the scorecard is metric.
- **Price:** free at 35 requests a day; Pro US$9.99 a month for 10,000 a day; Enterprise US$24.99 a month for 100,000 a day. The "courses near a point" search needs a paid plan.
- **Terms** (https://golfcourseapi.com/terms/, updated 19 October 2026), section 3:
  - *Permitted use:* you may cache and store data returned by requests made in the ordinary course of serving your app's users.
  - *No bulk extraction:* you may not crawl or loop through the service to compile all or a substantial part of the data; requests made to build a copy are forbidden.
  - *Prohibited use:* no sharing, publishing or exposing the data to any other application or third party.
  - *Enforcement:* they may block the key and require deletion of data gathered that way.
  - Section 6: data is provided as-is and may contain errors. No attribution requirement.
- **Verdict.** Usable only as a look-up-on-demand fallback, never to pre-fill. Its data cannot go into an openly published library, so it conflicts with the plan in section 1. Australian coverage is unverified; a free key would settle that in ten minutes if you ever want it.

### 3.6 GolfAPI.io

- **Claims** (https://www.golfapi.io/): over 40,000 courses in 160+ countries; pars and stroke indexes, tees and distances, slope and course ratings, and coordinates of greens and tees. Offers both a REST API and a complete export as four CSV files.
- **Terms as stated on the home page:** commercial use in your own products is allowed; reselling, redistributing or sharing with third parties is not; and fetched course data may be stored and cached so you need not call again for the same course. No separate terms page was found.
- **Price:** not published; the pricing block on the page is commented out and the site directs you to a contact form.
- **Verdict.** The only commercial source whose public wording clearly allows keeping the data in your own database. It is the realistic "buy it" option, but only together with the private-scorecards alternative in 3.1, because its data cannot be republished. Price and Australian coverage are open questions.

### 3.7 Other commercial sources

- **Golf Intelligence (Stracka Golf)**, https://www.golfintelligence.com/. 135 countries, 33,000+ facilities, 38,000 courses claimed (https://thegolfwire.com/stracka-golf-course-data-api/). US$49 a month for 100 credits (personal use), US$399 a month for 10,000 credits; a full course costs 3 credits. Terms (https://www.golfintelligence.com/terms-of-use/) allow caching a course on a user's device for up to a year and only a short-lived server copy, state plainly that you may not build a local copy of the course library, and require a Stracka credit line. **Not suitable.**
- **Golfbert**, https://golfbert.com/api. Describes itself as covering top courses across the USA; access is by paid engagement, with demo accounts on request. **No Australian use.**
- **iGolf.** Markets data for 40,000+ courses to licensing partners. Its website refused the request (HTTP 403). **Not verified**; expect contract pricing.
- **Zyla API marketplace.** Lists resold golf APIs, including one called Australia Golf Course Finder. The site sits behind a bot check, which I did not attempt to pass. **Not verified**; marketplace listings of this kind rarely state where the data comes from.
- **TeeRadar.** Appeared in search results; the domain did not resolve. **Not verified.**
- **Scorecard websites** (GolfPass, 18Birdies, mScorecard and similar). They display the right fields but are other companies' compiled products with terms against copying. **Not a source.**

### 3.8 Open datasets

- **OpenGolfAPI**, https://opengolfapi.org/. 16,845 US courses, with hole-by-hole scorecards for 16,274 and tee ratings, slopes and lengths for 16,496 (its figures, June 2026). Licensed under the ODbL, built on OSM, free, no key needed for reads at up to 1,000 requests a day, and downloadable in full. Attribution: credit OpenStreetMap contributors via OpenGolfAPI (https://opengolfapi.org/attribution). **US only**, so no help for Australia now, but it drops straight into the open-library plan later. One caution: it says tee ratings come from scorecards and public sources without naming them.
- **Stymie**, https://stymie.golf/about/data. A US course site that combines OSM for listings with GolfCourseAPI for scorecards. Worth knowing only as evidence that others use the same combination.
- **Overture Maps places and Foursquare open places.** Business-listing style points with names and categories, no golf detail. Overture's places are under CDLA Permissive 2.0, with Foursquare-sourced records under Apache 2.0 (https://docs.overturemaps.org/attribution/). Neither has share-alike. This is the fallback for names and locations if you ever wanted to avoid OSM entirely.
- **Wikidata.** 71 Australian golf course entries, 62 with coordinates; 2,457 worldwide. Public domain but far too thin.
- **Government portals.** data.sa.gov.au returns one hit for "golf" (City of Adelaide park land sporting facilities, CC BY). data.gov.au has council lists for Brisbane, Greater Geelong, Golden Plains, Surf Coast and Moreton Bay, and a 2016 Queensland recreation areas layer. Names and locations only; nothing OSM does not already have.
- **GitHub, Kaggle.** Searches found no open worldwide dataset with stroke index and slope per tee.

### 3.9 Typing it in yourself, and users typing it in

- A hole's par, stroke index, length and a tee's rating and slope are facts. Australian copyright does not protect facts or information as such: see *IceTV v Nine Network* [2009] HCA 14 (https://www.hcourt.gov.au/cases-and-judgments/judgments/judgments-1998-current/icetv-pty-limited-v-nine-network-australia-pty-limited) and *Telstra v Phone Directories* [2010] FCAFC 149 (https://www.judgments.fedcourt.gov.au/judgments/Judgments/fca/full/2010/2010fcafc0149). Australia also has no separate database right.
- What does bind you is a website's terms when you use that website, which is why the route matters: reading a club's printed scorecard or its own website and typing the numbers is low risk; running a script over Golf Australia or a scorecard site is not.
- This is the only route that gives complete Australian cards, so make the entry screen fast: nine or eighteen rows, tee colours across the top, and a photo of the card kept as a private reference.

---

## 4. Measured numbers

All from the main public Overpass server (https://overpass-api.de/api/interpreter), OSM data as at 29 November 2026, about 10:53 to 11:10 UTC.

### Count queries that returned

| Query | Result |
|---|---|
| `[out:json][timeout:120];area["ISO3166-1"="AU"][admin_level=2]->.a;(nwr["leisure"="golf_course"](area.a););out count;` | **1,562** (43 nodes, 1,334 ways, 185 relations) |
| same with `["name"]` added | **1,468** named (94%) |
| `...(nwr["golf"="hole"](area.a););out count;` | **11,358** holes |
| `...(nwr["golf"="hole"]["par"](area.a););out count;` | **7,389** with par (65%) |
| `...(nwr["golf"="hole"]["ref"](area.a););out count;` | **10,606** with hole number |
| `...(nwr["golf"="hole"]["ref"]["par"](area.a););out count;` | **7,389** |
| `...(nwr["golf"="hole"]["handicap"](area.a););out count;` | **1,422** with stroke index (12.5%) |
| `[out:json][timeout:120];area["ISO3166-2"="AU-SA"]->.a;(nwr["golf"="hole"]["handicap"](area.a););out count;` | **189** |
| `...area["ISO3166-2"="AU-SA"]...(nwr["golf"="hole"]["dist"](area.a););out count;` | **18** |
| `...area["ISO3166-2"="AU-SA"]...(nwr["golf"="tee"](area.a););out count;` | **1,048** tees |

### Queries that failed

- The Australian `dist` count returned a non-JSON error page, and four of the South Australian counts (courses, named courses, holes, holes with par) returned a server-busy error (HTTP 502).
- I retried on two other public servers. overpass.private.coffee timed out. overpass.kumi.systems answered with 7 courses for SA from data dated July 2026, which is plainly stale or incomplete, so I discarded it.

### Two small data queries used instead

Run on the main server, analysed locally, then deleted.

South Australia (344 KB):
```
[out:json][timeout:150];area["ISO3166-2"="AU-SA"]->.a;
nwr["leisure"="golf_course"](area.a);out tags bb center;
nwr["golf"="hole"](area.a);out tags center;
nwr["golf"="tee"](area.a);out tags center;
```

Australia (2.45 MB):
```
[out:json][timeout:170];area["ISO3166-1"="AU"][admin_level=2]->.a;
nwr["leisure"="golf_course"](area.a);out tags bb center;
nwr["golf"="hole"](area.a);out tags center;
```

| Measure | Australia | South Australia |
|---|---|---|
| Golf course objects | 1,562 | 153 |
| With a name | 1,468 (94%) | 136 (89%) |
| Hole lines | 11,358 | 751 |
| Holes with par | 7,389 (65%) | 561 (75%) |
| Holes with stroke index | 1,422 (12.5%) | 189 (25%) |
| Holes with any length tag (`dist`, `distance`, `dist:<colour>`) | about 150 to 350 (1 to 3%); the tags overlap | 18 plus 35 with `dist:blue` |
| Tees with a colour | not measured | 68 of 1,048 (6%) |
| Courses with at least one hole drawn | 700 (45%) | 50 (33%) |
| Courses with at least one par | 471 (30%) | 40 (26%) |
| **Courses with 9 or more pars** | **383 (25%)** | **33 (22%)** |
| Courses with 18 or more pars | 184 (12%) | 16 (10%) |
| **Courses with 9 or more stroke indexes** | **77 (5%)** | **12 (8%)** |
| Courses with 18 or more stroke indexes | 39 (2.5%) | 4 |

**How the per-course rows were worked out.** Each hole was assigned to the smallest course whose bounding rectangle contains its midpoint. This is approximate: 1,517 Australian holes and 57 SA holes fell outside every rectangle, and where courses sit side by side a hole can land on the wrong one (in SA, the North Adelaide holes attached to the par 3 course, and one driving range picked up a neighbouring 18). Treat the per-course figures as accurate to within a few courses.

**SA courses with a full or near-full set of pars in OSM:** Royal Adelaide, Kooyonga, Glenelg, Grange (14 of 36), West Lakes, Blackwood, Tea Tree Gully, Thaxted Park, The Vines of Reynella, Flagstaff Hill, Mount Osmond, Stirling, Echunga, North Adelaide, Mount Gambier, Blue Lake, Robe, Ardrossan, Tumby Bay, Yallunda Flat, Kimba, Millicent, Minlaton, Port Augusta (11), and the nine-holers Marion Park, North Haven, North Lakes, Little Para, Mawson Lakes, Mannum and Glanville Hall. Stroke index is complete only for Royal Adelaide, Kooyonga, Tea Tree Gully and Echunga, and mostly there for Mount Gambier, Mount Osmond, North Adelaide, Grange, Blue Lake and three nine-holers.

**SA courses with holes drawn but no pars:** Willunga, Tanunda Pines, Clare, Coffin Bay, Mount Compass, Sandy Creek, Victor Harbor, Coober Pedy, Louth Bay, Tarcoola.

**Named in OSM but with nothing beyond the outline:** about 85 SA courses, including Mt Barker-Hahndorf, McCracken, Barossa Valley, Murray Bridge, Port Lincoln, Whyalla, Renmark and Penfield.

### Other measured figures

| Source | Query | Result |
|---|---|---|
| taginfo | https://taginfo.openstreetmap.org/api/4/tag/stats?key=leisure&value=golf_course | 39,684 worldwide |
| taginfo | `.../tag/stats?key=golf&value=hole` | 286,351 worldwide |
| taginfo | `.../tag/combinations?key=golf&value=hole` | ref 95.2%, par 80.3%, handicap 36.4%, distance 0.4% |
| taginfo | `.../tag/combinations?key=golf&value=tee` | 720,341 tees; tee colour 8.1% |
| taginfo | `.../tag/combinations?key=leisure&value=golf_course` | name 80.4%, website 34.6%, phone 25.1% |
| Wikidata | count of items that are a golf course (Q1048525) in Australia (Q408) | 71 (62 with coordinates) |
| Wikidata | golf courses worldwide (direct instances) | 2,457 |
| data.sa.gov.au | catalogue search "golf" | 1 dataset |

The comparison figure of about 1,616 Australian courses is an older estimate attributed to Golf Monthly (https://golfmonthly.com/courses/how-many-golf-courses-are-there-in-the-world-182153). I saw it only in a search-result summary and did not open the article. I did not find an official South Australian total.

---

## 5. Legal and practical risks, and open questions

### Risks

- **Share-alike is a real commitment.** Once OSM pars are in the library and the app is public, the course tables must be offered openly. If that is unwelcome, decide now and use the name-and-location-only alternative in 3.1; unpicking it later is hard.
- **Mixing sources.** Cached data from GolfCourseAPI, GolfAPI.io or any similar service must never be written into the open course tables. If one is ever used, it needs its own table and its own rules.
- **Handicap wording.** Rule 1.2 of the Rules of Handicapping says only bodies authorised by the USGA and The R&A may use the World Handicap System, and others are barred from using its marks or any part of it (https://www.randa.org/roh/the-rules-of-handicapping/rule-1). Pencil can do the arithmetic for a casual round, but should not present the result as an official Handicap Index or GA Handicap. Label it as an unofficial estimate. "Slope Rating" and "Course Rating" are USGA trade marks; using the words to describe the numbers is normal, using them as branding is not.
- **Ratings go stale.** Courses are re-rated and tees move. Store a "last checked" date per tee and let users correct it.
- **Men's and women's figures differ.** Australian cards carry separate ratings, and sometimes separate pars and stroke indexes, for men and women from the same tee. The data model needs this from the start; OSM's single `par` and `handicap` do not capture it.
- **OSM errors.** Wrong pars, duplicate course objects, driving ranges tagged as courses, and multi-course venues. Mark OSM-sourced cards as unchecked until a user confirms them.
- **Attribution placement.** The OSM credit needs to be visible on the course search screen or shown at start-up. An About page alone falls short of the guidelines.
- **User contributions.** Without a line in the terms, you have no clear right to republish what users type. Add it before launch.
- **Vandalism.** A shared, editable library needs at least an edit history and a way to revert.

### Open questions I could not settle

1. **Will Golf Australia permit use of its ratings, or supply them?** Nothing public says yes. A short email to Golf Australia (or Golf SA) asking for permission to display scratch and slope ratings in a free scoring app is worth sending; a yes would remove the largest gap.
2. **Where Golf Australia now publishes ratings** on golf.com.au, since the old page is gone.
3. **Does GolfCourseAPI cover Australia, and where does its data come from?** Not checkable without an account.
4. **GolfAPI.io's price and Australian coverage.** Needs an enquiry through their contact form.
5. **Whether the NCRDB has its own terms** beyond the USGA's general ones. None is linked from the page. I did not run searches on it, so I have not seen what an Australian entry contains.
6. **England Golf and Golf New Zealand terms** were not read. Golf Canada's were read only in summary.
7. **iGolf, Zyla and TeeRadar** could not be reached or read.
8. **How many golf courses Overture and Foursquare hold for Australia.** Not measured; it would mean downloading large files.
9. **Derivative or collective, formally.** My reading of the OSM Foundation guideline is that a merged, de-duplicated course list is derivative. The guideline itself says it is not the only possible reading. If keeping the library closed ever matters commercially, get a lawyer's view first.
10. **The statement that Australian law does not protect facts** rests on the two cases cited and general knowledge, not on advice for this app.
