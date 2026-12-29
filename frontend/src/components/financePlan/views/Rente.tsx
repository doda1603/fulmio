import { plural, t } from '@lingui/core/macro';
import { Trans } from '@lingui/react/macro';
import { Fragment } from 'react';
import { eur, fmtInput, fmtSatz, monthLong, monthShort, nowIdx, parseNum, pctSatz, sum, yearOf } from '$lib/financePlan/format';
import { alterOhneAbschlag45, regelalter } from '$lib/financePlan/gesetzlicheRente';
import { RENTE_BIS, defaultRente } from '$lib/financePlan/model';
import type { RenteErgebnis, RentePlanPerson } from '$lib/financePlan/simulate';
import { istLeer } from '$lib/financePlan/sitzung';
import { RenteDiagramm } from '../diagramme/Rente';
import { Affix, Eingabe, MonatWahl, zahl } from '../felder';
import { Haken, Segmente } from '../Panel';
import { Rosette } from '../Rosette';
import { szColor, type FpUi } from '../ui';
import { Zeichen } from '../Zeichen';
import { bandRente } from './bandText';
import { HeutigTag } from './HeutigTag';
import { KlappKopf } from './KlappKopf';
import { Quellen } from './Quellen';
import { alterIm, altersMonate, gesetzlichKurz, gesetzlichSatz, letzterMonat, mehrSatz, mitAlter, renteAbText } from './renteText';
import { Zahlfeld } from './Zahlfeld';
import { Ziel } from './Ziel';

const range = (from: number, to: number) => Array.from({ length: to - from + 1 }, (_, i) => from + i);
const ALTER = range(40, 80);
const BIS = range(65, 110);

/** Amounts in retirement are never negative */
const betrag = (text: string) => Math.max(0, zahl(text));
/** An empty field instead of a 0 */
const ohneNull = (v: number) => (v ? fmtInput(v) : '');

/** Details per person (panel on the left) */
function angaben(ui: FpUi) {
	const { App } = ui;
	const sz = ui.S(), g = sz.grund, r = sz.rente || defaultRente();
	const rg = App.data!.rente, rp = App.sim!.rp, Rx = App.rente;
	const ny = yearOf(nowIdx());
	const personen = ([1, 2] as const).map((w) => {
		const pg = (rg && rg.personen[w - 1]) || { geburt: null, bis: RENTE_BIS };
		const x = rp ? rp.byW[String(w)] : undefined;
		const jahr = pg.geburt ? +pg.geburt.slice(0, 4) : null;
		return {
			w,
			name: ui.personName(w),
			pg,
			x,
			// statutory pension: standard retirement age and age without deductions with 45 years, by year of birth
			gesetzlich: !!r.gesetzlich?.[w - 1],
			erreicht: r.erreicht?.[w - 1] || 0,
			lang45: !!r.lang45?.[w - 1],
			regel: jahr === null ? '67' : altersMonate(regelalter(jahr)),
			frei45: jahr === null ? '65' : altersMonate(alterOhneAbschlag45(jahr)),
			satz: x ? gesetzlichSatz(x) : null,
		};
	});
	const leer = !!Rx && istLeer(Rx);
	return { sz, g, r, rg, ny, personen, eigen: r.ausgaben !== null, gesetzlich: personen.some((p) => p.gesetzlich), zu: App.zu.rente ?? (!!Rx && !leer), leer };
}

type Angaben = ReturnType<typeof angaben>;

