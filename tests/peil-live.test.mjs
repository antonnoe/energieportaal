// Actuele Peil-prijzen: verandert Peil, dan rekent de tool met de nieuwe prijs. Zonder netwerk.
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import vm from "node:vm";
import { createRequire } from "node:module";
import { PEIL_PRIJZEN, PRIJSGRENS, binnenGrens, peilPrijs, periodeTekst } from "../api/prices.js";

const lees = (p) => fs.readFileSync(new URL("../" + p, import.meta.url), "utf8");
const kopie = JSON.parse(lees("peil/waarden.json"));
const ctx = { Intl, Math, Number, Object, console };
vm.createContext(ctx);
vm.runInContext(lees("engine/engine.js") + "\n;this.__W = { PRIJS_INFO, KWH_CONVERSION };", ctx);
const W = ctx.__W;
const EENHEID = { "p.fr.energie.prijs_elektriciteit_trve": "EUR per kWh TTC", "p.fr.energie.prijs_gas_prix_repere": "EUR per kWh TTC (gefactureerde kWh, PCS)", "p.fr.energie.prijs_fioul": "EUR per liter", "p.fr.energie.prijs_pellets": "EUR per kWh PCI", "p.fr.energie.prijs_propaan": "EUR per kWh PCI TTC" };
const periodes = { "p.fr.energie.prijs_gas_prix_repere": ["2026-12-01", "2026-12-31"], "p.fr.energie.prijs_propaan": ["2026-10-01", "2026-10-31"], "p.fr.energie.prijs_fioul": ["2026-11-01", "2026-11-30"], "p.fr.energie.prijs_pellets": ["2026-07-01", "2026-09-30"], "p.fr.energie.prijs_elektriciteit_trve": ["2026-08-01", null] };
const uitgave = (anders = {}) => ({ parameters: kopie.parameters.filter((p) => !p.status).map(({ waarde, ...p }) => ({ ...p, eenheid: EENHEID[p.id], bron_naam: "SDES", geldig_van: (periodes[p.id] || [])[0], geldig_tot: (periodes[p.id] || [])[1], ...(anders[p.id] || {}) })) });
const FIOUL = "p.fr.energie.prijs_fioul";
const januari = { [FIOUL]: { waarde_weergave: "1,7412 euro per liter TTC (SDES-maandgemiddelde december 2026)", geldig_van: "2026-12-01", geldig_tot: "2026-12-31", verificatiedatum: "2027-01-12" } };

let teller = 0;
/** Elke keer een koude start, tenzij dezelfde functie wordt meegegeven (warm: onthoudt de laatste goede prijs). */
const koud = async () => (await import(`../api/prices.js?koud=${++teller}`)).default;
async function vraag(peil, handler, cre) {
  handler ??= await koud();
  const echt = globalThis.fetch;
  globalThis.fetch = async (u) => { if (String(u).includes("communitiesabroad") && peil) return { ok: true, json: async () => peil }; if (String(u).includes("cre.fr") && cre) return { ok: true, text: async () => `a\n01/08/2026;;6;x;x;x;${cre}` }; throw new TypeError("geen netwerk"); };
  let uit; const kop = {};
  try { await handler({}, { setHeader: (k, v) => { kop[k] = v; }, status: () => ({ json: (x) => { uit = x; } }) }); } finally { globalThis.fetch = echt; }
  return { uit, kop };
}

test("dezelfde uitgave geeft precies de standaardprijzen van de tool, ook na omrekening", () => {
  for (const k of Object.keys(PEIL_PRIJZEN)) {
    const p = peilPrijs(uitgave(), k, { value: W.PRIJS_INFO[k].waarde, refDate: null });
    assert.ok(p, k);
    assert.equal(p.value, W.PRIJS_INFO[k].waarde, k);
    assert.equal(p.peil.id, W.PRIJS_INFO[k].peilId);
    if (k === "pellet" || k === "propaan") assert.ok(Math.abs(PEIL_PRIJZEN[k].omrekening - W.KWH_CONVERSION[k]) < 1e-9);
  }
});
test("wijzigt Peil, dan geeft /api/prices de nieuwe prijs met periode en controledatum", async () => {
  const { uit, kop } = await vraag(uitgave(januari));
  assert.equal(uit.fioul.value, 1.7412);
  assert.equal(uit.fioul.periode, "december 2026");
  assert.equal(uit.fioul.refDate, "2026-12-31");
  assert.deepEqual(uit.fioul.peil, { id: FIOUL, waarde: 1.7412, datum: "2027-01-12" });
  assert.equal(uit.wood.peil, undefined);
  assert.match(kop["Cache-Control"], /s-maxage=3600/);
});
test("Peil onbereikbaar of een onleesbare of onwaarschijnlijke prijs: de standaardwaarde blijft", async () => {
  assert.equal((await vraag(null)).uit.fioul.value, W.PRIJS_INFO.fioul.waarde);
});

