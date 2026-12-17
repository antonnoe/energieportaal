// dossier.js: het rapport bewaren in DossierFrankrijk, met de Peil-waarden waarmee is gerekend.
// Formaat: docs/koppelvlak-dossierfrankrijk.md in de repo dossierfrankrijk. Het rapport gaat alleen in het verzoek mee,
// nooit in een webadres. Lukt het niet, dan kan de gebruiker het als pdf of als bestand bewaren.
// Altijd het adres met www: zonder www stuurt DossierFrankrijk door, en een browser weigert dat bij een preflight.
var DF_ADRES = 'https://www.dossierfrankrijk.nl';
// De tool staat voor lezers op Infofrankrijk; "Reken opnieuw" in het dossier opent deze pagina.
var DF_TERUG_URL = 'https://infofrankrijk.com/energieportaal-bereken-de-energieprestatie-van-uw-franse-woning/';

// De energiedragers die in deze berekening meetellen. Elektriciteit telt altijd mee.
function dfDragers(s) {
  var uit = ['elec'];
  function voeg(lijst, sleutel) {
    var d = lijst.find(function (x) { return x.key === sleutel; });
    if (d && d.priceKey && uit.indexOf(d.priceKey) < 0) uit.push(d.priceKey);
  }
  voeg(HEAT_MAIN_DEF, s.mainType);
  voeg(HEAT_AUX_DEF, s.auxType);
  voeg(DHW_TYPES_DEF, s.dhwType);
  if (s.poolHas) voeg(POOL_HEAT_DEF, s.poolHeatType);
  return uit;
}

// Wat een euro verschil in de Peil-prijs per jaar uitmaakt, dus het jaarverbruik in de eenheid van Peil. Gemeten door de
// rekenmotor met een hogere en een lagere prijs te laten rekenen; niet precies evenredig, dan geen getal.
function dfPerJaar(s, k, prijs, peilWaarde) {
  function totaal(f) {
    var u = Object.assign({}, s.userPrices); u[k] = prijs * f;
    return computeResults(Object.assign({}, s, { userPrices: u })).totalCost;
  }
  var midden = totaal(1), op = totaal(1.2) - midden, neer = midden - totaal(0.8);
  if (!(op > 0) || Math.abs(op - neer) > 0.01) return null;
  return Math.round(op / (0.2 * peilWaarde) * 100) / 100;
}

// De Peil-waarden (id, waarde, datum) waarmee echt is gerekend. Een prijs die de gebruiker zelf invulde is geen Peil-waarde
// en gaat niet mee. De waarde is die uit het register (pellets en propaan daar per kWh, in de tool per kg of liter).
// Alleen vastgestelde enkelvoudige waarden: rekentabellen en ramingen gaan niet mee.
// live: de actuele Peil-prijzen uit /api/prices, per energiedrager { tool, peil: { id, waarde, datum } }.
function dfPeil(s, dpe, kopie, live) {
  if (!kopie || !Array.isArray(kopie.parameters)) return null;
  live = live || {};
  var waarden = [];
  function voeg(id) {
    var p = kopie.parameters.find(function (x) { return x.id === id; });
    if (p && !p.status && typeof p.waarde === 'number') waarden.push({ id: p.id, waarde: p.waarde, datum: p.verificatiedatum });
    return p;
  }
  dfDragers(s).forEach(function (k) {
    var gebruikt = s.userPrices ? s.userPrices[k] : null, l = live[k], n = waarden.length;
    if (typeof gebruikt !== 'number') return;
    if (l && Math.abs(gebruikt - l.tool) < 1e-9) waarden.push({ id: l.peil.id, waarde: l.peil.waarde, datum: l.peil.datum });
    else if (!l && Math.abs(gebruikt - PRIJS_INFO[k].waarde) < 1e-9) voeg(PRIJS_INFO[k].peilId);
    if (waarden.length > n) { var j = dfPerJaar(s, k, gebruikt, waarden[n].waarde); if (j) waarden[n].per_jaar = j; }
  });
  if (s.pvKwp > 0 && s.pvExportMode === 'vente') voeg('p.fr.elec.tarief_teruglevering_surplus');
  var f = kopie.parameters.find(function (x) { return x.id === 'p.fr.dpe.primaire_energiefactor_elektriciteit'; });
  if (dpe && f && dpe.details.pefElec === f.waarde) voeg(f.id);
  return { stand: kopie.stand, waarden: waarden };
}

