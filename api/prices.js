// api/prices.js — Standaard Franse energieprijzen (Vercel serverless)
// Elektriciteit: live van CRE Open Data (tarief réglementé Bleu, optie Base, 6 kVA, TTC); lukt dat niet, dan geldt de waarde uit Peil.
// Overige prijzen: standaardwaarden (aannames met bron en jaar, zie engine/engine.js, PRIJS_INFO). Voor fioul, hout,
// pellets en propaan bestaat geen publieke API; scrapen van winkelsites is vervallen omdat die regionale
// verkoopprijzen de afgesproken standaardwaarden overschreven en bij een gewijzigde pagina stil stuk gaan.
// De waarden hieronder moeten gelijk zijn aan PRIJS_INFO in engine/engine.js; tests/peil.test.mjs bewaakt dat.

// Actuele Peil-prijzen: de openbare uitgave van Peil (geen sleutel), met in elke zin vooraan het bedrag.
// omrekening: van de eenheid in Peil naar die van de tool (gelijk aan KWH_CONVERSION in engine/engine.js; tests/peil-live.test.mjs bewaakt dat).
// Hout en petroleum zijn ramingen en houden hun standaardwaarde; elektriciteit komt van CRE, met Peil als terugval.
const PEIL_URL = 'https://communitiesabroad.com/manifest/peil-zoek.json';
export const PEIL_PRIJZEN = {
  elec:    { id: 'p.fr.energie.prijs_elektriciteit_trve', begin: 'per kWh TTC', omrekening: 1, decimalen: 4 },
  gas:     { id: 'p.fr.energie.prijs_gas_prix_repere', begin: 'per kWh PCS TTC', omrekening: 1, decimalen: 5 },
  fioul:   { id: 'p.fr.energie.prijs_fioul', begin: 'per liter TTC', omrekening: 1, decimalen: 4 },
  pellet:  { id: 'p.fr.energie.prijs_pellets', begin: 'per kWh PCI TTC', omrekening: 4.6, decimalen: 3 },
  propaan: { id: 'p.fr.energie.prijs_propaan', begin: 'per kWh PCI TTC', omrekening: 12.78 * 0.51, decimalen: 3 }
};
const MAAND = ['januari', 'februari', 'maart', 'april', 'mei', 'juni', 'juli', 'augustus', 'september', 'oktober', 'november', 'december'];

// De periode van een prijs in gewone taal: "november 2026", "derde kwartaal 2026" of "sinds 1 augustus 2026".
export function periodeTekst(van, tot) {
  const a = /^(\d{4})-(\d{2})-(\d{2})$/.exec(van || ''), b = /^(\d{4})-(\d{2})-(\d{2})$/.exec(tot || '');
  if (!a) return null;
  if (!b) return 'sinds ' + Number(a[3]) + ' ' + MAAND[a[2] - 1] + ' ' + a[1];
  if (a[1] === b[1] && a[2] === b[2]) return MAAND[a[2] - 1] + ' ' + a[1];
  if (a[1] === b[1] && (a[2] - 1) % 3 === 0 && b[2] - a[2] === 2) return ['eerste', 'tweede', 'derde', 'vierde'][(a[2] - 1) / 3] + ' kwartaal ' + a[1];
  return MAAND[a[2] - 1] + ' ' + a[1] + ' tot en met ' + MAAND[b[2] - 1] + ' ' + b[1];
}

// Leest een prijs uit de uitgave. Null als de zin niet eenduidig is of de prijs onwaarschijnlijk ver van de vorige ligt:
// dan houdt de tool zijn standaardwaarde.
export function peilPrijs(uitgave, k, vorige) {
  const s = PEIL_PRIJZEN[k];
  const p = uitgave && Array.isArray(uitgave.parameters) ? uitgave.parameters.find((x) => x && x.id === s.id) : null;
  const m = p && /^(\d+(?:,\d+)?) euro (.*)/s.exec(p.waarde_weergave || '');
  if (!m || !m[2].startsWith(s.begin) || !/^\d{4}-\d{2}-\d{2}$/.test(p.verificatiedatum || '')) return null;
  const waarde = Number(m[1].replace(',', '.'));
  const tool = Number((waarde * s.omrekening).toFixed(s.decimalen));
  if (!(tool > vorige / 3 && tool < vorige * 3)) return null;
  return { value: tool, periode: periodeTekst(p.geldig_van, p.geldig_tot), periodeEinde: p.geldig_tot || null, bron: p.bron_naam || null, peil: { id: p.id, waarde: waarde, datum: p.verificatiedatum } };
}

const STALE_DAYS = 120; // 4 maanden, gelijk aan p.fr.energie.verouderingsdrempel_prijzen in Peil (raming) — markeer als verouderd