/** Result once a retirement has been calculated */
function ergebnis(ui: FpUi, a: Angaben) {
	const { App } = ui, Rx = App.rente;
	if (!Rx || istLeer(Rx)) return null;
	// With "In heutigem Geld", R is already converted; `konto` is what will then really be in the account
	const konto = Rx, R = ui.zeigRente(konto, App.sim!) as RenteErgebnis, heutig = !!ui.anzeige()?.heutig;
	const rp = R.rp, e1 = R.erstes!, f = R.frueh, name = ui.personName;
	const dabei = rp.pers.filter((x) => x.ab <= x.ende);
	const luecke = dabei.some((x) => x.renteAb > x.ab); // statutory pension only from 63
	const wer = dabei.map((x) => (x.ab === R.beginnMi ? mitAlter(name(x.w), x.alter) : t`${name(x.w)} ab ${monthShort(x.ab)} mit ${x.alter}`) + renteAbText(x)).join(luecke ? '; ' : ', ');

	let fSub = '', fVal = '–', fCls = '';
	if (f && 'nie' in f) {
		fSub = t`nicht vor dem Lebensende`;
		fCls = 'warn';
	} else if (f) {
		fVal = monthShort(f.mi);
		fSub = f.sofort ? t`schon jetzt möglich` : f.pers.map((p) => mitAlter(name(p.w), altersMonate(p.monate)) + renteAbText(p)).join(', ');
		fCls = f.d <= 0 ? 'good' : '';
	}

	// expenses in the first year of the pension
	const top = e1.posten.slice(0, 14), rest = e1.posten.slice(14);
	if (rest.length) top.push({ name: t`${rest.length} weitere`, mtl: sum(rest, (x) => x.mtl), heute: sum(rest, (x) => x.heute) });
	return { R, konto, heutig, rp, e1, wer, luecke, fSub, fVal, fCls, top, col: szColor(a.sz), band: bandRente(App.band, R, name) };
}

type Ergebnis = NonNullable<ReturnType<typeof ergebnis>>;

/** The sentence below the verdict: what is needed, what there is according to the plan and what else helps */
function Urteil({ ui, a, e }: { ui: FpUi; a: Angaben; e: Ergebnis }) {
	const { R, konto, heutig } = e;
	const etappe = ui.App.etappen.find((x) => x.auto);
	const ende = monthLong(R.endeMi), bedarf = eur(R.bedarf);
	const inGeld = heutig ? t`in heutigem Geld, auf dem Konto sind das dann ${eur(konto.bedarf)}` : t`in heutigem Geld ${eur(R.bedarfHeute)}`;
	return (
		<p className="hero-sub">
			{R.istMi === null && R.kB < 0 ? (
				<Trans>
					Laut Plan seid ihr schon im Ruhestand. Damit das Geld bis {ende} reicht, braucht ihr zu Beginn <b>{bedarf}</b>.
				</Trans>
			) : (
				<Bedarf e={e} depot={!!a.sz.depot} zusatz={heutig ? ` ${inGeld}` : R.bedarfHeute < R.bedarf - 1 ? `, ${inGeld}` : ''} />
			)}{' '}
			<Vergleich R={R} />
			{!R.ok && etappe?.extra ? <> {mehrSatz(etappe, false)}</> : null}
			{!R.ok && R.knappMi !== null && <> {t`Ohne Änderung reicht es nur bis ${letzterMonat(e.rp, R.knappMi, ui.personName)}.`}</>}
		</p>
	);
}

/** What is needed and when. Already retired, with an actual balance: the verdict applies from the latest one */
function Bedarf({ e: { R }, depot, zusatz }: { e: Ergebnis; depot: boolean; zusatz: string }) {
	const ende = monthLong(R.endeMi), bedarf = eur(R.bedarf), monat = monthLong(R.istMi ?? R.vorMi);
	if (R.istMi !== null)
		return depot ? (
			<Trans>
				Damit euer Geld bis {ende} reicht, braucht ihr beim Ist-Stand von Ende {monat} noch <b>{bedarf}</b> auf Sparkonto und Depot zusammen{zusatz}.
			</Trans>
		) : (
			<Trans>
				Damit euer Geld bis {ende} reicht, braucht ihr beim Ist-Stand von Ende {monat} noch <b>{bedarf}</b> auf dem Sparkonto{zusatz}.
			</Trans>
		);
	return depot ? (
		<Trans>
			Damit euer Geld bis {ende} reicht, braucht ihr Ende {monat} <b>{bedarf}</b> auf Sparkonto und Depot zusammen{zusatz}.
		</Trans>
	) : (
		<Trans>
			Damit euer Geld bis {ende} reicht, braucht ihr Ende {monat} <b>{bedarf}</b> auf dem Sparkonto{zusatz}.
		</Trans>
	);
}

