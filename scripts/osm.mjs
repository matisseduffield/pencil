// Turning an OpenStreetMap answer into rows for the course library. No network and no files in here,
// so `node --test` runs it: scripts/osm-import.mjs does the asking and the writing.
import L from '../src/lib.js';
import { DOTS, LENGTHS, fullIndex, checkCard } from '../worker/rules.mjs';

const NOT_A_COURSE = /driving range|mini.?golf|minigolf|putt.?putt|disc golf|frisbee|foot.?golf|pitch.?(and|&|n).?putt?|pitch.?(and|&|n).?kick|golf games|simulator|adventure golf|crazy golf|putting green|\btopgolf\b|practice (ground|area|range|facility)|champ de pratique|golf range\b/i;
// The same in the other languages the map is written in: ranges and practice grounds, mini golf, and the games
// that borrow golf's name (football golf, disc golf, swin golf, farmers' golf, Japan's and Korea's park golf and
// ground golf, screen golf). One list for every country: none of these words is in a real course's name.
const NOT_A_COURSE_ABROAD = new RegExp([
  'driving.?range', 'golf.?range', 'indoor.?golf', 'golf.?indoor', 'golf.?lounge', 'гольф.?(lounge|лаунж)', 'golfhalle', 'golf.?hub\\b', 'golf driving\\b', 's[âa]n t[ậâa]p', '^park ?golf$', 'chip.{0,3}(n|and|&).{0,3}putt', 'golf.?simulat', 'screen.?golf', 'golfodrom',
  'mini.?golfe?\\b', 'miniatur', 'golf miniature', 'midget.?golf', 'bangolf', 'bahnengolf', 'kleingolf', 'pit.?pat\\b', 'golfito\\b',
  'abenteuer.?golf', 'adventure.?golf', '[aä]ventyrs.?golf', 'seikkailu.?golf', 'short.?golf', 'fotbalpark',
  'disc.?golf', 'disk.?golf', 'frisbee', 'frisbeegolf',
  'fu(ß|ss)ball.?golf', 'soccer.?golf', 'soccer.?park', 'voetgolf', 'voetbalgolf', 'fodbold.?golf', 'fotbolls.?golf', 'fotball.?golf', 'futis.?golf', 'jalkapallo.?golf', 'fotbal.?golf', 'f[uú]tbol.?golf', 'footgolf',
  'swin.?golf', 'bauern.?golf', 'boeren.?golf', 'farmer.?golf', 'krolf\\b', 'snag.?golf',
  'pitch.?(and|&|n|und|en|et|y|e|og|och).?putt', 'p ?& ?p\\b', 'putting', 'putter.?golf',
  '[üu]bungs(platz|anlage|wiese|gel[äa]nde)', 'oefen(baan|terrein)', 'ovnings(bana|f[aä]lt|omr[aå]de)', 'övnings(bana|fält|område)', 'harjoitus(alue|rata)', 'treningsbane', 'træningsbane',
  '\\bpractice\\b', 'campo de pr[aá]cticas?', 'cancha de pr[aá]ctica', 'campo pratica', 'campo de treinos?', 'zone? d.entra[iî]nement',
  // Japanese: park golf, ground golf, mallet golf, putter golf, practice ranges, mini golf, disc and foot golf.
  'グラウンド.?ゴルフ', 'グランド.?ゴルフ', 'マレット.?ゴルフ', 'パター.?ゴルフ', 'パット.?ゴルフ', 'ミニ.?ゴルフ', 'ディスク.?ゴルフ', 'フット.?ゴルフ', 'スナッグ.?ゴルフ', 'ターゲット.?(バード.?)?ゴルフ', 'ゲート.?ボール',
  '練習場', 'れんしゅうじょう', '打ちっ?[ぱば]なし', 'ドライビング.?レンジ', 'ゴルフ.?レンジ', 'ゴルフ.?ドーム', 'シミュレーション', 'インドア',
  // Korean: park golf, screen golf, practice ranges, ground golf, mini golf.
  '스크린', '연습장', '그라운드.?골프', '미니.?골프', '드라이빙.?레인지', '인도어',
  // Chinese: practice ranges, mini golf.
  '练习场', '練習場', '迷你', '模拟', '模擬',
  // Thai: driving ranges, mini golf.
  'ไดร์ฟ', 'มินิ',
  // Russian and its neighbours: mini golf, ranges.
  'мини.?гольф', 'міні.?гольф', 'диск.?гольф', 'драйвинг', 'strzelnica',
].join('|'), 'i');
// What the map's own tags say: a place drawn as a golf course whose sport is another one, or that says it is
// only a range, a mini golf or a pitch and putt.
// Japanese names that are a range or a park golf ground when drawn small, and a real course when drawn the size
// of one: "golf centre" and "golf garden" (the Island Golf Garden courses), and "park golf", which is also how
// "Deer Park Golf Club" is written.
const RANGE_UNLESS_BIG = /ゴルフ.?センター|ゴルフ.?ガーデン/, PARK_GOLF = /パーク[・･]?ゴルフ|파크 ?골프/, PARK_GOLF_EN = /park golf (course|field)/i, PARK_GOLF_CLUB = /クラブ|倶楽部|俱楽部|カントリー|클럽|컨트리/;
const RANGE_IS_A_NAME = new Set(['DE', 'AT']);
const OTHER_SPORT = /^(disc_golf|miniature_golf|minigolf|footgolf|soccer_golf|football_golf|park_golf|ground_golf|swin_golf|swingolf|pitch_and_putt|croquet|gateball|archery|shooting|model_aerodrome)$/;
export function notGolf(tags) {
  const sports = String(tags.sport || '').split(';').map(v => v.trim().toLowerCase()).filter(Boolean);
  if (sports.length && !sports.includes('golf') && sports.some(v => OTHER_SPORT.test(v))) return true;
  return /^(driving_range|pitch_and_putt|miniature|minigolf|disc_golf|footgolf|practice)$/.test(String(tags['golf:course'] || tags.golf || '').toLowerCase())
    || tags.indoor === 'yes';
}
// A course the map says has closed: by its name, or by the tags mappers use for a place that is gone.
// A name made only of words every course at a venue might have.
const GENERIC = /^(\s|the|short|par|3|three|wee|main|new|old|academy|nine|9|18|hole|holes|executive|championship|practice|course|east|west|north|south|red|blue|white|yellow|green|-)*$/i;
// The same abroad: a name made only of the words for golf course, short course, nine holes and so on ("Golfplatz",
// "Öffentlicher 9-Loch Platz", "Parcours 9 trous", "ゴルフ場") says nothing of where it is either.
const GENERIC_ABROAD = new Set(('golf golfe ground field clubhouse house golfplatz golfanlage golfclub golfpark golfbana golfbanan golfbane golfbanen golfbaan golfklubb golfklub golfkentta golfterrein golfcourse public '
  + 'platz kurzplatz kurzspielplatz ubungsplatz meisterschaftsplatz akademieplatz akademie akademi kurs anlage loch locher offentlicher offentliche off alter neuer nord sud ost kurz grosser kleiner '
  + 'parcours terrain de du des le la les l d trou trous compact ecole grand petit pitch campo campos hoyos hoyo buracos buche recorrido percorso corto corta el los '
  + 'baan korte grote kleine bana banan bane korthalsbana korthalsbanan korthal hal haler hull huller hul stora lilla store lille pay play og och en et ett and kentta pieni iso pole golfowe hriste golfove h').split(' '));
