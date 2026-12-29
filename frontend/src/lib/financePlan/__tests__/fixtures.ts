// @ts-nocheck – Test data and evaluation, shared with the script that computed the reference values
// from the original Finanzplan.html (FinanzplanCloude, December 2026).
// Shared by the golden generator (original code) and, as a copy, by the Vitest suite (TS port).
export const FIXED_NOW = Date.UTC(2026, 11, 15, 12, 0, 0); // December 15, 2026

const r2 = (v) => (v === null || v === undefined || !isFinite(v) ? v : Math.round(v * 100) / 100);

export const DATASET_FULL = {
  app: 'Finanzplan', version: 1, geaendert: '2026-12-15T10:00:00.000Z', aktivesSzenario: 'sz1',
  personen: ['Anna', 'Ben'],
  szenarien: [
    {
      id: 'sz1', name: 'Basis', farbe: 0,
      grund: { startkapital: 8000, startmonat: '2027-01', jahre: 30, bisLebensende: true, pauschal: 50, pauschalSteigerung: 1, rendite: 3, inflation: 2.5, istAnpassen: true },
      posten: [
        { id: 'g1', art: 'einnahme', name: 'Gehalt 1', betrag: 2600, rhythmus: 1, start: '2027-01', ende: null, steigerung: 2, wieInflation: false, kategorie: 'Gehalt', konto: '', person: '1', notiz: '', aktiv: true },
        { id: 'g2', art: 'einnahme', name: 'Gehalt 2', betrag: 3100, rhythmus: 1, start: '2027-01', ende: null, steigerung: 0, wieInflation: true, kategorie: 'Gehalt', konto: '', person: '2', notiz: '', aktiv: true },
        { id: 'w1', art: 'ausgabe', name: 'Warmmiete', betrag: 1400, rhythmus: 1, start: '2027-01', ende: null, steigerung: 2.5, wieInflation: false, kategorie: 'Wohnen', konto: 'Fixkostenkonto', person: '', notiz: '', aktiv: true },
        { id: 'h1', art: 'ausgabe', name: 'Haushalt', betrag: 900, rhythmus: 1, start: '2027-01', ende: null, steigerung: 0, wieInflation: true, kategorie: 'Lebensmittel', konto: 'Haushaltskonto', person: '', notiz: '', aktiv: true },
        { id: 'p1', art: 'ausgabe', name: 'Hobby Anna', betrag: 120, rhythmus: 1, start: '2027-01', ende: null, steigerung: 0, wieInflation: false, kategorie: 'Freizeit', konto: 'Eigenes Konto', person: '1', notiz: '', aktiv: true },
        { id: 't1', art: 'ausgabe', name: 'Urlaub', betrag: 250, rhythmus: 1, start: '2027-01', ende: null, steigerung: 0, wieInflation: false, kategorie: 'Urlaub', konto: 'Rücklagenkonto', person: '', notiz: '', aktiv: true },
        { id: 't2', art: 'ausgabe', name: 'Auto-Reparaturen', betrag: 600, rhythmus: 6, start: '2027-03', ende: '2035-12', steigerung: 3, wieInflation: false, kategorie: 'Mobilität', konto: 'Rücklagenkonto', person: '', notiz: '', aktiv: true },
        { id: 'v1', art: 'ausgabe', name: 'Versicherungen', betrag: 1300, rhythmus: 12, start: '2027-02', ende: null, steigerung: 0, wieInflation: true, kategorie: 'Versicherungen', konto: 'Fixkostenkonto', person: '', notiz: '', aktiv: true },
        { id: 'e1', art: 'ausgabe', name: 'Küche', betrag: 9000, rhythmus: 0, start: '2028-05', ende: null, steigerung: 0, wieInflation: false, kategorie: 'Anschaffungen', konto: 'Sparkonto', person: '', notiz: '', aktiv: true },
        { id: 'x1', art: 'einnahme', name: 'Erbe', betrag: 20000, rhythmus: 0, start: '2031-09', ende: null, steigerung: 0, wieInflation: false, kategorie: 'Sonstiges', konto: '', person: '', notiz: '', aktiv: true },
        { id: 'off', art: 'ausgabe', name: 'Abgeschaltet', betrag: 999, rhythmus: 1, start: '2027-01', ende: null, steigerung: 0, wieInflation: false, kategorie: '', konto: '', person: '', notiz: '', aktiv: false },
      ],
      etappen: [
        { id: 'z1', name: 'Notgroschen', betrag: 12000, monat: '2027-10', entnahme: false, notiz: '' },
        { id: 'z2', name: 'Auto', betrag: 25000, monat: '2030-06', entnahme: true, notiz: '' },
        { id: 'z3', name: 'Eigenheim', betrag: 90000, monat: '2036-01', entnahme: false, notiz: '' },
      ],
      monate: { '2027-04': { korrektur: -300, notiz: 'Zahnarzt' }, '2029-11': { korrektur: 750, notiz: '' } },
      rente: { alter: [65, 67], netto: [1450, 1700], ausgaben: 2600, rendite: 2, reserve: 15000 },
    },
    {
      id: 'sz2', name: 'Früher in Rente', farbe: 1,
      grund: { startkapital: 8000, startmonat: '2027-01', jahre: 12, bisLebensende: false, pauschal: 0, pauschalSteigerung: 0, rendite: 4, inflation: 2, istAnpassen: false },
      posten: [
        { id: 'g1', art: 'einnahme', name: 'Gehalt 1', betrag: 2600, rhythmus: 1, start: '2027-01', ende: null, steigerung: 2, wieInflation: false, kategorie: 'Gehalt', konto: '', person: '1', notiz: '', aktiv: true },
        { id: 'w1', art: 'ausgabe', name: 'Warmmiete', betrag: 1400, rhythmus: 1, start: '2027-01', ende: null, steigerung: 2.5, wieInflation: false, kategorie: 'Wohnen', konto: 'Fixkostenkonto', person: '', notiz: '', aktiv: true },
        { id: 't1', art: 'ausgabe', name: 'Urlaub', betrag: 200, rhythmus: 1, start: '2027-01', ende: null, steigerung: 0, wieInflation: false, kategorie: 'Urlaub', konto: 'Rücklagenkonto', person: '', notiz: '', aktiv: true },
      ],
      etappen: [{ id: 'z9', name: 'Polster', betrag: 30000, monat: '2032-12', entnahme: false, notiz: '' }],
      monate: {},
      rente: { alter: [61, 63], netto: [1200, 0], ausgaben: null, rendite: null, reserve: 0 },
    },
  ],
  ist: { '2027-03': 9100, '2027-08': 15500.5, '2028-01': '' },
  ruecklagen: { buchungen: [
    { id: 'b1', datum: '2027-07-12', betrag: 1800, von: 't1', nach: '', text: 'Urlaub Italien' },
    { id: 'b2', datum: '2027-02-01', betrag: 500, von: '', nach: 't2', text: 'Anfangsbestand' },
    { id: 'b3', datum: '2027-09-30', betrag: 300, von: 't1', nach: 't2', text: '' },
    { id: 'b4', datum: '2027-12-20', betrag: 400, von: 't2', nach: 'spar', text: 'Jahresausgleich' },
    { id: 'b5', datum: '2028-03-05', betrag: 1000, von: 'spar', nach: 't1', text: '' },
    { id: 'b6', datum: '2026-11-02', betrag: 200.555, von: 'weg', nach: '', text: 'Topf gibt es nicht mehr' },
  ] },
  rente: { personen: [{ geburt: '1980-05', bis: 88 }, { geburt: '1983-10', bis: 92 }] },
};

