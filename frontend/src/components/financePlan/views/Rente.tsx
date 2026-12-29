import { Fragment, type ReactNode } from 'react';
import { eur, fmtInput, fmtSatz, monthLong, monthShort, nowIdx, parseNum, pctSatz, sum, yearOf } from '$lib/financePlan/format';
import { alterOhneAbschlag45, regelalter } from '$lib/financePlan/gesetzlicheRente';
import { RENTE_BIS, SPARKONTO, defaultRente } from '$lib/financePlan/model';
import type { RenteErgebnis } from '$lib/financePlan/simulate';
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
import { alterDann, alterIm, altersMonate, gesetzlichKurz, gesetzlichSatz, mehrSatz, renteAbText } from './renteText';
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
	const wer = dabei.map((x) => `${name(x.w)} ${x.ab === R.beginnMi ? '' : `ab ${monthShort(x.ab)} `}mit ${x.alter}${renteAbText(x)}`).join(luecke ? '; ' : ', ');

	let fSub = '', fVal = '–', fCls = '';
	if (f && 'nie' in f) {
		fSub = 'nicht vor dem Lebensende';
		fCls = 'warn';
	} else if (f) {
		fVal = monthShort(f.mi);
		fSub = f.sofort ? 'schon jetzt möglich' : f.pers.map((p) => `${name(p.w)} mit ${altersMonate(p.monate)}${renteAbText(p)}`).join(', ');
		fCls = f.d <= 0 ? 'good' : '';
	}

	// expenses in the first year of the pension
	const top = e1.posten.slice(0, 14), rest = e1.posten.slice(14);
	if (rest.length) top.push({ name: `${rest.length} weitere`, mtl: sum(rest, (x) => x.mtl), heute: sum(rest, (x) => x.heute) });
	return { R, konto, heutig, rp, e1, wer, luecke, fSub, fVal, fCls, top, col: szColor(a.sz), band: bandRente(App.band, R, name) };
}

type Ergebnis = NonNullable<ReturnType<typeof ergebnis>>;

/** The sentence below the verdict: what is needed, what there is according to the plan and what else helps */
function Urteil({ ui, a, e }: { ui: FpUi; a: Angaben; e: Ergebnis }) {
	const { R, konto, heutig } = e;
	const etappe = ui.App.etappen.find((x) => x.auto);
	const wo = a.sz.depot ? `auf ${SPARKONTO} und Depot zusammen` : `auf dem ${SPARKONTO}`;
	const inGeld = heutig ? ` in heutigem Geld, auf dem Konto sind das dann ${eur(konto.bedarf)}` : R.bedarfHeute < R.bedarf - 1 ? `, in heutigem Geld ${eur(R.bedarfHeute)}` : '';
	return (
		<p className="hero-sub">
			{R.istMi === null && R.kB < 0 ? (
				<>
					Laut Plan seid ihr schon im Ruhestand. Damit das Geld bis {monthLong(R.endeMi)} reicht, braucht ihr zu Beginn <b>{eur(R.bedarf)}</b>.
				</>
			) : (
				<>
					{/* Already retired, with an actual balance: the verdict applies from the latest one */}
					Damit euer Geld bis {monthLong(R.endeMi)} reicht, braucht ihr {R.istMi !== null ? `beim Ist-Stand von Ende ${monthLong(R.istMi)} noch` : `Ende ${monthLong(R.vorMi)}`} <b>{eur(R.bedarf)}</b> {wo}
					{inGeld}.
				</>
			)}{' '}
			{R.istMi !== null ? 'Ihr habt' : 'Die Prognose sagt'} <b>{eur(R.prognose)}</b>,{' '}
			{R.ok ? (
				<>
					also <b>{eur(R.puffer)}</b> Puffer.
				</>
			) : (
				<>
					es fehlen <b>{eur(-R.puffer)}</b>.
				</>
			)}
			{!R.ok && etappe?.extra ? <> {mehrSatz(etappe, 'klappt es.')}</> : null}
			{!R.ok && R.knappMi !== null && ` Ohne Änderung reicht es nur bis ${monthLong(R.knappMi - 1)}${alterDann(e.rp, R.knappMi, ui.personName)}.`}
		</p>
	);
}