/** What there is, and by how much it is enough or not */
function Vergleich({ R }: { R: RenteErgebnis }) {
	const stand = eur(R.prognose), puffer = eur(R.puffer), luecke = eur(-R.puffer);
	if (R.istMi !== null)
		return R.ok ? (
			<Trans>
				Ihr habt <b>{stand}</b>, also <b>{puffer}</b> Puffer.
			</Trans>
		) : (
			<Trans>
				Ihr habt <b>{stand}</b>, es fehlen <b>{luecke}</b>.
			</Trans>
		);
	return R.ok ? (
		<Trans>
			Die Prognose sagt <b>{stand}</b>, also <b>{puffer}</b> Puffer.
		</Trans>
	) : (
		<Trans>
			Die Prognose sagt <b>{stand}</b>, es fehlen <b>{luecke}</b>.
		</Trans>
	);
}

/** Expenses and income in the first year of the pension as a sentence */
function Rentenjahr({ e }: { e: Ergebnis }) {
	const { e1, konto } = e;
	const ausgaben = eur(e1.ab), umgerechnet = eur(e.heutig ? konto.erstes!.ab : e1.abHeute), kapital = eur(e1.ausKapital);
	return (
		<p className="muted r-satz">
			{e.heutig ? (
				<Trans>
					Im ersten Rentenjahr gebt ihr im Monat etwa <b>{ausgaben}</b> aus, auf dem Konto sind das dann <b>{umgerechnet}</b>.
				</Trans>
			) : (
				<Trans>
					Im ersten Rentenjahr gebt ihr im Monat etwa <b>{ausgaben}</b> aus, in heutigem Geld <b>{umgerechnet}</b>.
				</Trans>
			)}{' '}
			<Einnahmen e1={e1} />{' '}
			{e1.ausKapital >= 1 ? (
				<Trans>
					Aus eurem Kapital kommen <b>{kapital}</b> pro Monat dazu.
				</Trans>
			) : (
				t`Das Kapital müsst ihr dafür nicht angreifen.`
			)}
		</p>
	);
}

function Einnahmen({ e1 }: { e1: Ergebnis['e1'] }) {
	const ein = eur(e1.ein), rente = eur(e1.rente);
	if (e1.ein < 1) return t`Einnahmen habt ihr dann keine.`;
	if (e1.rente < 1)
		return (
			<Trans>
				Dem stehen <b>{ein}</b> Einnahmen gegenüber.
			</Trans>
		);
	return e1.rente < e1.ein - 1 ? (
		<Trans>
			Dem stehen <b>{ein}</b> Einnahmen gegenüber, davon <b>{rente}</b> Rente.
		</Trans>
	) : (
		<Trans>
			Dem stehen <b>{ein}</b> Einnahmen gegenüber aus der Rente.
		</Trans>
	);
}

/* Pension tab: details per person on the left, result, expenses and years on the right */
export function Rente({ ui }: { ui: FpUi }) {
	const a = angaben(ui);
	const e = ergebnis(ui, a);
	return (
		<div className="planung rente">
			<AngabenPanel ui={ui} a={a} />
			<div className="rente-main">
				{e ? (
					<>
						<Kopf ui={ui} a={a} e={e} />
						<Kennzahlen e={e} />
						<Quellen ui={ui} />
						<Ziel ui={ui} />
						<div className="grid-2">
							<AusgabenBlock ui={ui} e={e} />
							<Regeln a={a} />
						</div>
						<JahrFuerJahr ui={ui} e={e} />
					</>
				) : (
					<section className="hero rente-hero">
						<Rosette />
						<div className="rente-intro">
							<h1>{t`Wann könnt ihr in Rente gehen?`}</h1>
							<p className="lead">
								{t`Tragt unter „Eure Angaben“ eure Geburtsmonate ein, mit wie vielen Jahren ihr in Rente gehen wollt und wie alt ihr ungefähr werdet. Die App rechnet dann aus, wie viel Geld ihr zum Rentenbeginn braucht, damit es mit Rendite und Inflation bis zum Lebensende reicht. Der Ruhestand wird automatisch eine Zieletappe.`}
							</p>
							{a.leer && (
								<p className="status-gap">
									<Zeichen name="warn" />
									{t`Mit diesen Angaben beginnt die Rente erst nach dem geschätzten Lebensende. Prüft Rentenalter und Lebenserwartung.`}
								</p>
							)}
						</div>
					</section>
				)}
			</div>
		</div>
	);
}

