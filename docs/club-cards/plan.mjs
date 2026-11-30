// Deal the remaining courses out to readers: node plan.mjs  -> waves/<region>-<n>.txt (ten courses each) and a summary.
import fs from 'node:fs'
import path from 'node:path'
const HERE = path.dirname(process.argv[1])
const r = JSON.parse(fs.readFileSync(path.join(HERE, 'remain.json'), 'utf8'))[0].results
const region = x => {
  if (x.cc === 'NZ') return 'NZ'
  const a = x.lat, o = x.lng
  if (o < 129) return 'WA'
  if (a > -26 && o < 138) return 'NT'
  if (o < 141 && a < -26) return 'SA'
  if (a < -39.2) return 'TAS'
  if (a > -35.95 && a < -35.1 && o > 148.7 && o < 149.4) return 'ACT'
  if (a > -29) return 'QLD'
  if (a < -36 || (a < -34 && o < 141.5)) return 'VIC'
  return 'NSW'
}
const NAMES = { WA: 'Western Australia', NT: 'Northern Territory', SA: 'South Australia', TAS: 'Tasmania', ACT: 'Canberra (ACT)', QLD: 'Queensland', VIC: 'Victoria', NSW: 'New South Wales', NZ: 'New Zealand' }
const skip = /driving range|golf range|mini ?golf|putt|footgolf|simulator|disc golf|pro shop|golf centre$|golf center$|five iron|shortees/i
const pick = {}
for (const x of r) {
  const k = region(x)
  if (skip.test(x.name)) continue
  if (k !== 'SA' && !x.website) continue           // outside South Australia: the courses whose club has a website on the map
  ;(pick[k] = pick[k] || []).push(x)
}
const out = path.join(HERE, 'waves'); fs.mkdirSync(out, { recursive: true })
const order = ['WA', 'NSW', 'VIC', 'QLD', 'TAS', 'ACT', 'NT', 'NZ', 'SA']
const lists = []
for (const k of order) {
  const list = (pick[k] || []).sort((a, b) => (a.lat - b.lat) || (a.lng - b.lng))   // neighbours together
  for (let i = 0; i < list.length; i += 10) {
    const part = list.slice(i, i + 10)
    const name = `${k}-${String(i / 10 + 1).padStart(2, '0')}`
    const text = part.map((x, j) => `${j + 1}. ${x.name}${x.place ? ', ' + x.place : ''} (${NAMES[k]}; map position ${x.lat}, ${x.lng}) — id ${x.id} — ${x.website ? 'recorded website ' + x.website : 'no website recorded: first find the club\'s own site, if it has one'}`).join('\n')
    fs.writeFileSync(path.join(out, name + '.txt'), text + '\n')
    lists.push([name, part.length])
  }
}
console.log(Object.fromEntries(order.map(k => [k, (pick[k] || []).length])), 'lists', lists.length)
console.log(lists.map(l => l.join(':')).join(' '))
