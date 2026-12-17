// Opslaan in DossierFrankrijk: welke Peil-waarden gaan mee, en staat er nooit rapportinhoud in een webadres. Zonder netwerk.
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import vm from "node:vm";
import { createRequire } from "node:module";

const wortel = new URL("../", import.meta.url);
const lees = (p) => fs.readFileSync(new URL(p, wortel), "utf8");
const dpe = createRequire(import.meta.url)("../engine/dpe.js");
const kopie = JSON.parse(lees("peil/waarden.json"));
const ctx = { Intl, Math, Number, Object, console, AbortController, setTimeout, clearTimeout, encodeURIComponent, window: {} };
vm.createContext(ctx);
vm.runInContext(lees("engine/engine.js") + "\n" + lees("dossier.js") + "\n;this.__D = { dfPeil, dfVerzoek, dfVerstuur, dfTekst, PRIJS_INFO, DF_ADRES, DF_TERUG_URL };", ctx);
const D = ctx.__D;
const prijzen = (o = {}) => Object.assign(Object.fromEntries(Object.entries(D.PRIJS_INFO).map(([k, v]) => [k, v.waarde])), o);
const huis = (o = {}) => Object.assign({
  zone: "centre", setpoint: 19, awaySetpoint: 8, volume: 250, woonoppervlak: 100, ach: 0.5, ventType: "natural", hrvEta: 0.75, wallA: 120, wallU: 0.5, roofA: 100, roofU: 0.25,
  floorA: 100, floorU: 0.35, winA: 20, winU: 1.6, presentDaysWinter: 200, presentDaysSummer: 145, mainScop: 3.2, mainEta: 0.85, auxSharePreset: "25", auxShareCustom: 25, auxScop: 3.2, auxEta: 0.85,
  persons: 2, showersPerPerson: 1, litersPer: 56, dhwScop: 2.5, dhwEta: 0.9, pvSelfUse: 60, pvExportTariff: 0.011, acOn: false, seer: 4, appls: [], evKmWeek: 0, evKwh100: 18, evLoss: 10,
  poolVol: 30, poolTargetT: 27, poolSeason: 5, poolHeatType: "none", poolHpScop: 4, poolPumpW: 450, poolPumpH: 8, poolCover: "true", poolWind: 1,
  mainType: "fioul", auxType: "none", dhwType: "elec", pvKwp: 0, pvExportMode: "nvt", poolHas: false, userPrices: prijzen() }, o);
const ids = (p) => JSON.parse(JSON.stringify(p.waarden.map((w) => w.id)));
const FIOUL = "p.fr.energie.prijs_fioul", ELEC = "p.fr.energie.prijs_elektriciteit_trve";