function AngabenPanel({ ui, a }: { ui: FpUi; a: Angaben }) {
	const { tun } = ui;
	const { r, sz, g } = a;
	return (
		<aside className={`grund panel rente-panel ${a.zu ? 'zu' : ''}`} aria-label={t`Angaben zum Ruhestand`}>
			<KlappKopf ui={ui} name="rente" titel={t`Eure Angaben`} zu={a.zu} />
			<Kurzfassung a={a} />
			{a.personen.map((p) => (
				<PersonAngaben key={p.w} ui={ui} a={a} p={p} />
			))}
			<div className="field">
				<span className="field-label">{t`Ausgaben im Ruhestand`}</span>{' '}
				<Segmente
					label={t`Ausgaben im Ruhestand`}
					wahl={a.eigen ? 'eigen' : 'plan'}
					onWahl={(v) => tun.renteModus(v === 'eigen')}
					optionen={[
						{ v: 'plan', label: t`Wie in der Planung` },
						{ v: 'eigen', label: t`Eigener Betrag` },
					]}
				/>{' '}
				{a.eigen ? (
					<>
						<Affix einheit="€">
							<Eingabe
								className="input"
								inputMode="decimal"
								markieren
								wert={fmtInput(r.ausgaben)}
								onFertig={(text) => tun.renteWert('ausgaben', betrag(text))}
								aria-label={t`Ausgaben pro Monat im Ruhestand`}
							/>
						</Affix>{' '}
						<span className="hint">
							{t`Pro Monat in heutigem Geld. Steigt mit der Inflation (${pctSatz(g.inflation || 0)}) und ersetzt ab Rentenbeginn alle regelmäßigen Ausgaben aus der Planung.`}
							{(sz.kredite ?? []).some((k) => k.aktiv) && <> {t`Kreditraten laufen weiter.`}</>}
						</span>
					</>
				) : (
					<span className="hint">{t`Alle Ausgaben aus der Planung laufen mit ihren Steigerungen weiter.`}</span>
				)}
			</div>
			<div className="pair">
				<Zahlfeld
					label={sz.depot ? t`Rendite Depot im Ruhestand` : t`Rendite im Ruhestand`}
					einheit="%"
					wert={fmtSatz(r.rendite)}
					onFertig={(text) => tun.renteWert('rendite', parseNum(text))}
					platzhalter={fmtSatz(sz.depot ? sz.depot.rendite : g.rendite || 0)}
				/>{' '}
				<Zahlfeld label={t`Eiserne Reserve`} einheit="€" wert={ohneNull(r.reserve)} onFertig={(text) => tun.renteWert('reserve', betrag(text))} />
			</div>{' '}
			<span className="hint" style={{ marginTop: '-8px' }}>
				{sz.depot ? (
					<>
						{t`Rendite leer = wie bisher beim Depot (${pctSatz(sz.depot.rendite)}), das Sparkonto behält seinen Zins (${pctSatz(g.rendite || 0)}).`} {t`Inflation ${pctSatz(g.inflation || 0)} aus den Grundlagen.`}
					</>
				) : (
					t`Rendite leer = wie in den Grundlagen (${pctSatz(g.rendite || 0)}), Inflation ${pctSatz(g.inflation || 0)} aus den Grundlagen.`
				)}{' '}
				{t`Die Reserve (in heutigem Geld) wird nie angetastet.`}
			</span>{' '}
			<p className="hint">{t`Geburtsmonat und Lebenserwartung gelten für alle Szenarien, alles andere nur für „${sz.name}“.`}</p>{' '}
			{a.rg && (
				<button className="btn sm quiet r-aus" type="button" onClick={tun.renteEntfernen}>
					{t`Ruhestand nicht mehr planen`}
				</button>
			)}
		</aside>
	);
}

