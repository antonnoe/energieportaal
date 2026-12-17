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

// Hoe ver een prijs van de laatste goede prijs mag liggen: [laagste, hoogste] verhouding, binnen drie maanden en daarna.
// Dat zijn de grootste sprongen die ooit zijn voorgekomen, naar buiten afgerond op 0,05 (nagerekend op 17-12-2026):
// SDES DiDo prix ménages, stookolie en propaan sinds 1983 (527 maanden), pellets sinds 2007; CRE prix repère gas sinds 2023
// (profiel verwarming, 43 maanden) en CRE tarif bleu sinds 2012.
// Stookolie: hooguit x1,60 in drie maanden (december 2021 tot maart 2022) en x1,93 in een jaar. Een grotere sprong is eerder een
// fout in eenheid of komma dan een prijs; is hij echt, dan hoort de standaardwaarde met de hand te worden bijgewerkt.
export const PRIJSGRENS = {
  elec:    { kwartaal: [0.75, 1.30], jaar: [0.75, 1.30] },
  gas:     { kwartaal: [0.75, 1.35], jaar: [0.70, 1.70] },
  fioul:   { kwartaal: [0.60, 1.65], jaar: [0.45, 1.95] },
  pellet:  { kwartaal: [0.80, 1.45], jaar: [0.70, 2.05] },
  propaan: { kwartaal: [0.75, 1.35], jaar: [0.70, 1.35] }
};
const DATUM = /^\d{4}-(0[1-9]|1[0-2])-(0[1-9]|[12]\d|3[01])$/;
const maandNr = (d) => Number(d.slice(0, 4)) * 12 + Number(d.slice(5, 7));

export function binnenGrens(k, prijs, vorige) {
  const maanden = vorige.refDate && prijs.refDate ? maandNr(prijs.refDate) - maandNr(vorige.refDate) : 0;
  const [laag, hoog] = PRIJSGRENS[k][maanden <= 3 ? 'kwartaal' : 'jaar'];
  const x = prijs.value / vorige.value;
  return maanden >= 0 && x >= laag && x <= hoog;
}

// De laatste goede Peil-prijs. Alleen in het geheugen van deze functie: na een koude start gelden de standaardwaarden in de code.
const laatsteGoede = {};

// Leest een prijs uit de uitgave. Null als de zin, de eenheid of de periode niet klopt of de prijs buiten PRIJSGRENS valt.
// vorige: { value, refDate }, de laatste goede prijs.
export function peilPrijs(uitgave, k, vorige) {
  const s = PEIL_PRIJZEN[k];
  const p = uitgave && Array.isArray(uitgave.parameters) ? uitgave.parameters.find((x) => x && x.id === s.id) : null;
  const m = p && /^(\d+(?:,\d+)?) euro (.*)/s.exec(p.waarde_weergave || '');
  if (!m || !m[2].startsWith(s.begin) || !DATUM.test(p.verificatiedatum || '') || !DATUM.test(p.geldig_van || '') || (p.geldig_tot && !DATUM.test(p.geldig_tot))) return null;
  if (p.status === 'raming' || !(p.eenheid || '').startsWith('EUR ' + s.begin.replace(/ (PCS |PCI )?TTC$/, ''))) return null;
  const waarde = Number(m[1].replace(',', '.'));
  const tool = Number((waarde * s.omrekening).toFixed(s.decimalen));
  const refDate = p.geldig_tot || p.geldig_van;
  if (!binnenGrens(k, { value: tool, refDate }, vorige)) return null;
  return { value: tool, periode: periodeTekst(p.geldig_van, p.geldig_tot), refDate, bron: p.bron_naam || null, peil: { id: p.id, waarde: waarde, datum: p.verificatiedatum } };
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

  const standaard = Object.fromEntries(Object.keys(PEIL_PRIJZEN).map((k) => [k, { value: prices[k].value, refDate: prices[k].refDate }]));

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
      if (latestElec && latestDate && binnenGrens('elec', { value: latestElec, refDate: latestDate.split('/').reverse().join('-') }, standaard.elec)) {
        const parts = latestDate ? latestDate.split('/') : [];
        const maanden = ['', 'jan', 'feb', 'mrt', 'apr', 'mei', 'jun', 'jul', 'aug', 'sep', 'okt', 'nov', 'dec'];
        const dateLabel = parts.length === 3 ? maanden[parseInt(parts[1])] + ' ' + parts[2] : latestDate;
        const isoDate = parts.length === 3 ? parts[2] + '-' + parts[1].padStart(2,'0') + '-' + parts[0].padStart(2,'0') : prices.elec.refDate;
        prices.elec = { value: Math.round(latestElec * 10000) / 10000, unit: '€/kWh', source: 'CRE Open Data TRVE Bleu optie Base 6 kVA TTC', date: dateLabel, refDate: isoDate, regulated: true, auto: true };
      }
    }
  } catch (e) { /* fallback: waarde uit Peil */ }

  // === ACTUELE PRIJZEN UIT PEIL ===
  let uitgave = null;
  try {
    const r = await fetch(PEIL_URL, { signal: AbortSignal.timeout(6000) });
    if (r.ok) uitgave = await r.json();
  } catch (e) { /* Peil onbereikbaar: de laatste goede prijs, anders de standaardwaarde */ }
  for (const k of Object.keys(PEIL_PRIJZEN)) {
    const n = peilPrijs(uitgave, k, laatsteGoede[k] || standaard[k]) || laatsteGoede[k];
    if (!n) continue;
    laatsteGoede[k] = n;
    prices[k].peil = n.peil;
    if (k === 'elec') { if (!prices.elec.auto) Object.assign(prices.elec, { value: n.value, periode: n.periode }); continue; }
    Object.assign(prices[k], { value: n.value, source: (n.bron || 'Peil') + ' (aanname)', date: n.periode, refDate: n.refDate, periode: n.periode, bron: n.bron });
  }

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