// De proeven van de keurder (p5): zinnen, eenheden en periodes die niet kloppen.
const nuIs = { value: 1.6553, refDate: "2026-11-30" };
const metFioul = (o) => uitgave({ [FIOUL]: { ...januari[FIOUL], ...o } });
test("keurder p5: een onleesbare zin of verkeerde eenheid wordt nooit overgenomen", () => {
  for (const z of ["0 euro per liter TTC", "0,00 euro per liter TTC", "-1,65 euro per liter TTC", "165,53 euro per 100 liter TTC", "165,53 euro per liter TTC", "0,1655 euro per kWh TTC", "1655,3 euro per m³ TTC",
    "1,38 euro per liter HT", "165,53 cent per liter TTC", "1.6553 euro per liter TTC", "1.655,30 euro per liter TTC", "", null, 1.6553, "8,3 euro per liter TTC", "4,80 euro per liter TTC", "0,58 euro per liter TTC", "NaN euro per liter TTC"]) {
    assert.equal(peilPrijs(metFioul({ waarde_weergave: z }), "fioul", nuIs), null, String(z));
  }
  for (const o of [{ verificatiedatum: "kapot" }, { geldig_van: "2019-13-45", geldig_tot: "x" }, { geldig_van: null, geldig_tot: null }, { geldig_van: "2020-01-01", geldig_tot: "2020-01-31" }, { status: "raming" }, { eenheid: "EUR per 100 liter" }]) {
    assert.equal(peilPrijs(metFioul({ waarde_weergave: "1,7 euro per liter TTC", ...o }), "fioul", nuIs), null, JSON.stringify(o));
  }
  assert.equal(peilPrijs(metFioul({ waarde_weergave: "1,7 euro per liter TTC" }), "fioul", nuIs).value, 1.7);
  for (const [k, z] of [["gas", "0,0845 euro per kWh TTC"], ["gas", "16,89 euro per kWh PCS TTC"], ["pellet", "0,397 euro per kg TTC"], ["propaan", "1,167 euro per liter TTC"], ["elec", "0 euro per kWh TTC"], ["elec", "200,1 euro per MWh TTC"]]) {
    assert.equal(peilPrijs(uitgave({ [PEIL_PRIJZEN[k].id]: { waarde_weergave: z } }), k, { value: W.PRIJS_INFO[k].waarde, refDate: null }), null, `${k} ${z}`);
  }
});
test("keurder p5: een vreemde vorm van de uitgave geeft de standaardwaarde", async () => {
  for (const x of [[], {}, { parameters: "x" }, { parameters: [null] }]) assert.equal((await vraag(x)).uit.fioul.value, 1.6553);
});
test("keurder p5: een onwaarschijnlijk stroomtarief van CRE wordt niet overgenomen", async () => {
  for (const c of ["0", "0,0", "12,5", "200,1", "abc", "-0,2", "0,06", "0,49"]) assert.equal((await vraag(null, null, c)).uit.elec.value, 0.2001, c);
  assert.equal((await vraag(null, null, "0,2100")).uit.elec.value, 0.21);
});
test("de grens laat de grootste echte sprongen door en houdt een factor 2,9 tegen", () => {
  const mag = (x, einde) => binnenGrens("fioul", { value: 1.6553 * x, refDate: einde }, nuIs);
  assert.ok(mag(1.6, "2027-02-28") && mag(0.65, "2027-02-28") && mag(1.93, "2027-11-30") && mag(0.5, "2027-11-30"));
  assert.ok(!mag(1.93, "2027-02-28") && !mag(2.9, "2027-11-30"));
  for (const g of Object.values(PRIJSGRENS)) for (const [l, h] of Object.values(g)) assert.ok(l >= 0.45 && h <= 2.05);
});
test("verdachte prijs of Peil onbereikbaar: de laatste goede prijs blijft gelden, niet de oude standaard", async () => {
  const warm = await koud();
  assert.equal((await vraag(metFioul({}), warm)).uit.fioul.value, 1.7412);
  for (const peil of [metFioul({ waarde_weergave: "4,80 euro per liter TTC", geldig_van: "2027-01-01", geldig_tot: "2027-01-31" }), null, {}]) {
    const { uit } = await vraag(peil, warm);
    assert.deepEqual([uit.fioul.value, uit.fioul.periode, uit.fioul.peil.waarde], [1.7412, "december 2026", 1.7412]);
  }
});
test("periode in gewone taal", () => {
  assert.equal(periodeTekst("2026-07-01", "2026-09-30"), "derde kwartaal 2026");
  assert.equal(periodeTekst("2026-08-01", null), "sinds 1 augustus 2026");
  assert.equal(periodeTekst("2025-10-01", "2026-09-30"), "oktober 2025 tot en met september 2026");
});