/** The details in a few words while the column is collapsed on tablet and phone */
function Kurzfassung({ a }: { a: Angaben }) {
	const { r } = a;
	const ausgaben = eur(r.ausgaben);
	return (
		<p className="klapp-kurz">
			{a.personen.map((p) => (
				<Fragment key={p.w}>
					{p.x ? <PersonKurz p={p} x={p.x} alter={r.alter[p.w - 1]} /> : t`${p.name}: kein Geburtsmonat`}
					<br />
				</Fragment>
			))}
			{r.ausgaben !== null ? (
				<Trans>
					Ausgaben: <b>{ausgaben}</b> im Monat
				</Trans>
			) : (
				t`Ausgaben: wie in der Planung`
			)}
			{r.reserve ? `, ${t`Reserve ${eur(r.reserve)}`}` : ''}
		</p>
	);
}

function PersonKurz({ p, x, alter }: { p: Angaben['personen'][number]; x: RentePlanPerson; alter: number }) {
	const { name } = p, { bis } = p.pg;
	const beginn = monthShort(x.ab) + gesetzlichKurz(x);
	return (
		<Trans>
			{name}: Rente mit <b>{alter}</b> ab {beginn}, bis {bis}
		</Trans>
	);
}

function PersonAngaben({ ui, a, p }: { ui: FpUi; a: Angaben; p: Angaben['personen'][number] }) {
	const { tun } = ui;
	const { r } = a;
	const { w, x } = p, i = w - 1;
	const netto = { wert: ohneNull(r.netto[i]), onFertig: (text: string) => tun.rentePerson('netto', i, betrag(text)) };
	return (
		<>
			<div className="r-person">
				<h3>
					<button className="ue-name" type="button" title={t`Namen ändern`} onClick={() => tun.personUmbenennen(w)}>
						{p.name}
						<Zeichen name="edit" />
					</button>
				</h3>
				<div className="field">
					<span className="field-label">{t`Geburtsmonat`}</span>
					<MonatWahl wert={p.pg.geburt} optional range={{ y0: a.ny - 95, y1: a.ny - 16 }} sim={ui.App.sim} onWahl={(ym, vollstaendig) => vollstaendig && tun.renteGeburt(i, ym)} />
				</div>
				<div className="pair">
					<label className="field">
						<span>{t`Rente mit`}</span>
						<select className="input" value={String(r.alter[i])} onChange={(e) => tun.rentePerson('alter', i, +e.target.value)}>
							{ALTER.map((j) => (
								<option key={j} value={String(j)}>
									{t`${j} Jahren`}
								</option>
							))}
						</select>
					</label>{' '}
					<label className="field">
						<span>{t`Lebenserwartung`}</span>
						<select className="input" value={String(p.pg.bis)} onChange={(e) => tun.renteBis(i, +e.target.value)}>
							{BIS.map((j) => (
								<option key={j} value={String(j)}>
									{t`${j} Jahre`}
								</option>
							))}
						</select>
					</label>
				</div>{' '}
				{x ? (
					<span className="hint r-when">
						<Beginn x={x} /> {t`Das Geld soll reichen bis ${monthLong(x.ende)}.`}
					</span>
				) : (
					<span className="hint">{t`Ohne Geburtsmonat zählt ${p.name} beim Ruhestand nicht mit. Einnahmen dieser Person laufen dann weiter.`}</span>
				)}{' '}
				<Haken
					an={p.gesetzlich}
					onAn={(an) => tun.renteGesetzlich('gesetzlich', i, an)}
					hinweis={p.gesetzlich ? t`Der Plan rechnet Abschläge und Zuschläge für den gewählten Beginn.` : t`Abschläge vor der Regelaltersgrenze (${p.regel}) und Zuschläge danach rechnen.`}
				>
					{t`Gesetzliche Rente`}
				</Haken>{' '}
				{p.gesetzlich ? (
					<>
						<div className="pair">
							<Zahlfeld label={t`Rente mit ${p.regel}`} einheit="€" {...netto} />{' '}
							<Zahlfeld label={t`Schon erreicht`} einheit="€" wert={ohneNull(p.erreicht)} onFertig={(text) => tun.renteGesetzlich('erreicht', i, betrag(text))} platzhalter={t`optional`} />
						</div>{' '}
						<span className="hint" style={{ marginTop: '-4px' }}>
							{t`Netto pro Monat in heutigem Geld, aus der Renteninformation: künftige Regelaltersrente und bisher erreichte Rentenanwartschaft. Ohne „Schon erreicht“ rechnet der Plan mit Beiträgen bis ${p.regel}, auch wenn ihr früher aufhört.`}
						</span>{' '}
						<Haken an={p.lang45} onAn={(an) => tun.renteGesetzlich('lang45', i, an)} hinweis={t`Dann ab ${p.frei45} ohne Abschlag.`}>
							{t`45 Beitragsjahre`}
						</Haken>{' '}
						{p.satz && <span className="hint r-when">{p.satz}</span>}
					</>
				) : (
					<Zahlfeld label={t`Rente netto pro Monat`} einheit="€" {...netto} hinweis={t`In heutigem Geld, etwa aus der Renteninformation. Leer lassen, wenn ihr nur von eigenem Geld leben wollt.`} />
				)}
			</div>
			<div className="sep" />
		</>
	);
}