export const DATASET_MESSY = {
  aktivesSzenario: 'gibtsnicht',
  personen: ['Chris'],
  szenarien: [
    { id: 'a', name: '', farbe: 7, grund: { startkapital: '5000', startmonat: '2027-13', jahre: 200, rendite: 'x' },
      posten: [null, { id: 'p', art: 'einnahme', name: 'Alt', betrag: -300, rhythmus: 5, start: 'bad', notiz: 'Konto: Sparkonto. Rest der Notiz', person: 3 }, { name: 'Ohne Id', betrag: '12.5', aktiv: false }],
      etappen: [{ id: 'e', betrag: -1000, monat: '2030-02', entnahme: 1 }], monate: { '2027-02': { korrektur: '20', notiz: 5 }, 'xx': { korrektur: 1 } },
      rente: { alter: [30, 99], netto: [-5, '1000'], ausgaben: '', rendite: '1.5', reserve: -3 } },
    { id: 'b', name: 'Zwei', farbe: 7, grund: {}, posten: [], etappen: [] },
    { id: 'c', name: 'Drei' }, { id: 'd', name: 'Vier' }, { id: 'e5', name: 'Fünf, zu viel' },
  ],
  ist: { '2027-01': '100', '2027-02': null, 'bad': 5 },
  ruecklagen: { buchungen: [
    { id: 'ok', datum: '2027-02-30', betrag: 10.006, von: 'a1', nach: '' },
    { id: 'null', datum: '2027-02-01', betrag: 0, von: 'a1', nach: '' },
    { id: 'same', datum: '2027-02-01', betrag: 5, von: 'a1', nach: 'a1' },
    { id: 'sparout', datum: '2027-02-01', betrag: 5, von: 'spar', nach: '' },
    { id: 'baddate', datum: 'gestern', betrag: 5, von: '', nach: 'a1' },
  ] },
  rente: { personen: [{ geburt: '1970-02', bis: 200 }, {}] },
};

