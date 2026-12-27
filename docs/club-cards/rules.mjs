// The library's rules for a club's card, applied the same way every time to what the readers wrote (BRIEF2.md).
//   node auto.mjs <folder> [<folder> ...]            print a review: what each course gives, and why
//   node auto.mjs <folder> ... --write               also add the entries to worker/cards/AU.json and NZ.json
// The rules (docs/notes.md, "Rules for a club's card"):
//   pars:    9 or 18, each 3 to 6, and checked: they add to the printed par, or a tee's lengths add to its printed
//            total, or they agree hole for hole with the map's
//   index:   one each and the same for every tee (else none, and the map's is not kept either)
//   lengths: a tee's add to its printed totals, no other club page disputes them, and the tee plays the card's par
//   ratings: only when the reader says they are the club's current ones and no page disagrees; a scratch rating
//            only with its slope
//   women:   their par only when it adds to a printed total or equals the men's, and does not change by tee
//   a closed course is hidden; a course that is no longer 9 or 18 holes gets no card; a card goes in only if it
//   adds something to what the map has.
import fs from 'node:fs'
import path from 'node:path'
import { pathToFileURL } from 'node:url'
import { DatabaseSync } from 'node:sqlite'
const HERE = path.dirname(process.argv[1])
const APP = 'C:/Users/matisse/Documents/APPS/pencil'
const { checkCard, fullIndex, DOTS } = await import(pathToFileURL(APP + '/worker/rules.mjs'))
const READ = new Date().toISOString().slice(0, 10)
const folders = process.argv.slice(2).filter(a => !a.startsWith('--'))
const WRITE = process.argv.includes('--write')

// The library as it is now: the newest backup with today's seed files over it.
const db = new DatabaseSync(':memory:')
const backups = fs.readdirSync(APP + '/backups').filter(f => f.endsWith('.sql')).sort((a, b) => fs.statSync(APP + '/backups/' + b).mtimeMs - fs.statSync(APP + '/backups/' + a).mtimeMs)
db.exec(fs.readFileSync(APP + '/backups/' + backups[0], 'utf8'))
const lib = id => { const r = db.prepare('SELECT id, name, cc, website, data, card_src, status, lat, lng FROM courses WHERE id = ?').get(id); return r ? { ...r, data: JSON.parse(r.data) } : null }

// Another row of the library within 2 km of a venue whose name holds a course's label ("Palms"): the map drew
// that course on its own, so it is not added again. Words that every course has do not count.
const COMMON = /^(golf|club|course|links|country|the|old|new|north|south|east|west|beach|lake|lakes|park|valley|river)$/i
function twinOf(venueId, label, except) {
  const v = db.prepare('SELECT lat, lng FROM courses WHERE id = ?').get(venueId)
  const words = String(label || '').toLowerCase().split(/\s+/).filter(w => w.length > 2)
  if (!v || !words.length || words.every(w => COMMON.test(w))) return null
  const rows = db.prepare("SELECT id, name, lat, lng FROM courses WHERE status = 'ok' AND id <> ? AND id <> ? AND abs(lat - ?) < 0.02 AND abs(lng - ?) < 0.025").all(venueId, except || '', v.lat, v.lng)
  return rows.find(r => words.every(w => r.name.toLowerCase().includes(w))) || null
}
const sum = l => l.reduce((t, v) => t + v, 0)
const two = p => (Array.isArray(p) && p.length === 3 ? p.slice(0, 2) : p)
function adds(row, printed) {
  if (!Array.isArray(printed) || !printed.length || printed.some(v => !Number.isFinite(v))) return false
  if (row.length === 9) return sum(row) === printed[printed.length - 1] || sum(row) === printed[0]
  if (printed.length === 1) return sum(row) === printed[0]
  return sum(row.slice(0, 9)) === printed[0] && sum(row.slice(9)) === printed[1] && (printed.length < 3 || sum(row) === printed[2])
}
const slug = s => String(s || '').toLowerCase().replace(/\b(course|the|golf|links)\b/g, '').replace(/[^a-z0-9]/g, '').slice(0, 16) || 'second'
const clean = s => String(s || '').replace(/\s+/g, ' ').trim()