/** When retirement and, if it only comes later, the pension begin */
function Beginn({ x }: { x: RentePlanPerson }) {
	const ab = monthLong(x.ab), renteAb = monthLong(x.renteAb);
	return x.renteAb > x.ab ? (
		<Trans>
			Ruhestand ab <b>{ab}</b>, Rente ab <b>{renteAb}</b>.
		</Trans>
	) : (
		<Trans>
			Rente ab <b>{ab}</b>.
		</Trans>
	);
}

function Kopf({ ui, a, e }: { ui: FpUi; a: Angaben; e: Ergebnis }) {
	const { R } = e;
	const beginn = monthLong(R.beginnMi);
	return (
		<section className="hero rente-hero">
			<Rosette />
			<div className="hero-head">
				<div>
					<p className="hero-label">
						{e.luecke ? t`Ruhestand ab ${beginn}` : t`Rente ab ${beginn}`}
						{e.wer ? ': ' + e.wer : ''}
					</p>
					<p className={`hero-value ${R.ok ? '' : 'negative'}`}>{R.ok ? t`Ja, das reicht.` : t`Das reicht noch nicht.`}</p>
					<Urteil ui={ui} a={a} e={e} />
					{e.band && <p className="hero-sub sa-band-satz">{e.band}</p>}
				</div>
				<div className="legend">
					<span>
						<i style={{ background: e.col }} />
						{a.sz.depot ? t`Kapital (Sparkonto und Depot)` : t`Kapital (Sparkonto)`}
					</span>
					<span>
						<i className="dash" />
						{t`Mindestens nötig`}
					</span>
					<span>
						<i className="band" />
						{t`Ruhestand`}
					</span>
				</div>
			</div>
			<RenteDiagramm ui={ui} label={t`Kapital bis zum Lebensende im ${monthLong(R.endeMi)}. Mit den Pfeiltasten durch die Monate gehen.`} />
		</section>
	);
}

function Kennzahlen({ e }: { e: Ergebnis }) {
	const { R } = e;
	return (
		<section className="stats" aria-label={t`Kennzahlen Ruhestand`}>
			<div className="stat">
				<p className="stat-label">{R.istMi !== null ? t`Nötig ab dem Ist-Stand` : t`Nötig zum Rentenbeginn`}</p>
				<p className="stat-value">{eur(R.bedarf)}</p>
				<p className="stat-sub">{e.heutig ? t`Ende ${monthShort(R.vorMi)}, auf dem Konto ${eur(e.konto.bedarf)}` : t`Ende ${monthShort(R.vorMi)}, heute ${eur(R.bedarfHeute)}`}</p>
			</div>
			<div className="stat">
				<p className="stat-label">{R.istMi !== null ? t`Euer Ist-Stand` : t`Eure Prognose`}</p>
				<p className={`stat-value ${R.ok ? '' : 'neg'}`}>{eur(R.prognose)}</p>
				<p className={`stat-sub ${R.ok ? 'good' : 'warn'}`}>
					{R.ok ? (
						t`${eur(R.puffer)} Puffer`
					) : (
						<>
							<Zeichen name="warn" />
							{t`es fehlen ${eur(-R.puffer)}`}
						</>
					)}
				</p>
			</div>
			<div className="stat">
				<p className="stat-label">{t`Ausgaben pro Monat`}</p>
				<p className="stat-value">{eur(e.e1.ab)}</p>
				<p className="stat-sub">{e.heutig ? t`im ersten Rentenjahr, auf dem Konto ${eur(e.konto.erstes!.ab)}` : t`im ersten Rentenjahr, heute ${eur(e.e1.abHeute)}`}</p>
			</div>
			<div className="stat">
				<p className="stat-label">{t`Frühestens in Rente`}</p>
				<p className="stat-value">{e.fVal}</p>
				<p className={`stat-sub ${e.fCls}`}>{e.fSub}</p>
			</div>
		</section>
	);
}