function dfVerzoek(rapport, s, dpe, kopie, nu, live) {
  var metadata = { bron: 'EnergiePortaal', terug_url: DF_TERUG_URL };
  var peil = dfPeil(s, dpe, kopie, live);
  if (peil) metadata.peil = peil;
  return { titel: rapport.titel, inhoud: rapport.inhoud, sourceGeneratedAt: nu.toISOString(), promptPath: 'wonen.energieportaal', metadata: metadata };
}

// Het rapport als leesbare platte tekst, voor "Bewaar als bestand".
function dfTekst(rapport) {
  return rapport.inhoud.split('\n')
    .filter(function (r) { return !/^\|[\s|:-]*\|$/.test(r); })
    .map(function (r) {
      if (/^\|.*\|$/.test(r)) r = r.slice(1, -1).split('|').map(function (c) { return c.trim(); }).join('  |  ');
      return r.replace(/^#+\s*/, '').replace(/^>\s*/, '').replace(/\*\*(.+?)\*\*/g, '$1').replace(/^\*(.+)\*$/, '$1');
    }).join('\r\n').replace(/(\r\n){3,}/g, '\r\n\r\n');
}

// Verstuurt het rapport en geeft het adres waar de gebruiker het bewaart. Elke fout is een uitzondering.
async function dfVerstuur(verzoek, haal) {
  var stop = new AbortController();
  var klok = setTimeout(function () { stop.abort(); }, 15000);
  try {
    var res = await haal(DF_ADRES + '/api/pending', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(verzoek), signal: stop.signal });
    if (!res.ok) throw new Error('HTTP ' + res.status);
    var data = await res.json();
    if (!data || !data.id) throw new Error('geen id');
    return DF_ADRES + '/importeer?id=' + encodeURIComponent(data.id);
  } finally { clearTimeout(klok); }
}

window.saveToDF = async function () {
  var s = window._lastState, r = window._lastResult;
  if (!s || !r) { alert('Bereken eerst het resultaat.'); return; }
  var knop = document.getElementById('dfSaveBtn'), vak = document.getElementById('dfMelding');
  var rapport = window.dfRapport(s, r), dpe = null;
  try { dpe = window.computeDPE(s); } catch (e) { /* dan zonder DPE-factor */ }
  knop.textContent = 'Opslaan...'; knop.disabled = true; vak.hidden = true;
  try {
    var kopie = null;
    try { var k = await fetch('/peil/waarden.json'); if (k.ok) kopie = await k.json(); } catch (e) { /* dan zonder Peil-waarden */ }
    var adres = await dfVerstuur(dfVerzoek(rapport, s, dpe, kopie, new Date(), window._peilPrijzen), function (u, o) { return fetch(u, o); });
    vak.className = 'df-melding';
    vak.innerHTML = '<p><strong>Je rapport staat klaar.</strong> Open je dossier om het te bewaren. Dat kan tot 24 uur na nu.</p><div class="df-knoppen"><a class="btn-primary" target="_blank" rel="noopener">Open mijn dossier</a></div>';
    vak.querySelector('a').href = adres;
    window.open(adres, '_blank', 'noopener');
  } catch (e) {
    vak.className = 'df-melding df-melding-fout';
    vak.innerHTML = '<p><strong>Opslaan in je dossier lukt nu niet.</strong> Bewaar je rapport hier als pdf of als bestand, of probeer het later nog eens.</p><div class="df-knoppen"><button type="button" class="btn-primary">Bewaar als pdf</button><button type="button" class="btn-secondary">Bewaar als bestand</button></div>';
    var b = vak.querySelectorAll('button');
    b[0].onclick = function () { window.generatePDF(); };
    b[1].onclick = function () {
      var a = document.createElement('a');
      a.href = URL.createObjectURL(new Blob(['\ufeff' + dfTekst(rapport)], { type: 'text/plain;charset=utf-8' }));
      a.download = 'energierapport-' + new Date().toISOString().slice(0, 10) + '.txt';
      document.body.appendChild(a); a.click(); a.remove();
      setTimeout(function () { URL.revokeObjectURL(a.href); }, 10000);
    };
  }
  vak.hidden = false;
  knop.textContent = 'Opslaan in DossierFrankrijk \u2192'; knop.disabled = false;
};