const entries = { AU: [], NZ: [] }, review = []
// What the cards files already say about a course. A new reading without a card does not replace an older
// entry (it would lose a name or website put right by hand); one with a card keeps the older name and website
// unless it has its own.
const before = {}
for (const cc of ['AU', 'NZ']) { const p = `${APP}/worker/cards/${cc}.json`; if (fs.existsSync(p)) for (const o of JSON.parse(fs.readFileSync(p, 'utf8'))) before[o.id] = o }
// Cards held back by hand after reading the review (id: reason), in big/skip.json.
const SKIP = fs.existsSync(path.join(HERE, 'big/skip.json')) ? JSON.parse(fs.readFileSync(path.join(HERE, 'big/skip.json'), 'utf8')) : {}
for (const folder of folders) {
  const dir = path.join(HERE, folder)
  for (const f of fs.readdirSync(dir).filter(f => /\.json$/.test(f) && !f.startsWith('_')).sort()) {
    let list
    try { list = JSON.parse(fs.readFileSync(path.join(dir, f), 'utf8')) } catch (e) { review.push(`!! ${folder}/${f}: not JSON (${e.message})`); continue }
    // Courses of one club: the first with an id is the venue; the others are added at it.
    const byClub = new Map()
    // Nullarbor Links is one course spread over 1,365 km and drawn on the map hole by hole; it is left alone.
    for (const c of list.filter(c => !/nullarbor/i.test(c.club + ' ' + (c.course || '')))) { const k = clean(c.club).toLowerCase(); if (!byClub.has(k)) byClub.set(k, []); byClub.get(k).push(c) }
    for (const group of byClub.values()) {
      const venue = group.find(c => c.id) || null
      const vrow = venue ? lib(venue.id) : null
      const many = group.filter(c => c.found !== 'none' || c === venue).length > 1
      for (const c of group) {
        const own = c === venue
        const id = own ? c.id : venue ? venue.id + 'c' + slug(c.course) : null
        const row = own ? vrow : null
        const cc = (vrow && vrow.cc) || 'AU'
        const why = []
        if (!id) { review.push(`-- ${f} ${c.club}: no library id, left out`); continue }
        if (!own && c.found === 'none') { review.push(`.. ${f} ${c.club} / ${c.course}: a second course with nothing published, not listed`); continue }
        if (venue && !vrow) { review.push(`-- ${f} ${c.club}: id ${venue.id} is not in the library, left out`); continue }
        const e = { id }
        // A new name counts only when it was read on the club's own website.
        // skip.json may say only "keepname: ..." for a course: its name stays the library's.
        if (SKIP[id] && /^keepname/.test(SKIP[id])) { c.renamed = null; delete SKIP[id] }
        if (c.renamed && !c.website) { why.push('new name not from the club\'s own site: ignored'); c.renamed = null }
        // "Old Course (holes 1-18)" becomes "Old"; the club part is the library's name (or the club's new one).
        const label = clean(String(c.course || '').replace(/\([^)]*\)/g, ' ').replace(/\b(the )?(course|eighteen|18)\b\s*$/i, '').replace(/^the /i, '')) || clean(c.course)
        const base = clean(venue.renamed || (vrow && vrow.name) || venue.club).replace(/\s*\([^)]*\)\s*$/, '')
        if (!own) { e.at = venue.id; e.name = `${base} (${label})`.slice(0, 60) }
        else if (many && c.course && clean(c.course) !== clean(c.club)) {
          // Not when the library already has that course under its own id: the venue's row stays the venue.
          const twin = twinOf(c.id, label)
          if (!twin) e.name = `${base} (${label})`.slice(0, 60)
          else { why.push(`the library has ${label} as ${twin.id}: this reading is not used for the venue`); review.push(`== ${f} ${c.id} ${c.club} / ${c.course}: the library has it already as ${twin.id}`); continue }
        }
        else if (c.renamed && clean(c.renamed).toLowerCase() !== clean(row.name).toLowerCase()) e.name = clean(c.renamed).slice(0, 60)
        // The website.
        if (own) {
          if (['moved', 'none_given'].includes(c.recorded_website) && c.website && c.website !== row.website) e.website = c.website
          if (['dead', 'other_owner'].includes(c.recorded_website)) e.website = c.website && c.website !== row.website ? c.website : null
          if (e.website === null && !row.website) delete e.website
        }
        if (own && c.status === 'closed' && !SKIP[id]) { e.hide = true; e.note = clean(c.status_note || 'Closed.'); entries[cc].push(e); review.push(`HIDE ${id} ${row.name}: ${e.note}`); continue }
        // The card.
        let card = null
        const n = Array.isArray(c.par) ? c.par.length : 0
        const mapPar = row && row.data.par && row.data.par.length ? row.data.par : null
        if (SKIP[id]) why.push('held back by hand: ' + SKIP[id])
        else if (c.status === 'changed') why.push('not 9 or 18 holes, or about to change: no card')
        else if (!(n === 9 || n === 18) || !c.par.every(p => [3, 4, 5, 6].includes(p))) why.push(c.found === 'none' ? 'nothing published' : 'no usable pars')
        else {
          const printed = c.printed || {}
          const tees = [], pr = {}
          for (const t of c.tees || []) {
            if (t.par_differs) { why.push(`${t.name}: plays another par, left out`); continue }
            const named = /not named|unnamed|unlabell?ed|tee not|course guide|course tour|hole list|^lengths?$/i.test(t.name) ? 'Course' : (clean(t.name).replace(/\s*\([^)]*\)?\s*$/, '') || clean(t.name)).replace(/^(.{1,16}?)\s+(tees?|markers)$/i, '$1')
            const tee = { name: named.slice(0, 16), colour: DOTS[t.colour] ? t.colour : 'other' }
            if (Array.isArray(t.m) && t.m.length === n) {
              if (t.lengths_disputed) why.push(`${t.name}: lengths disputed`)
              else if (adds(t.m, printed[t.name])) { tee.m = t.m; pr[tee.name] = two(printed[t.name]) }
              else why.push(`${t.name}: lengths ${printed[t.name] ? 'do not add up' : 'have no total'}`)
            }
            if (c.ratings_ok) {
              if (t.slope != null) { tee.slope = t.slope; if (t.rating != null) tee.rating = t.rating }
              if (t.ws != null) { tee.ws = t.ws; if (t.wr != null) tee.wr = t.wr }
            }
            if (tee.m || tee.slope != null || tee.ws != null) tees.push(tee)
          }
          const parChecked = adds(c.par, printed.par) ? 'printed' : Array.isArray(printed.par) && printed.par.length ? null : tees.some(t => t.m) ? 'lengths' : mapPar && mapPar.join() === c.par.join() ? 'map' : null
          if (!parChecked) why.push(Array.isArray(printed.par) && printed.par.length ? 'pars do not add up to the printed par' : 'pars: nothing to check them against')
          else {
            if (adds(c.par, printed.par)) pr.par = two(printed.par)
            e.url = c.url; e.read = READ
            e.par = c.par
            if (c.si_differs_by_tee) { e.si = null; why.push('index differs by tee: none') }
            else if (fullIndex(c.si, n)) e.si = c.si
            else if (c.si) { e.si = null; why.push('index not one each: none') }
            e.tees = tees
            const w = c.women
            if (w && Array.isArray(w.par) && w.par.length === n && !c.women_par_differs_by_tee && (adds(w.par, printed.women) || w.par.join() === c.par.join())) {
              e.women = { par: w.par, si: fullIndex(w.si, n) ? w.si : null }
              if (adds(w.par, printed.women)) pr.women = two(printed.women)
            } else if (w) why.push("women's par: not taken")
            if (Object.keys(pr).length) e.printed = pr
            const r = checkCard({ ...e, url: e.url || 'https://x.example/' })
            const adds_something = !mapPar || mapPar.join() !== c.par.join() || e.si || e.tees.length || e.women || (row && row.card_src !== 'osm')
            if (!r.card) { why.push('turned away: ' + r.problems.join('; ')); for (const k of ['url', 'read', 'par', 'si', 'tees', 'women', 'printed']) delete e[k] }
            else if (!adds_something) { why.push('the same as the map: nothing to add'); for (const k of ['url', 'read', 'par', 'si', 'tees', 'women', 'printed']) delete e[k] }
            else card = `${n} holes, par ${sum(c.par)} (${parChecked})${e.si ? ', index' : ''}, tees ${tees.map(t => t.name + (t.m ? '+m' : '') + (t.rating != null || t.slope != null || t.ws != null ? '+r' : '')).join(' ') || '-'}${e.women ? ', women' : ''}`
          }
        }
        const status = c.status && c.status !== 'open' ? ` [${c.status}: ${clean(c.status_note)}]` : ''
        e.note = clean([c.note, c.card_date ? `Card date: ${c.card_date}.` : '', status].filter(Boolean).join(' ')).slice(0, 400)
        const says = Object.keys(e).filter(k => !['id', 'note'].includes(k)).length
        if (!says && !e.at) { review.push(`.. ${f} ${id} ${c.club}${c.course && c.course !== c.club ? ' / ' + c.course : ''}: ${c.found}; ${why.join('; ')}`); continue }
        if (!own && !card) { review.push(`.. ${f} ${id} ${c.club} / ${c.course}: second course, no card (${why.join('; ')}) - listed by name`) }
        const old = before[id]
        // A course whose club card is already in the file keeps it: the older reading was checked by hand.
        if (old && old.par) { review.push(`== ${f} ${id} ${c.club}${c.course ? ' / ' + c.course : ''}: already has a club card, kept`); continue }
        // A second course that the library already has under another id (the map drew it on its own) is not added twice.
        if (!own) {
          const twin = twinOf(venue.id, label, id)
          if (twin) { review.push(`== ${f} ${id} ${c.club} / ${c.course}: the library has it already as ${twin.id} ${twin.name}`); continue }
        }
        if (old && !card) { review.push(`== ${f} ${id} ${c.club}: already in the cards file; this reading adds no card, the older entry stays`); continue }
        if (old && old.par && old.card_src !== 'osm' && card) why.push('replaces an older club entry')
        if (old) for (const k of ['name', 'aka', 'website', 'place', 'was', 'at']) if (old[k] !== undefined && e[k] === undefined) e[k] = old[k]
        entries[cc].push(e)
        review.push(`${card ? 'CARD' : 'INFO'} ${f} ${id} ${e.name || (row && row.name) || c.club}: ${card || ''}${e.website !== undefined ? ' website ' + e.website : ''}${why.length ? ' | ' + why.join('; ') : ''}`)
      }
    }
  }
}
console.log(review.join('\n'))
const count = k => Object.values(entries).flat().filter(e => k(e)).length
console.log(`\ncards ${count(e => e.par)}, with lengths ${count(e => e.par && e.tees.some(t => t.m))}, rated ${count(e => e.par && e.tees.some(t => t.rating != null && t.slope != null))}, hidden ${count(e => e.hide)}, other entries ${count(e => !e.par && !e.hide)}`)