function rowsDigest(sim) {
  return {
    start: sim.start, n: sim.n, len: sim.rows.length, rM: sim.rM, rM2: sim.rM2, iM: sim.iM,
    saldo: sim.rows.map((r) => r2(r.saldo)),
    rows: sim.rows.filter((_, i) => i % 6 === 0 || i === sim.rows.length - 1).map((r) => [r.mi, r2(r.ein), r2(r.aus), r2(r.pausch), r2(r.korr), r2(r.umb), r2(r.entnahme), r2(r.zins), r2(r.vor), r2(r.saldo), r2(r.real), r.ist, r.ruhe ? 1 : 0, r.items.length, r.etappen.length]),
    cats: sim.rows.filter((_, i) => i % 37 === 0).map((r) => [Object.fromEntries(Object.entries(r.cats).map(([k, v]) => [k, r2(v)])), Object.fromEntries(Object.entries(r.catsIn).map(([k, v]) => [k, r2(v)]))]),
    items: sim.rows.filter((_, i) => i % 53 === 0).map((r) => r.items.map((it) => [/^[0-9a-z]{12,}$/.test(it.id) ? '<id>' : it.id, it.name, it.art, r2(it.betrag), it.r, it.auto ? 1 : 0])),
  };
}
function etDigest(list) {
  return list.map((x) => ({ nr: x.nr, name: x.e.name, t: x.t, kT: x.kT, ziel: r2(x.ziel), ausserhalb: x.ausserhalb, auto: x.auto, vorStart: !!x.vorStart, wert: r2(x.wert), ok: x.ok, puffer: r2(x.puffer), progress: r2(x.progress), reach: x.reach, reachIdx: x.reachIdx, diff: x.diff, luecke: r2(x.luecke), extra: r2(x.extra), extraAb: x.extraAb, extraMonate: x.extraMonate }));
}
function renteDigest(R) {
  if (!R) return null;
  if (R.leer) return { leer: true };
  return { kS: R.kS, kB: R.kB, kE: R.kE, beginnMi: R.beginnMi, vorMi: R.vorMi, endeMi: R.endeMi, bedarf: r2(R.bedarf), bedarfHeute: r2(R.bedarfHeute), prognose: r2(R.prognose), ok: R.ok, puffer: r2(R.puffer), knapp: R.knapp, knappMi: R.knappMi, endKapital: r2(R.endKapital), endHeute: r2(R.endHeute),
    needLen: R.need.length, need: [0, 1, 50, R.need.length - 1].filter((i) => i < R.need.length).map((i) => r2(R.need[i])),
    jahre: R.jahre ? [R.jahre.length, ...R.jahre.filter((_, i) => i < 2 || i === R.jahre.length - 1).map((J) => [J.y, J.n, r2(J.ab), r2(J.abHeute), r2(J.rente), r2(J.ue), r2(J.zins), r2(J.end), J.last, J.knapp])] : null,
    erstes: R.erstes ? { m: R.erstes.m, ab: r2(R.erstes.ab), abHeute: r2(R.erstes.abHeute), ein: r2(R.erstes.ein), rente: r2(R.erstes.rente), ausKapital: r2(R.erstes.ausKapital), posten: R.erstes.posten.map((p) => [p.name, r2(p.mtl), r2(p.heute)]) } : null };
}
function rlDigest(R, api) {
  const toepfe = [...R.toepfe.values()].map((t) => [t.id, t.name, t.plan, r2(t.bal[t.bal.length - 1]), r2(t.bal[Math.min(14, t.bal.length - 1)])]);
  const years = [2026, 2027, 2028, 2031].map((y) => { const J = api.rlJahr(R, y); return { y, ges: Object.fromEntries(Object.entries(J.ges).map(([k, v]) => [k, r2(v)])), min: J.min && { v: r2(J.min.v), mi: J.min.mi }, buch: J.buch.map((b) => b.id), toepfe: J.toepfe.map((x) => [x.t.id, r2(x.uebertrag), r2(x.rate), r2(x.ein), r2(x.aus), r2(x.umbIn), r2(x.umbOut), r2(x.ende), r2(x.jetzt), r2(x.rateRest), r2(x.letzteRate), x.aktiv]) }; });
  return { first: R.first, last: R.last, N: R.N, toepfe, total: [0, 1, 12, 13, R.N - 1].map((k) => r2(R.total[k])), spar: [...R.spar].map(r2).filter((v) => v !== 0), years };
}