function AusgabenBlock({ ui, e }: { ui: FpUi; e: Ergebnis }) {
	return (
		<section className="block">
			<div className="block-head">
				<h2>
					{t`Was ihr im Ruhestand ausgebt`}
					<HeutigTag ui={ui} />
				</h2>
				<p>{t`pro Monat ab ${monthLong(e.R.beginnMi)}`}</p>
			</div>
			<Rentenjahr e={e} />
			{e.top.length ? (
				<div className="table-wrap">
					<table className="data">
						<thead>
							<tr>
								<th>{t`Ausgabe`}</th>
								<th>{t`pro Monat`}</th>
								{!e.heutig && <th>{t`in heutigem Geld`}</th>}
							</tr>
						</thead>
						<tbody>
							{e.top.map((x, i) => (
								<tr key={i}>
									<td className="r-name-cell" title={x.name}>
										{x.name}
									</td>
									<td>{eur(x.mtl)}</td>
									{!e.heutig && <td className="faint">{eur(x.heute)}</td>}
								</tr>
							))}
						</tbody>
						<tfoot>
							<tr>
								<td>{t`Zusammen`}</td>
								<td>{eur(e.e1.ab)}</td>
								{!e.heutig && <td>{eur(e.e1.abHeute)}</td>}
							</tr>
						</tfoot>
					</table>
				</div>
			) : (
				<p className="empty-note">{t`Keine Ausgaben im ersten Rentenjahr.`}</p>
			)}
		</section>
	);
}

/** How the app calculates: the rules that apply to these details */
function Regeln({ a }: { a: Angaben }) {
	const { sz, g, r } = a;
	return (
		<section className="block">
			<div className="block-head">
				<h2>{t`So rechnet die App`}</h2>
			</div>
			<ul className="r-regeln">
				<li>{t`Regelmäßige Einnahmen, die einer Person gehören (zum Beispiel ihr Gehalt), enden mit ihrem Rentenbeginn. Einmalige wie die Auszahlung einer Lebensversicherung zählen auch danach, Einnahmen ohne Person laufen weiter.`}</li>
				<li>{t`Die Rente zählt ab Rentenbeginn als Einnahme und steigt jedes Jahr mit der Inflation.`}</li>
				{a.gesetzlich && (
					<li>
						{t`Bei gesetzlicher Rente gilt der Betrag zur Regelaltersgrenze. Für jeden Monat, den die Rente früher beginnt, gehen 0,3\u00a0% ab, für jeden Monat später kommen 0,5\u00a0% dazu; mit 45 Beitragsjahren entfällt der Abschlag ab dem Alter dafür. Eine Altersrente gibt es frühestens mit 63, wer vorher aufhört, lebt bis dahin vom Ersparten. Mit der schon erreichten Rente zählt auch, dass bei einem früheren Ende Beiträge fehlen. „Frühestens in Rente“ rechnet das für jeden Beginn neu.`}
					</li>
				)}
				<li>
					{a.eigen ? t`Statt der regelmäßigen Ausgaben aus der Planung zählt ab Rentenbeginn euer eigener Betrag, der mit der Inflation steigt.` : t`Die Ausgaben laufen wie in der Planung weiter, jede mit ihrer eigenen Steigerung.`}{' '}
					{t`Was einer Person gehört (etwa ihr persönliches Geld), endet mit ihrer Lebenserwartung.`}
				</li>
				{sz.depot ? (
					<li>
						{t`Euer Kapital ist das Sparkonto und das Depot.`}{' '}
						{r.rendite !== null
							? t`Das Sparkonto wächst mit ${pctSatz(g.rendite || 0)}, das Depot mit ${pctSatz(sz.depot.rendite)}, ab Rentenbeginn mit ${pctSatz(r.rendite)}.`
							: t`Das Sparkonto wächst mit ${pctSatz(g.rendite || 0)}, das Depot mit ${pctSatz(sz.depot.rendite)}.`}{' '}
						{sz.depot.halten
							? t`Was fehlt, kommt aus dem Depot. Das Sparkonto bleibt als Polster stehen, bis das Depot leer ist.`
							: t`Was fehlt, geht erst vom Sparkonto ab, reicht es nicht, kommt der Rest aus dem Depot.`}
					</li>
				) : (
					<li>
						{r.rendite !== null
							? t`Euer Kapital ist das Sparkonto. Solange es im Plus ist, wächst es mit der Rendite, ab Rentenbeginn mit ${pctSatz(r.rendite)}.`
							: t`Euer Kapital ist das Sparkonto. Solange es im Plus ist, wächst es mit der Rendite.`}
					</li>
				)}
				<li>
					{r.reserve
						? t`„Mindestens nötig“ ist der kleinste Stand, mit dem das Kapital bis zum Ende nie unter null bzw. unter die Reserve fällt.`
						: t`„Mindestens nötig“ ist der kleinste Stand, mit dem das Kapital bis zum Ende nie unter null fällt.`}
				</li>
				{sz.steuer ? (
					<li>{t`Steuern auf Zinsen und auf Gewinne beim Verkauf aus dem Depot sind eingerechnet, Steuern und Krankenversicherung auf die Rente nicht. Tragt die Rente deshalb netto ein.`}</li>
				) : (
					<li>{t`Steuern und Krankenversicherung im Ruhestand rechnet die App nicht extra. Tragt die Rente deshalb netto ein.`}</li>
				)}
			</ul>
		</section>
	);
}