if (WRITE) {
  for (const cc of ['AU', 'NZ']) {
    if (!entries[cc].length) continue
    const p = `${APP}/worker/cards/${cc}.json`
    const old = fs.existsSync(p) ? JSON.parse(fs.readFileSync(p, 'utf8')) : []
    const ids = new Set(entries[cc].map(e => e.id))
    const kept = old.filter(o => !ids.has(o.id))            // a newer reading of a course replaces the older entry
    const row = a => '[' + (a.length === 18 ? a.slice(0, 9).join(',') + ', ' + a.slice(9).join(',') : a.join(',')) + ']'
    const fmt = e => {
      const head = Object.keys(e).filter(k => !['par', 'si', 'tees', 'women', 'printed', 'note'].includes(k))
      const lines = ['  { ' + head.map(k => JSON.stringify(k) + ': ' + JSON.stringify(e[k])).join(', ') + (e.note || e.par ? ',' : '')]
      if (e.note) lines.push('    "note": ' + JSON.stringify(e.note) + (e.par ? ',' : ''))
      if (e.par) {
        lines.push('    "par": ' + row(e.par) + (e.si !== undefined ? ', "si": ' + (e.si ? row(e.si) : 'null') : '') + ',')
        lines.push('    "tees": [' + (e.tees.length ? '\n' + e.tees.map(t => '      { ' + Object.entries(t).map(([k, v]) => JSON.stringify(k) + ': ' + (k === 'm' ? row(v) : JSON.stringify(v))).join(', ') + ' }').join(',\n') + ' ]' : ']') + (e.women || e.printed ? ',' : ''))
        if (e.women) lines.push('    "women": { "par": ' + row(e.women.par) + ', "si": ' + (e.women.si ? row(e.women.si) : 'null') + ' }' + (e.printed ? ',' : ''))
        if (e.printed) lines.push('    "printed": ' + JSON.stringify(e.printed).replace(/,"/g, ', "').replace(/:/g, ': ').replace(/^\{/, '{ ').replace(/\}$/, ' }'))
      }
      return lines.join('\n') + ' }'
    }
    let text
    if (!fs.existsSync(p)) text = '[\n' + entries[cc].map(fmt).join(',\n') + '\n]\n'
    else {
      // Each entry in the file starts on a line of its own with '  { "id": '; an older entry for the same course is taken out.
      const body = fs.readFileSync(p, 'utf8').replace(/^\s*\[\s*/, '').replace(/\s*\]\s*$/, '')
      const chunks = body.split(/,\s*\n(?=\s*\{ "id": )/).filter(ch => { const m = ch.match(/"id": "([^"]+)"/); return !(m && ids.has(m[1])) })
      text = '[\n  ' + chunks.join(',\n') + ',\n\n' + entries[cc].map(fmt).join(',\n') + '\n]\n'
      if (JSON.parse(text).length !== kept.length + entries[cc].length) throw new Error('the cards file did not split cleanly: ' + p)
    }
    JSON.parse(text)
    fs.writeFileSync(p, text)
    console.log('written', cc, entries[cc].length, kept.length !== old.length ? '(replaced ' + (old.length - kept.length) + ' older entries)' : '')
  }
}
