// Maakt peil/waarden.json opnieuw uit het register van Peil (privé repo peil-nl-fr).
// Gebruik: node scripts/sync-peil.mjs <pad naar register.json>
// Geen afhankelijkheden. Alleen de ids uit peil/ids.json, en per parameter alleen de publieke velden
// (id, naam, waarde, waarde_weergave, bron_url, verificatiedatum, en status als die niet vastgesteld is).
// Interne velden gaan nooit mee. Daarna PEIL_STAND in peil.js en PEIL_WAARDEN_STAND in engine/engine.js gelijk zetten aan stand.
import { readFileSync, writeFileSync } from 'node:fs'
import { dirname, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

const pad = process.argv[2]
if (!pad) { console.error('Gebruik: node scripts/sync-peil.mjs <pad naar register.json>'); process.exit(1) }
const wortel = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const register = JSON.parse(readFileSync(pad, 'utf8'))
const ids = JSON.parse(readFileSync(resolve(wortel, 'peil', 'ids.json'), 'utf8')).ids
const perId = new Map((register.parameters || []).map((p) => [p.id, p]))
const huidig = JSON.parse(readFileSync(resolve(wortel, 'peil', 'waarden.json'), 'utf8'))

const parameters = []
for (const id of ids) {
  const p = perId.get(id)
  if (!p) { console.error(`${id} staat niet in het register.`); process.exit(1) }
  const uit = { id: p.id, naam: p.naam_nl || p.naam_officieel || p.id, waarde: p.waarde === undefined ? null : p.waarde, waarde_weergave: p.waarde_weergave || null, bron_url: p.bron_url || null, verificatiedatum: p.verificatiedatum || null }
  if (p.status && p.status !== 'vastgesteld') uit.status = p.status
  parameters.push(uit)
}
const m = register.meta || {}
if (!m.versie || !m.versiedatum) { console.error('Geen meta.versie of meta.versiedatum in het register.'); process.exit(1) }
const uit = { stand: m.versiedatum, registerversie: m.versie, toelichting: huidig.toelichting, parameters }
writeFileSync(resolve(wortel, 'peil', 'waarden.json'), JSON.stringify(uit, null, 2) + '\n')
console.log(`peil/waarden.json: ${parameters.length} parameters, stand ${m.versiedatum}, registerversie ${m.versie}`)