export function fixtureCases(api) {
  const out = {};
  // Sample data (random IDs, therefore only values)
  const bsp = api.normalize(api.beispielDaten());
  api.setApp(bsp);
  const bspSz = bsp.szenarien[0];
  const bspSim = api.simulate(bspSz, bsp.ist, bsp.ruecklagen.buchungen, bsp.rente);
  out.beispiel = { grund: bspSz.grund, posten: bspSz.posten.map((p) => [p.name, p.betrag, p.rhythmus, p.start, p.ende, p.steigerung]), sim: rowsDigest(bspSim), etappen: etDigest(api.evalEtappen(bspSim)) };

  // Complete data set, both scenarios
  const full = api.normalize(JSON.parse(JSON.stringify(DATASET_FULL)));
  api.setApp(full);
  out.full = {};
  for (const sz of full.szenarien) {
    full.aktivesSzenario = sz.id;
    const personName = (w) => (full.personen && full.personen[+w - 1]) || `Person ${w}`;
    const sim = api.simulate(sz, full.ist, full.ruecklagen.buchungen, full.rente, { personName });
    const R = api.renteRechnen(sim);
    let auto = null, frueh = null;
    if (R && !R.leer) { frueh = api.renteFruehestens(sz, sim, full); auto = api.renteEtappe(R); }
    const rl = api.ruecklagenRechnen(sim, full.ruecklagen.buchungen, full);
    out.full[sz.id] = { sim: rowsDigest(sim), rente: renteDigest(R), kurz: renteDigest(api.renteRechnen(sim, true)), frueh, auto: auto && { name: auto.name, betrag: r2(auto.betrag), monat: auto.monat }, etappen: etDigest(api.evalEtappen(sim, auto)), rl: rlDigest(rl, api) };
  }
  out.normalizeFull = full;
  // IDs that are newly created during normalization are random: only record that there is a new one
  const known = new Set();
  JSON.stringify(DATASET_MESSY, (k, v) => { if (k === 'id' || k === 'aktivesSzenario') known.add(v); return v; });
  out.normalizeMessy = JSON.parse(JSON.stringify(api.normalize(JSON.parse(JSON.stringify(DATASET_MESSY))), (k, v) => ((k === 'id' || k === 'aktivesSzenario') && !known.has(v) ? '<neu>' : v)));

  // Formatting and inputs
  const nums = [0, 0.4, -0.4, 0.5, 1234.5, -1234.5, 1e7, -0.004, NaN, null];
  out.format = {
    eur: nums.map((v) => api.eur(v)), eurSign: nums.map((v) => api.eur(v, { sign: true })), eurC: nums.map((v) => api.eurC(v)), eurCSign: nums.map((v) => api.eurC(v, { sign: true })),
    pct: [0, 2.5, -1.25, 12.345].map((v) => api.pct(v)), axis: [0, 999, 1000, 15300, -2500000, 1e6].map((v) => api.axisEur(v)),
    parseNum: ['1.234,56', '1234.56', '1,5', '1.250', '1.250.000', '12.5', '−300', '– 4,2 €', '3 %', '', '-', null, 'abc', '1,2,3', "1'000", '0,5'].map((s) => api.parseNum(s)),
    fmtInput: [null, '', 0, 1234.5, '12.345'].map((v) => api.fmtInput(v)),
    ticks: [[0, 100], [-50, 1234], [5, 5], [0, 1e6], [-3.2, 0.7]].map(([a, b]) => api.niceTicks(a, b)),
    months: [api.monthLong(24323), api.monthShort(24323), api.idxToYm(24323), api.ymToIdx('2026-12'), api.nowIdx()],
  };
  return out;
}