export default async function handler(req, res) {
  // Een uur bewaren: wie na een melding in DossierFrankrijk opnieuw rekent, moet de prijs van nu krijgen.
  res.setHeader('Cache-Control', 's-maxage=3600, stale-if-error=604800');
  res.setHeader('Access-Control-Allow-Origin', '*');

  const now = new Date();
  const prices = {
    updated: now.toISOString().slice(0, 10),
    // Elektriciteit: gereguleerd tarief, geldig tot de CRE het wijzigt; refDate is de ingangsdatum en telt niet voor veroudering (regulated).
    elec:      { value: 0.2001, unit: '€/kWh',   source: 'CRE TRVE Bleu optie Base 6 kVA TTC', date: 'aug 2026', refDate: '2026-08-01', regulated: true, auto: false },
    // refDate = einde van de periode waarover de prijs een gemiddelde is (zie PRIJS_INFO.periodeEinde in engine/engine.js).
    gas:       { value: 0.16896,  unit: '€/kWh',    source: 'CRE, prix repère verwarmingsprofiel, december 2026 (aanname)', date: 'dec 2026', refDate: '2026-12-31', auto: false },
    fioul:     { value: 1.6553,   unit: '€/L',      source: 'SDES, gemiddelde november 2026 (aanname)', date: 'nov 2026', refDate: '2026-11-30', auto: false },
    pellet:    { value: 0.397,  unit: '€/kg',     source: 'SDES, derde kwartaal 2026 (aanname)', date: '3e kwartaal 2026', refDate: '2026-09-30', auto: false },
    wood:      { value: 85,     unit: '€/stère',  source: 'ADEME 2025, geïndexeerd tot en met september 2026 (raming, aanname)', date: 'okt 2025 tot en met sep 2026', refDate: '2026-09-30', auto: false },
    propaan:   { value: 1.167,   unit: '€/L',      source: 'SDES, oktober 2026 (aanname)', date: 'okt 2026', refDate: '2026-10-31', auto: false },
    petroleum: { value: 2.65,   unit: '€/L',      source: 'Brico Dépôt, bus van 20 liter, opgehaald 10-11-2026 (aanname)', date: 'nov 2026', refDate: null, auto: false }
  };

  // === ELEKTRICITEIT: live van CRE CSV ===
  try {
    const csvResp = await fetch('https://www.cre.fr/fileadmin/Documents/Open_data/Marches_de_detail/Option_Base.csv');
    if (csvResp.ok) {
      const csv = await csvResp.text();
      const lines = csv.trim().split('\n').map(l => l.trim().replace(/\r/g, ''));
      let latestElec = null, latestDate = null;
      for (let i = lines.length - 1; i >= 0; i--) {
        const cols = lines[i].split(';');
        if (cols.length >= 7 && cols[2] === '6' && cols[1] === '') {
          latestElec = parseFloat(cols[6].replace(',', '.'));
          latestDate = cols[0];
          break;
        }
      }
      if (latestElec && latestElec > 0.05 && latestElec < 0.50) {
        const parts = latestDate ? latestDate.split('/') : [];
        const maanden = ['', 'jan', 'feb', 'mrt', 'apr', 'mei', 'jun', 'jul', 'aug', 'sep', 'okt', 'nov', 'dec'];
        const dateLabel = parts.length === 3 ? maanden[parseInt(parts[1])] + ' ' + parts[2] : latestDate;
        const isoDate = parts.length === 3 ? parts[2] + '-' + parts[1].padStart(2,'0') + '-' + parts[0].padStart(2,'0') : prices.elec.refDate;
        prices.elec = { value: Math.round(latestElec * 10000) / 10000, unit: '€/kWh', source: 'CRE Open Data TRVE Bleu optie Base 6 kVA TTC', date: dateLabel, refDate: isoDate, regulated: true, auto: true };
      }
    }
  } catch (e) { /* fallback: waarde uit Peil */ }

  // === ACTUELE PRIJZEN UIT PEIL ===
  try {
    const r = await fetch(PEIL_URL, { signal: AbortSignal.timeout(6000) });
    const uitgave = r.ok ? await r.json() : null;
    for (const k of Object.keys(PEIL_PRIJZEN)) {
      const n = peilPrijs(uitgave, k, prices[k].value);
      if (!n) continue;
      prices[k].peil = n.peil;
      if (k === 'elec') { if (!prices.elec.auto) Object.assign(prices.elec, { value: n.value, periode: n.periode }); continue; }
      Object.assign(prices[k], { value: n.value, source: (n.bron || 'Peil') + ' (aanname)', date: n.periode, refDate: n.periodeEinde || prices[k].refDate, periode: n.periode, bron: n.bron });
    }
  } catch (e) { /* Peil onbereikbaar: de standaardwaarden blijven gelden */ }

  // === STALENESS CHECK ===
  // Een marktprijs is verouderd als het einde van de periode waarover hij gemiddeld is meer dan STALE_DAYS dagen terug ligt.
  // Het gereguleerde stroomtarief geldt tot de volgende wijziging en wordt daarom nooit als verouderd gemarkeerd.
  const staleItems = [];
  for (const [key, p] of Object.entries(prices)) {
    if (key === 'updated') continue;
    if (p.regulated) { p.stale = false; continue; }
    if (p.refDate) {
      const age = Math.floor((now - new Date(p.refDate)) / 86400000);
      p.ageDays = age;
      p.stale = age > STALE_DAYS;
      if (p.stale) staleItems.push(key);
    }
  }
  prices.staleWarning = staleItems.length > 0
    ? (function(){
        var labels={elec:'Elektriciteit',gas:'Aardgas',fioul:'Stookolie',pellet:'Houtpellets',wood:'Stookhout',propaan:'Propaan',petroleum:'Petroleum'};
        var named=staleItems.map(function(k){return labels[k]||k});
        return 'Let op: de standaardprijs voor ' + named.join(', ').toLowerCase() + ' gaat over een periode die meer dan ' + STALE_DAYS + ' dagen geleden eindigde. Vul bij voorkeur de prijs van je eigen factuur in.';
      })()
    : null;

  return res.status(200).json(prices);
}