const GENERIC_WRITTEN = /^(ゴルフ|場|コース|ショート|ロング|クラブハウス|クラブ|倶楽部|練習|パブリック|ミニ|ホール|番|東|西|南|北|新|골프|장|코스|클럽|하우스|高尔夫|高爾夫|球场|球場|练习|สนาม|กอล์ฟ|ဂေါက်ကွင်း|ဂေါက်သီးရိုက်ကစားကွင်း|гольфклуб|гольфа|гольф|клуб|поле|для|[a-z]|[0-9]|\s)+$/;
const PURE = /^(the|golf|golfplatz|golfanlage|golfclub|golfpark|golfbana|golfbanan|golfbane|golfbanen|golfbaan|golfklubb|golfklub|golfkentta|golfterrein|golfcourse|course|platz|terrain|de|campo|pole|golfowe|ゴルフ場|ゴルフコース|ゴルフ|골프장|골프|高尔夫球场|高爾夫球場|สนามกอล์ฟ|ဂေါက်ကွင်း|ဂေါက်သီးရိုက်ကစားကွင်း|гольфклуб|гольфа|гольф|клуб|поле|для|ground|field|club ?house| )+$/;
export function generic(name) {
  if (GENERIC.test(name)) return true;
  const key = L.searchKey(name);
  if (!key) return true;
  if (GENERIC_WRITTEN.test(key) && /[^\x00-\x7f]/.test(key)) return true;
  return key.split(' ').every(w => GENERIC_ABROAD.has(w) || /^\d+[a-z]{0,6}$/.test(w) || GENERIC.test(w));
}
// One hole drawn as a course of its own ("12H", "Hole 7", "Bahn 16", "9H/97y", "3H Green").
const HOLE_NAME = /out of bounds|^\s*((hole|loch|bahn|trou|hoyo|buca|h[åa]l|hul|hull|no\.?|nr\.?|#)\s*\d{1,2}|\d{1,2}\s*(h|番|番ホール|ホール)(\s*green|\/\d+\s*y(ds?)?)?)\s*$/i;
// The words a course's name has: club, country, course, links, and golf itself. In Japan, Korea and China a
// range, an indoor studio or a shop is drawn as a golf course as often as not and is called "... Golf" too, so
// there the name has to say club, country, course or links.
const COURSE_WORD = /golf|links|country|course|gôn|völlur|ゴルフ|倶楽部|俱楽部|クラブ|カントリー|골프|클럽|컨트리|高尔夫|高爾夫|球场|球場|球会|球會|俱乐部|俱樂部|กอล์ฟ|ဂေါက်|гольф|γκολφ|גולף|جولف|غولف|गोल्फ/i;
const COURSE_WORD_EAST = /club|links|country|course|\bg\.?c\b|\bc\.?c\b|ＧＣ|ＣＣ|倶楽部|俱楽部|クラブ(?!ハウス)|カントリー|カンツリー|リンクス|コース|ゴルフ場|클럽|컨트리|씨씨|골프장|링크스|링스|코스|체력단련장|球场|球場|球会|球會|俱乐部|俱樂部|乡村|鄉村/i;
const NEEDS_WORD = new Set(['CN']);
const EAST = new Set(['JP', 'KR', 'CN', 'TW', 'HK', 'MO']);
const SMALL = 450, SMALL_WEST = 300;      // metres across: nine holes, even short ones, are drawn bigger than this

const CLOSED_NAME = /\b(closed|former|abandoned|disused|defunct)\b|\(old\)/i;
const CLOSED_ABROAD = /ehemalig|geschlossen|stillgelegt|(?<!\p{L})ancien golf|(?<!\p{L})(ferm[ée]e?|cerrado|chiuso|gesloten)(?!\p{L})|clausurado|dismesso|nedlagt|nedlagd|opgeheven|lakkautettu|бывш|заброш|閉鎖|閉場|廃業|廃止|跡地|폐업|폐장|ปิดกิจการ/iu;
export const closed = tags => CLOSED_NAME.test(tags.name || '') || CLOSED_ABROAD.test(tags.name || '') || ['disused', 'abandoned'].some(k => tags[k] === 'yes')
  || /^closed$/i.test(tags.opening_hours || '') || (/^\d{4}/.test(tags.end_date || '') && tags.end_date.slice(0, 4) <= String(new Date().getFullYear()));
const NOT_A_CLUB_SITE = /(^|\.)(facebook|instagram|twitter|x|linkedin|youtube|tripadvisor|google|wikipedia)\.[a-z.]+$/i;
const EMPTY_TEE = { name: '', dot: DOTS.white, m: null, rating: null, slope: null };

const km = (a, b) => L.km(a.lat, a.lng, b.lat, b.lng);
// A name without the words every course has: "Camperdown Golf Club" and "Camperdown Golf Course" are one place.
// The same words in the other languages of the map, so "Golfclub Altötting" and "Golfplatz Altötting", or
// "Golf de Chantilly" and "Golf Club de Chantilly", are one place too.
const core = name => L.searchKey(name).replace(/\b(the|golf|club|course|links|country|inc)\b/g, ' ')
  .replace(/\b(golfclub|golfplatz|golfanlage|golfpark|golfresort|gc|ev|e v|golfbana|golfklubb|gk|golfklub|golfbane|golfbaan|golfkentta|golfseura|ry|golfe?|campo|club de|clube de|de|du|des|d|le|la|les|el|los|las|di|del|della|il|resort|and|und|et|y|e|og|och|en|cc|kulubu|klub|pole golfowe)\b/g, ' ')
  .replace(/ゴルフ|倶楽部|クラブ|カントリー|コース|場|골프|클럽|컨트리|씨씨|高尔夫|高爾夫|球场|球場|俱乐部|俱樂部|สนามกอล์ฟ|กอล์ฟ|คลับ/g, ' ').replace(/ +/g, ' ').trim();
const tidy = (v, max) => String(v || '').replace(/\s+/g, ' ').trim().slice(0, max);

// The club's own website, if the map has one. Social pages are not a club's website.
export function website(tags) {
  let u = String(tags.website || tags['contact:website'] || tags.url || '').split(';')[0].trim();
  if (!u) return null;
  if (!/^https?:\/\//i.test(u)) u = 'https://' + u;
  try {
    const x = new URL(u);
    if (!x.hostname.includes('.') || NOT_A_CLUB_SITE.test(x.hostname)) return null;
    x.hash = '';
    return x.href.length <= 200 ? x.href : x.origin + '/';
  } catch (e) { return null; }
}

// A name written in letters the app's readers may not read (Japanese, Korean, Chinese, Thai, Cyrillic, Greek,
// Arabic, Hebrew): more of its letters are outside the Latin alphabet than in it.
const LATIN = /\p{Script=Latin}/gu, LETTER = /\p{L}/gu;
export const foreign = name => { const all = (String(name).match(LETTER) || []).length, latin = (String(name).match(LATIN) || []).length; return all > 0 && latin * 2 < all; };
// The name the map gives such a course in Latin letters, if it has one: its English name first, then its
// international name, then the name spelt out in Latin letters (romaji, pinyin and the like).
export function latinName(tags) {
  const keys = ['name:en', 'int_name', 'official_name:en', ...Object.keys(tags).filter(k => /^name:[a-z]{2,3}[-_](Latn|rm|pinyin)$/i.test(k)).sort(), 'alt_name:en'];
  for (const k of keys) {
    const v = tidy(String(tags[k] || '').split(';')[0], 60);
    if (v.length >= 3 && !foreign(v) && /\p{Script=Latin}{2}/u.test(v)) return v;
  }
  return '';
}
// What a course is called in the library. A name in other writing gives way to its Latin one where the map has
// one (the name as written stays as another name, so it is still found by typing it); otherwise it stays.
export function nameOf(tags) {
  // "Gezira Club Golf Course;Gezira Golf Course": two names in one tag, the first is the one to go by.
  const said = tidy(String(tags.name || '').split(';')[0], 60), [latin, written] = bothWays(said);
  if (written) return foreign(written) && latinName(tags) || latin;
  if (!said || !foreign(said)) return said;
  return latinName(tags) || said;
}
// "奈良カントリークラブ (Nara Country Club)": a name the map gives both ways at once, as [Latin, as written].
export function bothWays(name) {
  const m = /^(.{2,}?)\s*[(（]([^()（）]{3,})[)）]\s*$/.exec(String(name));
  if (!m) return [];
  const a = m[1].trim(), b = m[2].trim();
  return foreign(a) && !foreign(b) && /\p{Script=Latin}{3}/u.test(b) ? [b, a] : !foreign(a) && foreign(b) && /\p{Script=Latin}{3}/u.test(a) ? [a, b] : [];
}

// Other names the map gives a course, without the one it already goes by.
export function otherNames(tags, name) {
  const out = [];
  // The half of a two-way name that is not shown comes first, so it is searched too.
  const [, written] = bothWays(tags.name || '');
  if (written && written.toLowerCase() !== name.toLowerCase()) out.push(tidy(written, 60));
  for (const k of [...(written ? [] : ['name']), 'name:en', 'int_name', 'official_name', 'alt_name', 'short_name', 'loc_name', 'old_name', 'alt_name:en', 'official_name:en']) {
    for (const part of String(tags[k] || '').split(';')) {
      const v = tidy(part, 60);
      if (v.length >= 2 && v.toLowerCase() !== name.toLowerCase() && !out.some(o => o.toLowerCase() === v.toLowerCase())) out.push(v);
    }
  }
  return out.slice(0, 4);
}

// Which course at a venue a hole belongs to, where the map says: "Moonah 7" is Moonah, "Classic Nine #3"
// is Classic Nine. A hole with only a number, or no name, says nothing.
export function labelOf(tags) {
  // "Bahn 7", "Loch 7", "Trou 7", "7番ホール" are only the hole's number, in the language of the place.
  const said = tags['golf:course:name'] || String(tags.name || '').replace(/#?\b\d+(st|nd|rd|th|[a-z])?\b/gi, ' ').replace(/\b(hole|no|number|bahn|loch|spielbahn|trou|hoyo|buca|buraco|hul|hull|nr|jamka|szakasz|lyuk|rupa|rada|lubang|braut|hola)\b\.?/gi, ' ')
    .replace(/h[åa]l|reik[äa]|v[äa]yl[äa]|do[łl]ek|лунка|番|ホール|홀|洞|หลุม|hố|lỗ/gi, ' ');
  return tidy(said.replace(/[^\p{L}' ]+/gu, ' '), 30);
}

// A length written on the map, in metres. Plain numbers are metres; "410 yd" is converted.
// Where cards are printed in yards, a plain number on the map may be yards or metres (mappers write both, and
// the two differ by only 9%), so there a length is taken only when its unit is written.
// Only where cards are known to be printed in metres is a plain number taken as metres: Australia, New Zealand,
// Ireland, southern Africa, the European mainland, Malaysia and Singapore. Everywhere else (the Americas, most of
// Asia, the Gulf, and the rest) it may be either, as in the United States, Britain and Canada.
const METRE_COUNTRIES = new Set(('AU NZ IE ZA ZW NA BW MU MA TN MY SG '
  + 'AD AL AT AX BA BE BG BY CH CY CZ DE DK EE ES FI FO FR GL GR HR HU IS IT LI LT LU LV MC MD ME MK MT NL NO PL PT RO RS RU SE SI SJ SK SM TR UA VA XK').split(' '));
let plainIsUnclear = false;
function metres(v) {
  if (plainIsUnclear && /^\s*\d+(\.\d+)?\s*$/.test(String(v))) return null;
  const n = parseFloat(v);
  if (!Number.isFinite(n)) return null;
  // Yards are kept to a tenth of a metre, so the app shows the yards the card has (src/lib.js, fromYards).
  const m = /y/i.test(String(v)) ? Math.round(n / 1.09361 * 10) / 10 : Math.round(n);
  return m >= 30 && m <= 800 ? m : null;
}

// How long a hole is as drawn on the map (its line from tee to green), in metres, and what each par allows.
// The ranges are wide: a line can bend round a dogleg or start at the back tee.
const DRAWN = { 3: [40, 300], 4: [170, 540], 5: [320, 740], 6: [440, 900] };
export function drawnLength(points) {
  if (!Array.isArray(points) || points.length < 2) return null;
  let t = 0;
  for (let i = 1; i < points.length; i++) t += L.km(points[i - 1].lat, points[i - 1].lon, points[i].lat, points[i].lon);
  return Math.round(t * 1000);
}

// Places looked up by where they are, so a country of tens of thousands of courses and hundreds of thousands
// of holes is quick: a tenth of a degree squares, each knowing what lies in or over it.
function grid() {
  const cells = new Map(), wide = [];
  const k = (a, b) => a + ':' + b, c = v => Math.floor(v * 10);
  return {
    // Something with a box (`b`) goes in every square it covers; something huge is checked every time.
    add(item, b) {
      const la0 = c(b.minlat), la1 = c(b.maxlat), lo0 = c(b.minlon), lo1 = c(b.maxlon);
      if ((la1 - la0 + 1) * (lo1 - lo0 + 1) > 64) { wide.push(item); return; }
      for (let la = la0; la <= la1; la++) for (let lo = lo0; lo <= lo1; lo++) { const key = k(la, lo); if (!cells.has(key)) cells.set(key, []); cells.get(key).push(item); }
    },
    // What may be at a point, or within about a kilometre or two of it.
    near(at, around = 0) {
      const out = new Set(wide);
      for (let la = c(at.lat) - around; la <= c(at.lat) + around; la++) for (let lo = c(at.lng) - around; lo <= c(at.lng) + around; lo++) for (const v of cells.get(k(la, lo)) || []) out.add(v);
      return [...out];
    },
  };
}

// The card for holes 1..n if every one is there and they agree; otherwise nothing.
// The same hole drawn twice (a second tee, a slip) is fine when both say the same par. More than three
// holes drawn twice means two courses with nothing to tell them apart, and that is left alone.
export function cardOf(holes, courseTags = {}) {
  const by = new Map();
  let twice = 0;
  for (const h of holes) {
    const ref = Number(h.tags.ref);
    if (!Number.isInteger(ref) || ref < 1 || ref > 18 || ![3, 4, 5, 6].includes(Number(h.tags.par))) continue;
    if (!by.has(ref)) by.set(ref, []); else if (by.get(ref).length === 1) twice++;
    by.get(ref).push(h.len ? { ...h.tags, '@len': h.len } : h.tags);
  }
  if (twice > 3) return null;
  const n = by.size === 18 ? 18 : by.size === 9 && Math.max(...by.keys()) === 9 ? 9 : 0;   // anything else is a half-mapped course: wait
  if (!n) return null;
  const refs = Array.from({ length: n }, (_, i) => i + 1);
  // What the drawings of one hole say for a tag, if they all say one thing.
  const agreed = (r, read) => { const seen = [...new Set(by.get(r).map(read).filter(v => v != null))]; return seen.length === 1 ? seen[0] : seen.length ? undefined : null; };
  const par = refs.map(r => agreed(r, t => Number(t.par)));
  if (par.some(p => p == null)) return null;
  // Nine holes of a course the map says has eighteen is half a card, not a nine-hole course.
  if (n === 9 && (courseTags['golf:course'] === '18_hole' || courseTags.holes === '18')) return null;
  // Each hole as drawn, tee to green, has to suit its par: a par 3 drawn 480 m long, or a par 5 of 150 m,
  // says the pars were put on the wrong holes (checks against clubs' own cards found this was common).
  for (const r of refs) for (const t of by.get(r)) {
    const len = t['@len'], p = Number(t.par);
    if (len && (len < DRAWN[p][0] || len > DRAWN[p][1])) return null;
  }

  // Stroke indexes: kept only when every hole has one and no number is given twice, and not when they are
  // simply the hole numbers again. A part set was found wrong more often than right.
  let si = refs.map(r => agreed(r, t => { const v = Number(t.handicap); return Number.isInteger(v) && v >= 1 && v <= 18 ? v : null; }) ?? null);
  if (!fullIndex(si, n) || si.every((v, i) => v === i + 1)) si = null;

  // Hole lengths, tee by tee, where a tee has one for every hole and each suits its par.
  const colours = new Set();
  for (const r of refs) for (const t of by.get(r)) for (const k of Object.keys(t)) { const m = /^dist:([a-z]+)$/.exec(k); if (m) colours.add(m[1]); }
  const row = key => {
    const m = refs.map(r => agreed(r, t => metres(t[key])));
    return m.every((v, i) => v != null && v >= LENGTHS[par[i]][0] && v <= LENGTHS[par[i]][1]) ? m : null;
  };
  const rated = c => {
    const rating = Number(courseTags['course_rating:' + c]), slope = Number(courseTags['slope_rating:' + c]);
    return { rating: rating >= 50 && rating <= 85 ? Math.round(rating * 10) / 10 : null, slope: Number.isInteger(slope) && slope >= 55 && slope <= 155 ? slope : null };
  };
  let tees = [];
  for (const c of colours) {
    const m = row('dist:' + c);
    if (m) tees.push({ name: c[0].toUpperCase() + c.slice(1), dot: DOTS[c] || DOTS.other, m, ...rated(c) });
  }
  if (!tees.length) { const m = row('dist') || row('distance'); if (m) tees.push({ ...EMPTY_TEE, m }); }
  const total = t => t.m.reduce((a, v) => a + v, 0);
  tees.sort((a, b) => total(b) - total(a));
  return { par, si, tees: tees.length ? tees.slice(0, 6) : [{ ...EMPTY_TEE }] };
}

// Every course in an Overpass answer, as the library keeps them, with the clubs' own cards laid over the top.
//   data: the answer to QUERY (scripts/osm-import.mjs); code: the country; cards: worker/cards/<code>.json;
//   today: 'YYYY-MM-DD'. Gives { rows, report }.
export function build(data, code, cards = [], today) {
  plainIsUnclear = !METRE_COUNTRIES.has(code);
  const places = [], holes = [], unnamed = [];
  // A course drawn on the map with no name is left out, unless a club's entry names that drawing.
  const named = new Map(cards.filter(c => c.id && c.name && !c.at).map(c => [c.id, c.name]));
  // `"keep": true` in a club's entry: the course is real though its name reads like something that is not one.
  const kept = new Set(cards.filter(c => c.keep).map(c => c.id));
  const report = { code, courses: 0, spots: 0, spotsWithPars: 0, withCard: 0, withIndex: 0, withLengths: 0, rated: 0, withWebsite: 0, withOtherNames: 0, split: 0, fromClubs: 0, indexFromMap: 0, parTagDisagrees: [], turnedAway: [], left: [] };
  for (const e of data.elements) {
    if (!e.tags) continue;
    const at = e.center ? { lat: e.center.lat, lng: e.center.lon } : e.lat != null ? { lat: e.lat, lng: e.lon }
      : e.bounds ? { lat: (e.bounds.minlat + e.bounds.maxlat) / 2, lng: (e.bounds.minlon + e.bounds.maxlon) / 2 } : null;
    if (!at) continue;
    if (e.tags.golf === 'hole') { holes.push({ at, tags: e.tags, len: drawnLength(e.geometry) }); continue; }
    const name = nameOf(e.tags) || tidy((e.tags.leisure === 'golf_course' && named.get('osm' + e.type[0] + e.id)) || '', 60);
    const b = e.bounds || { minlat: at.lat, maxlat: at.lat, minlon: at.lng, maxlon: at.lng };
    // A course drawn with no name is kept apart, as a place a player's course can be matched to (worker/place.mjs).
    if (!e.tags.name && !name && e.tags.leisure === 'golf_course') { unnamed.push({ id: 'osm' + e.type[0] + e.id, at, b, area: (b.maxlat - b.minlat) * (b.maxlon - b.minlon) }); continue; }
    // Two letters are a whole name in Chinese or Japanese writing.
    const every = [name, e.tags.name, e.tags['name:en']].filter(Boolean).join(' | ');
    // How far across it is drawn, in metres (a point is nothing across).
    const across = Math.max((b.maxlat - b.minlat) * 111000, (b.maxlon - b.minlon) * 111000 * Math.cos(at.lat * Math.PI / 180));
    // "GolfRange" and "Golf Lounge" are ranges, and in Germany and Austria also the names of public courses:
    // one drawn the size of a course there is a course.
    const said = RANGE_IS_A_NAME.has(code) && across >= SMALL - 50 ? every.replace(/golf.?range|golf.?lounge/ig, ' ') : every;
    // A short description that only names the game ("Swingolf") counts; a long one may list a club's side games.
    const east = EAST.has(code), about = said + ' | ' + (String(e.tags.description || '').length < 15 ? e.tags.description || '' : '');
    // Drawn the size of eighteen holes, a place is a course whatever a stray tag says, and a name like
    // "Old Airport Golf Course and driving range" is the course with its range.
    const big = across >= 2 * SMALL, byName = NOT_A_COURSE.test(about) || NOT_A_COURSE_ABROAD.test(about);
    const courseToo = big && /golf (course|club)|country club/i.test(about.replace(/(and|&|\+)?\s*driving range/ig, ' ')) && !NOT_A_COURSE_ABROAD.test(about.replace(/driving.?range/ig, ' ')) && !NOT_A_COURSE.test(about.replace(/driving range/ig, ' '));
    const why = kept.has('osm' + e.type[0] + e.id) ? '' : name.length < (foreign(name) ? 2 : 3) ? 'no name'
      : (byName && !courseToo) || (notGolf(e.tags) && !big) ? 'not a course'
      : RANGE_UNLESS_BIG.test(every) && across < 2 * SMALL ? 'a range'
      : (PARK_GOLF.test(every) || (east && PARK_GOLF_EN.test(every))) && !(across >= 1000 && PARK_GOLF_CLUB.test(every)) ? 'park golf'
      : closed(e.tags) ? 'closed' : HOLE_NAME.test(e.tags.name || name) ? 'one hole'
      // The clubhouse drawn as the course, and a town park drawn as one ("Public Park", "Munshi Park").
      : across < SMALL_WEST && /\bclub ?house\b|\bclub building\b/i.test(name) ? 'a clubhouse'
      // The gate, the office or the federation's rooms drawn as the course; a golf school with no course to its name.
      : across < SMALL_WEST && /\bentrance\b|\bentrada\b|\bacceso\b|administra[cç]i[oó]n|\bcasa club\b|\bsede\b|federa[cç][aã]o|federaci[oó]n|asociaci[oó]n|associa[cç][aã]o/i.test(name) ? 'an office or a gate'
      : !east && across < SMALL && /academy|academia|acad[ée]mie|escuela|[ée]cole|escola|\bschool\b/i.test(name) && !/club|course|links|country|campo/i.test(name) ? 'a school'
      // One hole of a course drawn as a course ("Achimota Golf Club No15"); a club with no word for what it plays.
      : across < SMALL && /\bno\.? ?\d{1,2}\s*$/i.test(name) ? 'one hole'
      : /^(the )?(sports?|social|recreation(al)?) club$/i.test(name.trim()) ? 'no name'
      // A point called only "Golf Club", "Country Club" or "Campos de Golf" has no name to find it by.
      : across < SMALL_WEST && /^((the|golf|golfe|club|clube|country|campos?|de|del|y|e|and|&)\b\W*)+$/i.test(name.trim()) ? 'no name'
      // An outline no bigger than a building or a putting course ("Golfmania", "Dschungel Golf", "Golf City
      // Centar") needs more than the word golf.
      : !east && across > 0 && across < 150 && !/club|klub|links|country|course|campo|parcours|golfplatz|golfbana|golfbaan|golfbane|kentt[äa]|\b[gc]\.?c\b/i.test(every) ? 'small, and no word for a course'
      : !east && across < 2 * SMALL && /^(public|city|town|municipal|children'?s?) park$/i.test(name.trim()) ? 'a park'
      : !east && across < SMALL && /\b(park|garden|gardens|playground)\s*$/i.test(name) && !COURSE_WORD.test(every + ' ' + (website(e.tags) || '')) ? 'small, and no word for a course'
      // A point, or an outline too small for nine holes, is a course only if its name says so (or, outside the
      // east, its website does): a range, a studio, a practice green and a clubhouse are drawn like that too.
      : across < (east ? SMALL : SMALL_WEST) && !(east ? COURSE_WORD_EAST.test(every) : COURSE_WORD.test(every + ' ' + (website(e.tags) || ''))) ? 'small, and no word for a course'
      // In China a sports park, an estate or a street address drawn as a golf course is common: the name has to say golf.
      : NEEDS_WORD.has(code) && !COURSE_WORD.test(every) ? 'no word for a course' : '';
    if (why) { if (name) report.left.push(`${e.type[0]}${e.id} ${Math.round(across)}m ${why}: ${every}`); continue; }
    places.push({
      id: 'osm' + e.type[0] + e.id, name, at, b, area: (b.maxlat - b.minlat) * (b.maxlon - b.minlon), tags: e.tags, holes: [],
      website: website(e.tags), aka: otherNames(e.tags, name),
      place: tidy(e.tags['addr:suburb'] || e.tags['addr:city'] || e.tags['addr:town'] || e.tags['addr:village'] || e.tags['addr:hamlet'], 40) || null,
    });
  }
  // The same course is sometimes mapped twice (an outline and a point): keep the bigger one, and anything
  // only the smaller one knew.
  places.sort((a, b) => b.area - a.area || a.id.localeCompare(b.id));
  const venues = [], twins = [], byPlace = grid();
  for (const p of places) {
    const twin = byPlace.near(p.at, 1).find(c => (c.name.toLowerCase() === p.name.toLowerCase() && km(c.at, p.at) < 2) || (core(p.name) && core(c.name) === core(p.name) && km(c.at, p.at) < 1));
    if (!twin) { venues.push(p); byPlace.add(p, { minlat: p.at.lat, maxlat: p.at.lat, minlon: p.at.lng, maxlon: p.at.lng }); continue; }
    twins.push(p.id);
    twin.website = twin.website || p.website;
    twin.place = twin.place || p.place;
    for (const a of p.aka) if (twin.aka.length < 4 && !twin.aka.some(o => o.toLowerCase() === a.toLowerCase())) twin.aka.push(a);
  }
  // A course whose name says only which course it is ("Jubilee Course", "Par 3 Course"), with no word like golf or
  // club, is one of the courses at the venue whose outline it sits in: it is named after the venue, so a search
  // for the venue finds it and nobody mistakes it for another "New Course". One that sits in no venue and whose
  // name says nothing of where it is cannot be told apart, and is left out.
  // The venue is the smallest one whose outline holds all of the course's; failing that, for a name that says
  // nothing else, the nearest venue within a kilometre (the course is drawn beside the club's own outline).
  const holds = (v, p) => p.b.minlat >= v.b.minlat && p.b.maxlat <= v.b.maxlat && p.b.minlon >= v.b.minlon && p.b.maxlon <= v.b.maxlon;
  // "Golfclub", "Golfplatz", "golfbana" and the like are one word, and other writing has its own words for golf and club.
  const clubby = n => /\b(golf|club|links|clubhouse)\b/i.test(n) || /golf|\b(klub|klubb|kulübü|clube|country)\b|ゴルフ|倶楽部|クラブ|カントリー|골프|클럽|컨트리|高尔夫|高爾夫|球场|球場|俱乐部|กอล์ฟ|ဂေါက်|гольф|γκολφ|גולף|جولف|غولف/i.test(n);
  // A club runs its own courses; a company that runs many (a chain, a hotel group) is not where a course is.
  const A_CLUB = /club|klub|クラブ|倶楽部|俱楽部|클럽|\be\. ?v\b/i, A_COMPANY = /gmbh|\b(co|kg|ag|inc|corp|ltd|llc|sa|sl|ab|as|oy|bv|nv|srl|spa)\b|company|group|holding|management|株式会社|（株）|\(株\)|㈱|有限会社|주식회사|\(주\)|公司/i;
  const renames = [], byOutline = grid();
  for (const v of venues) byOutline.add(v, v.b);
  for (const p of venues) {
    const bare = generic(p.name);
    if (clubby(p.name) && !bare) continue;
    // Whatever it is called, a bigger course outline that holds this one is its venue ("La Cala Resort" holds "Campo América").
    // The smallest outline that holds it and is named like a club; failing that, the smallest that holds it at all.
    const holding = byOutline.near(p.at).filter(v => v !== p && !generic(v.name) && v.area > p.area * 1.5 && holds(v, p)).sort((a, b) => a.area - b.area);
    let around = holding.find(v => clubby(v.name)) || holding[0];
    // Who runs it, or the town, says where a course called only "Old Course" is: "Royal Troon Golf Club (Old Course)".
    const owner = tidy(String(p.tags.operator || '').replace(/,? *\b(trust|ltd|limited|plc|llc|inc)\.?$/i, ''), 50);
    // Called only "Golfplatz", and the map says which club runs it: it goes by the club's name.
    if (!around && owner.length >= 3 && PURE.test(L.searchKey(p.name)) && A_CLUB.test(owner) && !A_COMPANY.test(owner)) { p.aka.unshift(p.name); p.aka = p.aka.slice(0, 4); p.name = owner; continue; }
    if (!around && bare && (owner.length >= 3 || p.place)) { renames.push([p, owner.length >= 3 ? owner : p.place]); continue; }
    // A course with a name of its own but no word for golf in it ("Fontane Course", "Forest Pines") goes under the
    // club that runs it, where the map says which club that is.
    if (!around && !bare && owner.length >= 3 && A_CLUB.test(owner) && !A_COMPANY.test(owner) && !generic(owner)) { renames.push([p, owner]); continue; }
    if (!around && bare) around = byPlace.near(p.at, 1).filter(v => v !== p && clubby(v.name) && !generic(v.name) && km(v.at, p.at) < 1).sort((a, b) => km(a.at, p.at) - km(b.at, p.at))[0];
    // A drawing called only "Golfplatz" or "ゴルフ場" inside a club's outline is that club's course, drawn twice.
    if (around && PURE.test(L.searchKey(p.name))) { p.drop = 'the course of ' + around.name + ', drawn twice'; continue; }
    // With nothing to say where it is, it is left out, unless it has a word for golf and more ("West Golf").
    if (around) renames.push([p, around.name]); else if (bare && (!clubby(p.name) || PURE.test(L.searchKey(p.name)))) p.drop = true;
  }
  for (const [p, venue] of renames) { p.aka.unshift(p.name); p.aka = p.aka.slice(0, 4); p.name = tidy(venue + ' (' + p.name + ')', 60); }
  for (let i = venues.length - 1; i >= 0; i--) if (venues[i].drop) { report.turnedAway.push(venues[i].id + ' ' + venues[i].name + ': ' + (venues[i].drop === true ? 'a course name that says nothing of where it is' : venues[i].drop)); venues.splice(i, 1); }

  const byBox = grid();
  for (const v of venues) byBox.add(v, v.b);
  // A hole belongs to the smallest course outline it sits inside.
  for (const h of holes) {
    const inside = byBox.near(h.at).filter(c => c.area > 0 && h.at.lat >= c.b.minlat && h.at.lat <= c.b.maxlat && h.at.lng >= c.b.minlon && h.at.lng <= c.b.maxlon);
    if (!inside.length) continue;
    inside.sort((a, b) => a.area - b.area);
    // Where courses lie in among each other their boxes overlap, and the smallest box is not always the hole's
    // own course. A hole that says which course it is on ("Faldo 16th", golf:course:name=Majlis Course) goes to
    // the outline of that name.
    const says = L.searchKey(labelOf(h.tags));
    const named = says.length >= 3 ? inside.find(c => (' ' + L.searchKey(c.name) + ' ').includes(' ' + says + ' ')) : null;
    (named || inside[0]).holes.push(h);
  }

  // The unnamed drawings: one per place (an outline and a point of the same course: the bigger), none inside a
  // named course's outline (that is part of a course the library has), each with its pars if the map has every hole.
  const inBox = (p, v) => p.lat >= v.b.minlat && p.lat <= v.b.maxlat && p.lng >= v.b.minlon && p.lng <= v.b.maxlon;
  const spots = [], bySpot = grid(), byHole = grid();
  for (const h of holes) byHole.add(h, { minlat: h.at.lat, maxlat: h.at.lat, minlon: h.at.lng, maxlon: h.at.lng });
  unnamed.sort((a, b) => b.area - a.area || a.id.localeCompare(b.id));
  for (const u of unnamed) {
    if (byBox.near(u.at).some(v => v.area > 0 && inBox(u.at, v)) || bySpot.near(u.at, 1).some(o => km(o.at, u.at) < 0.3)) continue;
    const card = u.area > 0 ? cardOf(byHole.near(u.at, 1).filter(h => inBox(h.at, u))) : null;
    spots.push({ id: u.id, at: u.at, par: card ? card.par : null });
    bySpot.add(spots[spots.length - 1], { minlat: u.at.lat, maxlat: u.at.lat, minlon: u.at.lng, maxlon: u.at.lng });
  }
  report.spots = spots.length; report.spotsWithPars = spots.filter(o => o.par).length;

  const rows = new Map(), cleared = [];
  const row = (v, extra) => ({
    id: v.id, name: v.name, lat: v.at.lat, lng: v.at.lng, cc: code, place: v.place, website: v.website, aka: v.aka.join(' | ') || null,
    status: 'ok', src: 'osm', card: null, card_src: null, card_url: null, card_at: null, ...extra,
  });
  for (const v of venues) {
    // Holes that name their course are dealt out to it, when at least nine say the same name.
    const groups = new Map([['', []]]);
    for (const h of v.holes) { const l = labelOf(h.tags); const k = l.toLowerCase(); if (!groups.has(k)) groups.set(k, Object.assign([], { label: l })); groups.get(k).push(h); }
    // A name that is only the venue's own ("Lost Farm 7" at Barnbougle Lost Farm) tells nothing apart.
    for (const [k, g] of [...groups]) if (k && (g.length < 9 || L.searchKey(v.name).includes(L.searchKey(k)))) { groups.get('').push(...g); groups.delete(k); }
    // One name on every named hole and no other holes: the word is most likely "hole" in a language not listed
    // above, or the venue's only course. Either way the holes are the venue's own.
    if (groups.size === 2 && groups.get('').length < 9) { const [k, g] = [...groups].find(([key]) => key); groups.get('').push(...g); groups.delete(k); }
    let whole = cardOf(groups.get(''), v.tags);
    // The total par the map gives for the course is a second opinion on the holes. Where the two disagree,
    // one of them is wrong and there is no telling which, so the course goes in without a card.
    // (A nine played twice is often given its eighteen-hole par, which is no disagreement.)
    const said = /^\d+$/.test(v.tags['golf:par'] || '') ? Number(v.tags['golf:par']) : null;
    const adds = whole ? whole.par.reduce((t, p) => t + p, 0) : 0;
    if (whole && said >= 27 && said !== adds && !(whole.par.length === 9 && said === adds * 2)) {
      report.parTagDisagrees.push(`${v.id} ${v.name} (${whole.par.length} holes add to ${adds}, the course says ${said})`);
      whole = null;
      cleared.push(v.id);
    }
    rows.set(v.id, row(v, whole ? { card: whole, card_src: 'osm', card_at: today } : {}));
    for (const [k, g] of groups) {
      if (!k) continue;
      const card = cardOf(g);
      if (!card) continue;
      const id = v.id + 'c' + k.replace(/[^a-z0-9]/g, '').slice(0, 16);
      rows.set(id, row(v, { id, name: tidy(v.name + ' (' + g.label + ')', 60), card, card_src: 'osm', card_at: today }));
      report.split++;
      if (!whole && !cleared.includes(v.id)) cleared.push(v.id);      // the card belongs to the named course now
    }
  }

  // The clubs' own cards. Each replaces whatever the map had for that course. An entry with `at` is a
  // course at a venue the map has under one name (its second eighteen, a short course): it takes the
  // venue's place and website. `hide: true` takes a venue's own row out of the list, for when every
  // course there is listed by name.
  for (const entry of cards) {
    const own = rows.get(entry.id) || null, venue = !own && entry.at ? rows.get(entry.at) : null;
    // A course added at a venue starts with the venue's place and website, and no card.
    const base = own || (venue ? { ...venue, id: entry.id, aka: null, card: null, card_src: null, card_url: null, card_at: null } : null);
    // `"nocard": true`: the club's own figures show the map's card is wrong, but the club does not publish one to
    // take its place; the course stays, without a card.
    if (entry.nocard && own && own.card) { rows.set(entry.id, { ...own, card: null, card_src: null, card_at: null }); if (!cleared.includes(entry.id)) cleared.push(entry.id); continue; }
    if (entry.hide) { if (own) rows.set(entry.id, { ...own, status: 'no' }); else report.turnedAway.push(entry.id + ': hide, but no such course'); continue; }
    // What an entry may say about the course itself, with or without a card: its name, website, town, other names.
    const about = from => {
      const name = tidy(entry.name || from.name, 60);
      // The old name stays as another name, unless the entry says the map simply had it wrong (`"was": false`).
      const aka = [...(from.aka ? from.aka.split(' | ') : []), ...(entry.aka || []), ...(name !== from.name && from.name && entry.was !== false ? [from.name] : [])].filter(a => a.toLowerCase() !== name.toLowerCase());
      // `"website": null` takes away an address the map has that is not the club's (it has lapsed, or is another club's).
      return { ...from, id: entry.id, name, status: 'ok', website: entry.website === null ? null : entry.website || from.website, place: entry.place || from.place, aka: [...new Set(aka)].slice(0, 4).join(' | ') || null };
    };
    // A course the map does not have at all goes in where the entry says it is.
    const placed = typeof entry.lat === 'number' && typeof entry.lng === 'number' && entry.name
      ? { name: entry.name, lat: entry.lat, lng: entry.lng, cc: code, place: null, website: null, aka: null, status: 'ok', src: 'seed', card: null, card_src: null, card_url: null, card_at: null } : null;
    if (!entry.par) {
      if (!(base || placed) || (venue && !entry.name)) { report.turnedAway.push(entry.id + ': no such course'); continue; }
      rows.set(entry.id, about(base || placed));
      continue;
    }
    const { card, problems } = checkCard(entry);
    if (!card) { report.turnedAway.push((entry.name || entry.id) + ': ' + problems.join('; ')); continue; }
    if (!base && !placed) { report.turnedAway.push(entry.id + ': not on the map, and no name and place given'); continue; }
    if (venue && !entry.name) { report.turnedAway.push(entry.id + ': a course added at a venue needs its own name'); continue; }
    // Where the club does not publish its stroke indexes, the map's are kept, provided the two agree on every par.
    // `"si": null` in an entry says the map's are known to be out of date too.
    if (!card.si && entry.si === undefined && own && own.card && own.card.si && own.card.par.join() === card.par.join()) { card.si = own.card.si; report.indexFromMap++; }
    rows.set(entry.id, { ...about(base || placed), card, card_src: 'club', card_url: entry.url, card_at: entry.read });
    report.fromClubs++;
  }

  for (const r of rows.values()) {
    if (r.status !== 'ok') continue;
    report.courses++;
    if (r.website) report.withWebsite++;
    if (r.aka) report.withOtherNames++;
    if (!r.card) continue;
    report.withCard++;
    if (fullIndex(r.card.si, r.card.par.length)) report.withIndex++;
    if (r.card.tees.some(t => t.m)) report.withLengths++;
    if (r.card.tees.some(t => t.rating != null && t.slope != null)) report.rated++;
  }
  // What a database loaded from an earlier answer may still hold and should not: a card from the map on a
  // course that no longer has one here (it moved to a named course, or failed a check), and a second
  // drawing of a course that is now folded into the first. Players' cards are never touched by these.
  const after = [];
  for (const id of cleared) if (!rows.get(id).card) after.push({ clear: id, name: rows.get(id).name });
  for (const id of twins) if (!rows.has(id)) after.push({ hide: id });
  return { rows: [...rows.values()], after, spots, code, report };
}

const sql = v => (v == null ? 'NULL' : typeof v === 'number' ? String(v) : "'" + String(v).replace(/'/g, "''") + "'");

// The file that loads what build() made, as lines of SQL. The courses go into a side table, one short
// line each, and a single statement then moves them across. Loading again is safe, and that statement
// says what may change:
// - where the course is, what it is called and its website always follow this file;
// - a card from a club's own website replaces the map's card, an older club card, or a player's card
//   that was put in before the club's was read;
// - a card from the map fills a course with none, and replaces an earlier card from the map;
// - nothing else is touched: a card a player typed stays until a club's own card is read after it.
// Whatever is replaced is kept in `history` by the database itself.
const COLUMNS = 'id, name, name_lc, find, holes, lat, lng, data, status, src, cc, place, website, aka, card_src, card_url, card_at';
export function toSql(built, today) {
  const take = `excluded.holes > 0 AND (courses.holes = 0 OR (excluded.card_src = 'osm' AND courses.card_src = 'osm') OR (excluded.card_src = 'club' AND (courses.card_src IS NULL OR courses.card_src = 'osm' OR (courses.card_src = 'club' AND excluded.card_at >= courses.card_at) OR excluded.card_at > courses.card_at)))`;
  const lines = ['DROP TABLE IF EXISTS incoming;',
    'CREATE TABLE incoming (id TEXT PRIMARY KEY, name TEXT, name_lc TEXT, find TEXT, holes INTEGER, lat REAL, lng REAL, data TEXT, status TEXT, src TEXT, cc TEXT, place TEXT, website TEXT, aka TEXT, card_src TEXT, card_url TEXT, card_at TEXT);'];
  for (const r of built.rows) {
    const data = JSON.stringify({ name: r.name, par: r.card ? r.card.par : [], si: r.card ? r.card.si : null, tees: r.card ? r.card.tees : [{ ...EMPTY_TEE }], ...(r.card && r.card.women ? { women: r.card.women } : {}) });
    const find = L.searchKey([r.name, r.aka, r.place].filter(Boolean).join(' '));
    lines.push(`INSERT INTO incoming VALUES (${[r.id, r.name, r.name.toLowerCase(), find, r.card ? r.card.par.length : 0].map(sql).join(', ')}, ${r.lat.toFixed(5)}, ${r.lng.toFixed(5)}, ${[data, r.status, r.src, r.cc, r.place, r.website, r.aka, r.card_src, r.card_url, r.card_at].map(sql).join(', ')});`);
  }
  lines.push("DELETE FROM incoming WHERE id IN (SELECT osm FROM courses WHERE osm IS NOT NULL AND status = 'ok');");
  lines.push(`INSERT INTO courses (${COLUMNS}, created) SELECT ${COLUMNS}, ${sql(today)} FROM incoming WHERE true `
    + `ON CONFLICT (id) DO UPDATE SET name = excluded.name, name_lc = excluded.name_lc, find = excluded.find, lat = excluded.lat, lng = excluded.lng, status = excluded.status, cc = excluded.cc, place = excluded.place, website = excluded.website, aka = excluded.aka, `
    + `data = CASE WHEN ${take} THEN excluded.data WHEN courses.name IS NOT excluded.name THEN json_set(courses.data, '$.name', excluded.name) ELSE courses.data END, `
    + `card_src = CASE WHEN ${take} THEN excluded.card_src ELSE courses.card_src END, card_url = CASE WHEN ${take} THEN excluded.card_url ELSE courses.card_url END, card_at = CASE WHEN ${take} THEN excluded.card_at ELSE courses.card_at END, `
    + `holes = CASE WHEN ${take} THEN excluded.holes ELSE courses.holes END;`);
  lines.push('DROP TABLE incoming;');
  // The unnamed drawings for this country, all replaced. A drawing a player's course was matched to (`osm` on that
  // course) is never added as a course of its own, even once the map names it: the player's course is that place.
  if (built.spots) {
    lines.push(`DELETE FROM spots WHERE cc = ${sql(built.code)};`);
    for (const o of built.spots) lines.push(`INSERT OR REPLACE INTO spots (id, cc, lat, lng, par) VALUES (${sql(o.id)}, ${sql(built.code)}, ${o.at.lat.toFixed(5)}, ${o.at.lng.toFixed(5)}, ${sql(o.par ? JSON.stringify(o.par) : null)});`);
  }
  for (const r of built.after) {
    if (r.clear) lines.push(`UPDATE courses SET holes = 0, data = ${sql(JSON.stringify({ name: r.name, par: [], si: null, tees: [{ ...EMPTY_TEE }] }))}, card_src = NULL, card_url = NULL, card_at = NULL WHERE id = ${sql(r.clear)} AND holes > 0 AND card_src = 'osm';`);
    else lines.push(`UPDATE courses SET status = 'no' WHERE id = ${sql(r.hide)} AND status = 'ok' AND src = 'osm' AND (card_src IS NULL OR card_src = 'osm');`);
  }
  return lines;
}