/** Expenses and income in the first year of the pension as a sentence */
function Rentenjahr({ e }: { e: Ergebnis }) {
	const { e1, konto } = e;
	let davon: ReactNode = null;
	if (e1.rente >= 1)
		davon =
			e1.rente < e1.ein - 1 ? (
				<>
					, davon <b>{eur(e1.rente)}</b> Rente
				</>
			) : (
				' aus der Rente'
			);
	return (
		<p className="muted r-satz">
			Im ersten Rentenjahr gebt ihr im Monat etwa <b>{eur(e1.ab)}</b> aus, {e.heutig ? 'auf dem Konto sind das dann' : 'in heutigem Geld'} <b>{eur(e.heutig ? konto.erstes!.ab : e1.abHeute)}</b>.{' '}
			{e1.ein >= 1 ? (
				<>
					Dem stehen <b>{eur(e1.ein)}</b> Einnahmen gegenüber{davon}.
				</>
			) : (
				'Einnahmen habt ihr dann keine.'
			)}{' '}
			{e1.ausKapital >= 1 ? (
				<>
					Aus eurem Kapital kommen <b>{eur(e1.ausKapital)}</b> pro Monat dazu.
				</>
			) : (
				'Das Kapital müsst ihr dafür nicht angreifen.'
			)}
		</p>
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
							<h1>Wann könnt ihr in Rente gehen?</h1>
							<p className="lead">
								Tragt unter „Eure Angaben“ eure Geburtsmonate ein, mit wie vielen Jahren ihr in Rente gehen wollt und wie alt ihr ungefähr werdet. Die App rechnet dann aus, wie viel Geld ihr zum Rentenbeginn braucht, damit es mit Rendite und Inflation bis zum Lebensende reicht. Der Ruhestand wird automatisch eine Zieletappe.
							</p>
							{a.leer && (
								<p className="status-gap">
									<Zeichen name="warn" />
									Mit diesen Angaben beginnt die Rente erst nach dem geschätzten Lebensende. Prüft Rentenalter und Lebenserwartung.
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
		<aside className={`grund panel rente-panel ${a.zu ? 'zu' : ''}`} aria-label="Angaben zum Ruhestand">
			<KlappKopf ui={ui} name="rente" titel="Eure Angaben" zu={a.zu} />
			<Kurzfassung a={a} />
			{a.personen.map((p) => (
				<PersonAngaben key={p.w} ui={ui} a={a} p={p} />
			))}
			<div className="field">
				<span className="field-label">Ausgaben im Ruhestand</span>{' '}
				<Segmente
					label="Ausgaben im Ruhestand"
					wahl={a.eigen ? 'eigen' : 'plan'}
					onWahl={(v) => tun.renteModus(v === 'eigen')}
					optionen={[
						{ v: 'plan', label: 'Wie in der Planung' },
						{ v: 'eigen', label: 'Eigener Betrag' },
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
								aria-label="Ausgaben pro Monat im Ruhestand"
							/>
						</Affix>{' '}
						<span className="hint">
							Pro Monat in heutigem Geld. Steigt mit der Inflation ({pctSatz(g.inflation || 0)}) und ersetzt ab Rentenbeginn alle regelmäßigen Ausgaben aus der Planung.
							{(sz.kredite ?? []).some((k) => k.aktiv) && ' Kreditraten laufen weiter.'}
						</span>
					</>
				) : (
					<span className="hint">Alle Ausgaben aus der Planung laufen mit ihren Steigerungen weiter.</span>
				)}
			</div>
			<div className="pair">
				<Zahlfeld
					label={sz.depot ? 'Rendite Depot im Ruhestand' : 'Rendite im Ruhestand'}
					einheit="%"
					wert={fmtSatz(r.rendite)}
					onFertig={(text) => tun.renteWert('rendite', parseNum(text))}
					platzhalter={fmtSatz(sz.depot ? sz.depot.rendite : g.rendite || 0)}
				/>{' '}
				<Zahlfeld label="Eiserne Reserve" einheit="€" wert={ohneNull(r.reserve)} onFertig={(text) => tun.renteWert('reserve', betrag(text))} />
			</div>{' '}
			<span className="hint" style={{ marginTop: '-8px' }}>
				{sz.depot
					? `Rendite leer = wie bisher beim Depot (${pctSatz(sz.depot.rendite)}), das ${SPARKONTO} behält seinen Zins (${pctSatz(g.rendite || 0)}).`
					: `Rendite leer = wie in den Grundlagen (${pctSatz(g.rendite || 0)}),`}{' '}
				Inflation {pctSatz(g.inflation || 0)} aus den Grundlagen. Die Reserve (in heutigem Geld) wird nie angetastet.
			</span>{' '}
			<p className="hint">Geburtsmonat und Lebenserwartung gelten für alle Szenarien, alles andere nur für „{sz.name}“.</p>{' '}
			{a.rg && (
				<button className="btn sm quiet r-aus" type="button" onClick={tun.renteEntfernen}>
					Ruhestand nicht mehr planen
				</button>
			)}
		</aside>
	);
}

/** The details in a few words while the column is collapsed on tablet and phone */
function Kurzfassung({ a }: { a: Angaben }) {
	const { r } = a;
	return (
		<p className="klapp-kurz">
			{a.personen.map(({ w, x, pg, name }) => (
				<Fragment key={w}>
					{x ? (
						<>
							{name}: Rente mit <b>{r.alter[w - 1]}</b> ab {monthShort(x.ab)}
							{gesetzlichKurz(x)}, bis {pg.bis}
						</>
					) : (
						`${name}: kein Geburtsmonat`
					)}
					<br />
				</Fragment>
			))}
			Ausgaben:{' '}
			{r.ausgaben !== null ? (
				<>
					<b>{eur(r.ausgaben)}</b> im Monat
				</>
			) : (
				'wie in der Planung'
			)}
			{r.reserve ? `, Reserve ${eur(r.reserve)}` : ''}
		</p>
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
					<button className="ue-name" type="button" title="Namen ändern" onClick={() => tun.personUmbenennen(w)}>
						{p.name}
						<Zeichen name="edit" />
					</button>
				</h3>
				<div className="field">
					<span className="field-label">Geburtsmonat</span>
					<MonatWahl wert={p.pg.geburt} optional range={{ y0: a.ny - 95, y1: a.ny - 16 }} sim={ui.App.sim} onWahl={(ym, vollstaendig) => vollstaendig && tun.renteGeburt(i, ym)} />
				</div>
				<div className="pair">
					<label className="field">
						<span>Rente mit</span>
						<select className="input" value={String(r.alter[i])} onChange={(e) => tun.rentePerson('alter', i, +e.target.value)}>
							{ALTER.map((j) => (
								<option key={j} value={String(j)}>
									{j} Jahren
								</option>
							))}
						</select>
					</label>{' '}
					<label className="field">
						<span>Lebenserwartung</span>
						<select className="input" value={String(p.pg.bis)} onChange={(e) => tun.renteBis(i, +e.target.value)}>
							{BIS.map((j) => (
								<option key={j} value={String(j)}>
									{j} Jahre
								</option>
							))}
						</select>
					</label>
				</div>{' '}
				{x ? (
					<span className="hint r-when">
						{x.renteAb > x.ab ? (
							<>
								Ruhestand ab <b>{monthLong(x.ab)}</b>, Rente ab <b>{monthLong(x.renteAb)}</b>
							</>
						) : (
							<>
								Rente ab <b>{monthLong(x.ab)}</b>
							</>
						)}
						. Das Geld soll reichen bis {monthLong(x.ende)}.
					</span>
				) : (
					<span className="hint">Ohne Geburtsmonat zählt {p.name} beim Ruhestand nicht mit. Einnahmen dieser Person laufen dann weiter.</span>
				)}{' '}
				<Haken
					an={p.gesetzlich}
					onAn={(an) => tun.renteGesetzlich('gesetzlich', i, an)}
					hinweis={p.gesetzlich ? 'Der Plan rechnet Abschläge und Zuschläge für den gewählten Beginn.' : `Abschläge vor der Regelaltersgrenze (${p.regel}) und Zuschläge danach rechnen.`}
				>
					Gesetzliche Rente
				</Haken>{' '}
				{p.gesetzlich ? (
					<>
						<div className="pair">
							<Zahlfeld label={`Rente mit ${p.regel}`} einheit="€" {...netto} />{' '}
							<Zahlfeld label="Schon erreicht" einheit="€" wert={ohneNull(p.erreicht)} onFertig={(text) => tun.renteGesetzlich('erreicht', i, betrag(text))} platzhalter="optional" />
						</div>{' '}
						<span className="hint" style={{ marginTop: '-4px' }}>
							Netto pro Monat in heutigem Geld, aus der Renteninformation: künftige Regelaltersrente und bisher erreichte Rentenanwartschaft. Ohne „Schon erreicht“ rechnet der Plan mit Beiträgen bis {p.regel}, auch wenn ihr früher aufhört.
						</span>{' '}
						<Haken an={p.lang45} onAn={(an) => tun.renteGesetzlich('lang45', i, an)} hinweis={`Dann ab ${p.frei45} ohne Abschlag.`}>
							45 Beitragsjahre
						</Haken>{' '}
						{p.satz && <span className="hint r-when">{p.satz}</span>}
					</>
				) : (
					<Zahlfeld label="Rente netto pro Monat" einheit="€" {...netto} hinweis="In heutigem Geld, etwa aus der Renteninformation. Leer lassen, wenn ihr nur von eigenem Geld leben wollt." />
				)}
			</div>
			<div className="sep" />
		</>
	);
}

function Kopf({ ui, a, e }: { ui: FpUi; a: Angaben; e: Ergebnis }) {
	const { R } = e;
	return (
		<section className="hero rente-hero">
			<Rosette />
			<div className="hero-head">
				<div>
					<p className="hero-label">
						{e.luecke ? 'Ruhestand' : 'Rente'} ab {monthLong(R.beginnMi)}
						{e.wer ? ': ' + e.wer : ''}
					</p>
					<p className={`hero-value ${R.ok ? '' : 'negative'}`}>{R.ok ? 'Ja, das reicht.' : 'Das reicht noch nicht.'}</p>
					<Urteil ui={ui} a={a} e={e} />
					{e.band && <p className="hero-sub sa-band-satz">{e.band}</p>}
				</div>
				<div className="legend">
					<span>
						<i style={{ background: e.col }} />
						Kapital ({a.sz.depot ? `${SPARKONTO} und Depot` : SPARKONTO})
					</span>
					<span>
						<i className="dash" />
						Mindestens nötig
					</span>
					<span>
						<i className="band" />
						Ruhestand
					</span>
				</div>
			</div>
			<RenteDiagramm ui={ui} label={`Kapital bis zum Lebensende im ${monthLong(R.endeMi)}. Mit den Pfeiltasten durch die Monate gehen.`} />
		</section>
	);
}

function Kennzahlen({ e }: { e: Ergebnis }) {
	const { R } = e;
	return (
		<section className="stats" aria-label="Kennzahlen Ruhestand">
			<div className="stat">
				<p className="stat-label">{R.istMi !== null ? 'Nötig ab dem Ist-Stand' : 'Nötig zum Rentenbeginn'}</p>
				<p className="stat-value">{eur(R.bedarf)}</p>
				<p className="stat-sub">
					Ende {monthShort(R.vorMi)}, {e.heutig ? `auf dem Konto ${eur(e.konto.bedarf)}` : `heute ${eur(R.bedarfHeute)}`}
				</p>
			</div>
			<div className="stat">
				<p className="stat-label">{R.istMi !== null ? 'Euer Ist-Stand' : 'Eure Prognose'}</p>
				<p className={`stat-value ${R.ok ? '' : 'neg'}`}>{eur(R.prognose)}</p>
				<p className={`stat-sub ${R.ok ? 'good' : 'warn'}`}>
					{R.ok ? (
						`${eur(R.puffer)} Puffer`
					) : (
						<>
							<Zeichen name="warn" />
							es fehlen {eur(-R.puffer)}
						</>
					)}
				</p>
			</div>
			<div className="stat">
				<p className="stat-label">Ausgaben pro Monat</p>
				<p className="stat-value">{eur(e.e1.ab)}</p>
				<p className="stat-sub">im ersten Rentenjahr, {e.heutig ? `auf dem Konto ${eur(e.konto.erstes!.ab)}` : `heute ${eur(e.e1.abHeute)}`}</p>
			</div>
			<div className="stat">
				<p className="stat-label">Frühestens in Rente</p>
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
					Was ihr im Ruhestand ausgebt
					<HeutigTag ui={ui} />
				</h2>
				<p>pro Monat ab {monthLong(e.R.beginnMi)}</p>
			</div>
			<Rentenjahr e={e} />
			{e.top.length ? (
				<div className="table-wrap">
					<table className="data">
						<thead>
							<tr>
								<th>Ausgabe</th>
								<th>pro Monat</th>
								{!e.heutig && <th>in heutigem Geld</th>}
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
								<td>Zusammen</td>
								<td>{eur(e.e1.ab)}</td>
								{!e.heutig && <td>{eur(e.e1.abHeute)}</td>}
							</tr>
						</tfoot>
					</table>
				</div>
			) : (
				<p className="empty-note">Keine Ausgaben im ersten Rentenjahr.</p>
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
				<h2>So rechnet die App</h2>
			</div>
			<ul className="r-regeln">
				<li>Regelmäßige Einnahmen, die einer Person gehören (zum Beispiel ihr Gehalt), enden mit ihrem Rentenbeginn. Einmalige wie die Auszahlung einer Lebensversicherung zählen auch danach, Einnahmen ohne Person laufen weiter.</li>
				<li>Die Rente zählt ab Rentenbeginn als Einnahme und steigt jedes Jahr mit der Inflation.</li>
				{a.gesetzlich && (
					<li>
						Bei gesetzlicher Rente gilt der Betrag zur Regelaltersgrenze. Für jeden Monat, den die Rente früher beginnt, gehen 0,3&nbsp;% ab, für jeden Monat später kommen 0,5&nbsp;% dazu; mit 45 Beitragsjahren entfällt der Abschlag ab dem Alter dafür. Eine Altersrente gibt es frühestens mit 63, wer vorher aufhört, lebt bis dahin vom Ersparten. Mit der schon erreichten Rente zählt auch, dass bei einem früheren Ende Beiträge fehlen. „Frühestens in Rente“ rechnet das für jeden Beginn neu.
					</li>
				)}
				<li>
					{a.eigen ? 'Statt der regelmäßigen Ausgaben aus der Planung zählt ab Rentenbeginn euer eigener Betrag, der mit der Inflation steigt.' : 'Die Ausgaben laufen wie in der Planung weiter, jede mit ihrer eigenen Steigerung.'} Was einer Person gehört (etwa ihr persönliches Geld), endet mit ihrer Lebenserwartung.
				</li>
				{sz.depot ? (
					<li>
						Euer Kapital ist das {SPARKONTO} und das Depot. Das {SPARKONTO} wächst mit {pctSatz(g.rendite || 0)}, das Depot mit {pctSatz(sz.depot.rendite)}
						{r.rendite !== null ? `, ab Rentenbeginn mit ${pctSatz(r.rendite)}` : ''}.{' '}
						{sz.depot.halten
							? `Was fehlt, kommt aus dem Depot. Das ${SPARKONTO} bleibt als Polster stehen, bis das Depot leer ist.`
							: `Was fehlt, geht erst vom ${SPARKONTO} ab, reicht es nicht, kommt der Rest aus dem Depot.`}
					</li>
				) : (
					<li>
						Euer Kapital ist das {SPARKONTO}. Solange es im Plus ist, wächst es mit der Rendite{r.rendite !== null ? `, ab Rentenbeginn mit ${pctSatz(r.rendite)}` : ''}.
					</li>
				)}
				<li>„Mindestens nötig“ ist der kleinste Stand, mit dem das Kapital bis zum Ende nie unter null{r.reserve ? ' bzw. unter die Reserve' : ''} fällt.</li>
				{sz.steuer ? (
					<li>Steuern auf Zinsen und auf Gewinne beim Verkauf aus dem Depot sind eingerechnet, Steuern und Krankenversicherung auf die Rente nicht. Tragt die Rente deshalb netto ein.</li>
				) : (
					<li>Steuern und Krankenversicherung im Ruhestand rechnet die App nicht extra. Tragt die Rente deshalb netto ein.</li>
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
					Jahr für Jahr bis {yearOf(R.endeMi)}
					<HeutigTag ui={ui} />
				</h2>
				<p>Beträge pro Monat im Schnitt des Jahres</p>
			</div>
			<div className="table-wrap">
				<table className="data r-jahre">
					<thead>
						<tr>
							<th>Jahr</th>
							<th>Alter</th>
							<th>Ausgaben</th>
							{!e.heutig && <th>in heutigem Geld</th>}
							<th>Rente</th>
							<th>aus dem Kapital</th>
							<th>Kapital Ende</th>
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
											<span className="faint">
												({J.n} {J.n === 1 ? 'Monat' : 'Monate'})
											</span>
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
			{rp.pers.length > 1 && <p className="faint r-fuss">Alter: {rp.pers.map((x) => ui.personName(x.w)).join(' / ')}, jeweils am Jahresende.</p>}
		</section>
	);
}
