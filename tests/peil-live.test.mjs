// Actuele Peil-prijzen: verandert Peil, dan rekent de tool met de nieuwe prijs. Zonder netwerk.
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import vm from "node:vm";
import { createRequire } from "node:module";
import handler, { PEIL_PRIJZEN, peilPrijs, periodeTekst } from "../api/prices.js";

const lees = (p) => fs.readFileSync(new URL("../" + p, import.meta.url), "utf8");
const kopie = JSON.parse(lees("peil/waarden.json"));
const ctx = { Intl, Math, Number, Object, console };
vm.createContext(ctx);
vm.runInContext(lees("engine/engine.js") + "\n;this.__W = { PRIJS_INFO, KWH_CONVERSION };", ctx);
const W = ctx.__W;
const periodes = { "p.fr.energie.prijs_fioul": ["2026-11-01", "2026-11-30"], "p.fr.energie.prijs_pellets": ["2026-07-01", "2026-09-30"], "p.fr.energie.prijs_elektriciteit_trve": ["2026-08-01", null] };
const uitgave = (anders = {}) => ({ parameters: kopie.parameters.filter((p) => !p.status).map(({ waarde, ...p }) => ({ ...p, bron_naam: "SDES", geldig_van: (periodes[p.id] || [])[0], geldig_tot: (periodes[p.id] || [])[1], ...(anders[p.id] || {}) })) });
const FIOUL = "p.fr.energie.prijs_fioul";
const januari = { [FIOUL]: { waarde_weergave: "1,7412 euro per liter TTC (SDES-maandgemiddelde december 2026)", geldig_van: "2026-12-01", geldig_tot: "2026-12-31", verificatiedatum: "2027-01-12" } };

async function vraag(peil) {
  const echt = globalThis.fetch;
  globalThis.fetch = async (u) => { if (String(u).includes("communitiesabroad") && peil) return { ok: true, json: async () => peil }; throw new TypeError("geen netwerk"); };
  let uit; const kop = {};
  try { await handler({}, { setHeader: (k, v) => { kop[k] = v; }, status: () => ({ json: (x) => { uit = x; } }) }); } finally { globalThis.fetch = echt; }
  return { uit, kop };
}

test("dezelfde uitgave geeft precies de standaardprijzen van de tool, ook na omrekening", () => {
  for (const k of Object.keys(PEIL_PRIJZEN)) {
    const p = peilPrijs(uitgave(), k, W.PRIJS_INFO[k].waarde);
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
  for (const z of ["Sinds januari 1,74 euro per liter", "174,12 euro per liter TTC", "1,74 euro per kWh TTC", ""]) assert.equal(peilPrijs(uitgave({ [FIOUL]: { waarde_weergave: z } }), "fioul", 1.6553), null, z);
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