function JahrFuerJahr({ ui, e }: { ui: FpUi; e: Ergebnis }) {
	const { R, rp } = e;
	return (
		<section className="block">
			<div className="block-head">
				<h2>
					{t`Jahr für Jahr bis ${yearOf(R.endeMi)}`}
					<HeutigTag ui={ui} />
				</h2>
				<p>{t`Beträge pro Monat im Schnitt des Jahres`}</p>
			</div>
			<div className="table-wrap">
				<table className="data r-jahre">
					<thead>
						<tr>
							<th>{t`Jahr`}</th>
							<th>{t`Alter`}</th>
							<th>{t`Ausgaben`}</th>
							{!e.heutig && <th>{t`in heutigem Geld`}</th>}
							<th>{t`Rente`}</th>
							<th>{t`aus dem Kapital`}</th>
							<th>{t`Kapital Ende`}</th>
						</tr>
					</thead>
					<tbody>
						{(R.jahre ?? []).map((J) => (
							<tr key={J.y} className={J.knapp ? 'knapp' : ''}>
								<td>
									{J.y}
									{J.n < 12 && (
										<>
											{' '}
											<span className="faint">({plural(J.n, { one: '# Monat', other: '# Monate' })})</span>
										</>
									)}
								</td>
								<td className="faint">
									{rp.pers
										.filter((x) => J.last <= x.ende)
										.map((x) => alterIm(x, J.last))
										.join(' / ')}
								</td>
								<td>{eur(J.ab / J.n)}</td>
								{!e.heutig && <td className="faint">{eur(J.abHeute / J.n)}</td>}
								<td>{J.rente >= 1 ? eur(J.rente / J.n) : '–'}</td>
								<td>{J.ue < -0.5 ? eur(-J.ue / J.n) : '–'}</td>
								<td className={`strong ${J.end < 0 ? 'balance-neg' : ''}`}>{eur(J.end)}</td>
							</tr>
						))}
					</tbody>
				</table>
			</div>
			{rp.pers.length > 1 && <p className="faint r-fuss">{t`Alter: ${rp.pers.map((x) => ui.personName(x.w)).join(' / ')}, jeweils am Jahresende.`}</p>}
		</section>
	);
}