async function pagina(prijzen) {
  const { JSDOM } = createRequire(import.meta.url)("jsdom");
  const html = lees("index.html");
  const dom = new JSDOM(html.replace(/<script[^>]*src=[^>]*><\/script>/g, ""), { runScripts: "outside-only", url: "https://energieportaal-pbuv.vercel.app/", pretendToBeVisual: true });
  const w = dom.window; const posts = [];
  w.fetch = async (u, o) => {
    if (u === "/api/prices") return { json: async () => prijzen };
    if (u === "/peil/waarden.json") return { ok: true, json: async () => kopie };
    if (o && o.method === "POST") { posts.push(JSON.parse(o.body)); return { ok: true, json: async () => ({ id: "x" }) }; }
    throw new TypeError("geen netwerk");
  };
  w.open = () => null; w.scrollTo = () => {};
  w.eval([...html.matchAll(/<script src="([^"]+)"/g)].map((m) => m[1]).filter((n) => !/^https?:/.test(n)).map(lees).join("\n;\n"));
  w.document.dispatchEvent(new w.Event("DOMContentLoaded"));
  await new Promise((r) => setTimeout(r, 50));
  w.document.getElementById("mainType").value = "fioul";
  w.computeAndRender();
  return { w, posts, stuur: async () => { await w.saveToDF(); return posts.at(-1); } };
}
test("opnieuw rekenen: hetzelfde huis rekent met de nieuwe Peil-prijs, en het gemelde verschil per jaar klopt met de uitkomst", async () => {
  const oud = await pagina((await vraag(uitgave())).uit), nieuw = await pagina((await vraag(uitgave(januari))).uit);
  assert.equal(nieuw.w._lastState.userPrices.fioul, 1.7412);
  const a = (await oud.stuur()).metadata.peil.waarden.find((x) => x.id === FIOUL), b = (await nieuw.stuur()).metadata.peil.waarden.find((x) => x.id === FIOUL);
  assert.deepEqual([a.waarde, b.waarde, b.datum], [1.6553, 1.7412, "2027-01-12"]);
  const echt = nieuw.w._lastResult.totalCost - oud.w._lastResult.totalCost;
  assert.ok(echt > 10 && Math.abs(a.per_jaar * (b.waarde - a.waarde) - echt) < 0.5, `${a.per_jaar} ${echt}`);
  assert.match(nieuw.w.document.getElementById("gebruiktePrijzen").textContent, /stookolie € 1,74 per liter, december 2026/);
  assert.match(nieuw.posts[0].titel, /^EnergiePortaal rapport: €\s[\d.]+ per jaar$/);
  oud.w.close(); nieuw.w.close();
});
test("een prijs die de gebruiker al invulde, wordt niet overschreven en niet als Peil-waarde gestuurd", async () => {
  const { w, stuur } = await pagina((await vraag(uitgave(januari))).uit);
  w.document.getElementById("price_fioul").value = "1.4";
  w.computeAndRender();
  const p = await stuur();
  assert.equal(w._lastState.userPrices.fioul, 1.4);
  assert.ok(!p.metadata.peil.waarden.some((x) => x.id === FIOUL));
  w.close();
});