test("stookolie en stroom gaan mee met id, waarde en datum uit Peil", () => {
  const p = D.dfPeil(huis(), null, kopie);
  assert.deepEqual(ids(p), [ELEC, FIOUL]);
  const reg = kopie.parameters.find((x) => x.id === FIOUL);
  const { per_jaar, ...rest } = p.waarden[1];
  assert.deepEqual(rest, { id: FIOUL, waarde: reg.waarde, datum: reg.verificatiedatum });
  assert.ok(per_jaar > 100 && per_jaar < 5000, `liter per jaar ${per_jaar}`);
  assert.equal(p.stand, kopie.stand);
});
test("een zelf ingevulde prijs gaat niet als Peil-waarde mee", () => {
  assert.deepEqual(ids(D.dfPeil(huis({ userPrices: prijzen({ fioul: 1.4 }) }), null, kopie)), [ELEC]);
  assert.deepEqual(ids(D.dfPeil(huis({ userPrices: prijzen({ fioul: 1.4, elec: 0.25 }) }), null, kopie)), []);
});
test("alleen gebruikte energiedragers; pellets met de registerwaarde per kWh; een raming (hout) niet", () => {
  const p = D.dfPeil(huis({ mainType: "pellet", auxType: "wood" }), null, kopie);
  assert.deepEqual(ids(p), [ELEC, "p.fr.energie.prijs_pellets"]);
  assert.equal(p.waarden[1].waarde, 0.0863);
  assert.ok(ids(D.dfPeil(huis({ poolHas: true, poolHeatType: "gas" }), null, kopie)).includes("p.fr.energie.prijs_gas_prix_repere"));
});
test("teruglevering alleen bij verkoop van het overschot, DPE-factor alleen als Peil dezelfde waarde heeft", () => {
  assert.ok(ids(D.dfPeil(huis({ pvKwp: 3, pvExportMode: "vente" }), null, kopie)).includes("p.fr.elec.tarief_teruglevering_surplus"));
  assert.ok(ids(D.dfPeil(huis(), { details: { pefElec: 1.9 } }, kopie)).includes("p.fr.dpe.primaire_energiefactor_elektriciteit"));
  assert.ok(!ids(D.dfPeil(huis(), { details: { pefElec: 1.7 } }, kopie)).includes("p.fr.dpe.primaire_energiefactor_elektriciteit"));
  assert.equal(typeof dpe.computeDPE, "function");
});
test("zonder Peil-kopie kan het rapport nog steeds worden bewaard", () => {
  const v = D.dfVerzoek({ titel: "T", inhoud: "I" }, huis(), null, null, new Date("2026-12-17T12:00:00Z"));
  assert.equal(v.metadata.peil, undefined);
  assert.equal(v.metadata.bron, "EnergiePortaal");
});
test("versturen: www-adres, rapport alleen in het verzoek, alleen het id in het webadres; elke fout is een uitzondering", async () => {
  const v = D.dfVerzoek({ titel: "GEHEIM-T", inhoud: "GEHEIM-I" }, huis(), null, kopie, new Date());
  let gezien;
  const adres = await D.dfVerstuur(v, async (u, o) => { gezien = { u, o }; return { ok: true, json: async () => ({ id: "abc-1" }) }; });
  assert.equal(gezien.u, "https://www.dossierfrankrijk.nl/api/pending");
  assert.ok(gezien.o.body.includes("GEHEIM-I"));
  assert.equal(adres, "https://www.dossierfrankrijk.nl/importeer?id=abc-1");
  await assert.rejects(D.dfVerstuur(v, async () => { throw new TypeError("Failed to fetch"); }));
  await assert.rejects(D.dfVerstuur(v, async () => ({ ok: false, status: 500 })));
  await assert.rejects(D.dfVerstuur(v, async () => ({ ok: true, json: async () => ({}) })));
});
test("nergens in de tool gaat rapportinhoud nog in een webadres", () => {
  for (const f of ["app.js", "dossier.js", "index.html"]) assert.doesNotMatch(lees(f), /[?&](inhoud|titel)=|\/nieuw\?/, f);
});
test("bestand: leesbare tekst zonder opmaaktekens", () => {
  const t = D.dfTekst({ inhoud: "# Energierapport\n\n| Post | Bedrag |\n|---|---|\n| Verwarming | **€ 10** |\n\n> let op" });
  assert.equal(t, "Energierapport\r\n\r\nPost  |  Bedrag\r\nVerwarming  |  € 10\r\n\r\nlet op");
});

// De hele pagina: klikken op Opslaan, met een nagebootst antwoord.
async function pagina(antwoord) {
  const { JSDOM } = createRequire(import.meta.url)("jsdom");
  const dom = new JSDOM(lees("index.html").replace(/<script[^>]*src=[^>]*><\/script>/g, ""), { runScripts: "outside-only", url: "https://energieportaal-pbuv.vercel.app/", pretendToBeVisual: true });
  const w = dom.window, gezien = { posts: [], geopend: [] };
  w.fetch = async (u, o) => {
    if (u === "/peil/waarden.json") return { ok: true, json: async () => kopie };
    if (o && o.method === "POST" && String(u).includes("dossierfrankrijk")) { gezien.posts.push({ u, body: JSON.parse(o.body) }); return antwoord(); }
    throw new TypeError("geen netwerk");
  };
  w.open = (u) => { gezien.geopend.push(u); return null; };
  w.scrollTo = () => {};
  const namen = [...lees("index.html").matchAll(/<script src="([^"]+)"/g)].map((m) => m[1]).filter((n) => !/^https?:/.test(n));
  w.eval(namen.map(lees).join("\n;\n"));
  w.document.dispatchEvent(new w.Event("DOMContentLoaded"));
  w.document.getElementById("mainType").value = "fioul";
  w.computeAndRender();
  await w.saveToDF();
  return { w, gezien, vak: w.document.getElementById("dfMelding") };
}
test("pagina: opslaan stuurt het rapport met de stookolieprijs en opent alleen het id", async () => {
  const { w, gezien, vak } = await pagina(() => ({ ok: true, json: async () => ({ id: "abc-1" }) }));
  assert.equal(gezien.posts.length, 1);
  assert.match(gezien.posts[0].body.inhoud, /Gebruikte prijzen[\s\S]*Stookolie/);
  assert.ok(gezien.posts[0].body.metadata.peil.waarden.some((x) => x.id === FIOUL));
  assert.deepEqual(gezien.geopend, ["https://www.dossierfrankrijk.nl/importeer?id=abc-1"]);
  assert.equal(vak.hidden, false);
  w.close();
});
test("pagina: mislukt opslaan opent niets en biedt pdf en bestand aan", async () => {
  const { w, gezien, vak } = await pagina(() => { throw new TypeError("Failed to fetch"); });
  assert.deepEqual(gezien.geopend, []);
  assert.deepEqual([...vak.querySelectorAll("button")].map((b) => b.textContent), ["Bewaar als pdf", "Bewaar als bestand"]);
  assert.equal(w.document.getElementById("dfSaveBtn").disabled, false);
  w.close();
});
