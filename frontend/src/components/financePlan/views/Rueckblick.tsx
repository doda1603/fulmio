import { plural, t } from '@lingui/core/macro';
import type { ReactNode } from 'react';
import { MONATE, NF0, eur, monthLong } from '$lib/financePlan/format';
import { datumLang } from '$lib/financePlan/model';
import { anzeigeName } from '$lib/financePlan/namen';
import { abschnittText, rueckblickSatz, zumVorjahr, type RbEtappe, type RbGeld, type Rueckblick as RueckblickDaten } from '$lib/financePlan/rueckblick';
import { percent } from '$lib/i18n/format';

/** Change from the previous year as a monthly average, as "+3 %"; empty without a previous year */
function vj(rb: RueckblickDaten, f: (x: RbGeld) => number): string {
	const g = rb.geld, v = rb.vorjahr;
	if (!v) return '';
	const p = zumVorjahr(f(g), g.monate, f(v), v.monate);
	if (p === null || !isFinite(p)) return '';
	return prozent(p);
}
const prozent = (p: number) => percent(Math.abs(p) < 0.5 ? '±0' : `${p > 0 ? '+' : '−'}${NF0.format(Math.abs(p))}`);

function geldZeilen(rb: RueckblickDaten) {
	const g = rb.geld;
	const out: { label: string; wert: string; vj: string; neg?: boolean; titel?: string }[] = [
		{ label: t`Einnahmen`, wert: eur(g.einnahmen), vj: vj(rb, (x) => x.einnahmen) },
		{ label: t`Ausgaben`, wert: eur(g.ausgaben), vj: vj(rb, (x) => x.ausgaben), titel: t`Ohne Zieletappen, mit Sparraten der Töpfe und Kreditraten` },
		{ label: t`Überschuss`, wert: eur(g.ueberschuss, { sign: true }), vj: vj(rb, (x) => x.ueberschuss), neg: g.ueberschuss < 0 },
	];
	if (g.quote !== null && g.quote >= 0) out.push({ label: t`Sparquote`, wert: percent(NF0.format(g.quote)), vj: '' });
	if (g.zieletappen >= 0.5) out.push({ label: t`Für Zieletappen`, wert: eur(-g.zieletappen, { sign: true }), vj: '' });
	if (Math.abs(g.zinsen) >= 0.5) out.push({ label: t`Zinsen und Erträge`, wert: eur(g.zinsen, { sign: true }), vj: vj(rb, (x) => x.zinsen) });
	if (g.steuern >= 0.5) out.push({ label: t`Steuern darauf`, wert: eur(-g.steuern, { sign: true }), vj: '' });
	if (Math.abs(g.insDepot) >= 0.5) out.push({ label: t`Ins Depot`, wert: eur(g.insDepot, { sign: true }), vj: vj(rb, (x) => x.insDepot) });
	if (g.schuldAnfang >= 0.5 || g.schuldEnde >= 0.5) out.push({ label: t`Restschuld der Kredite`, wert: `${eur(g.schuldAnfang)} → ${eur(g.schuldEnde)}`, vj: '' });
	return out;
}

function etappeText(e: RbEtappe, vorbei: boolean): string {
	if (e.ok) return vorbei ? (e.betrag >= 0.5 ? t`erreicht, ${eur(e.betrag)} Puffer` : t`erreicht`) : e.betrag >= 0.5 ? t`auf Kurs, ${eur(e.betrag)} Puffer` : t`auf Kurs`;
	return vorbei ? t`verfehlt, es fehlten ${eur(e.betrag)}` : t`es fehlen ${eur(e.betrag)}`;
}

const richtung = (x: number) => (x > 0.5 ? 'pos' : x < -0.5 ? 'neg' : '');

/**
 * Year in review, in the panel and on paper (panels/Rueckblick.tsx): planned vs. actual, money flow according to the
 * plan, pots and notes, outlook. $lib/financePlan/rueckblick calculates the numbers, here they are only shown.
 */
export function Rueckblick({ rb, szenario }: { rb: RueckblickDaten; szenario: string | null }) {
	return (
		<>
			<PlanUndWirklichkeit rb={rb} />
			<Geldfluss rb={rb} />
			{(rb.toepfe.length > 0 || rb.notizen.length > 0) && (
				<section className="sa-rb-teil">
					<Toepfe rb={rb} />
					{rb.notizen.length > 0 && (
						<>
							<h3>{t`Notizen`}</h3>
							<ul className="sa-rb-liste sa-rb-notizen">
								{rb.notizen.map((n) => (
									<li key={n.mi}>
										<span>
											<small>{MONATE[n.mi % 12]}</small>
											{n.text}
										</span>
									</li>
								))}
							</ul>
						</>
					)}
				</section>
			)}
			<Ausblick rb={rb} szenario={szenario} />
		</>
	);
}

function PlanUndWirklichkeit({ rb }: { rb: RueckblickDaten }) {
	const { anfang, ende, bester, schwaechster } = rb;
	const abstand = ende.ist !== null ? ende.ist - ende.plan : null;
	const monat = Math.floor(ende.mi / 12) === rb.y ? MONATE[ende.mi % 12] : monthLong(ende.mi);
	return (
		<section className="sa-rb-teil">
			<p className="sa-rb-satz">{rueckblickSatz(rb)}</p>
			<div className="sa-rb-zahlen">
				<div>
					<span>{anfang.planbeginn ? t`Zu Planbeginn` : t`Ende ${monthLong(anfang.mi)}`}</span> <b>{eur(anfang.ist ?? anfang.plan)}</b>{' '}
					<small>{anfang.planbeginn ? t`Startkapital` : anfang.ist !== null ? t`Ist-Stand` : t`laut Plan`}</small>
				</div>
				<div>
					<span>{t`Ende ${monat}`}</span> <b>{eur(ende.ist ?? ende.plan)}</b> <small>{ende.ist !== null ? t`Ist-Stand, Plan ${eur(ende.plan)}` : t`laut Plan`}</small>
				</div>
				{abstand !== null && (
					<div>
						<span>{t`Zum Plan`}</span> <b className={richtung(abstand)}>{eur(abstand, { sign: true })}</b>{' '}
						<small>{rb.abweichung && !anfang.planbeginn ? t`seit Planbeginn, im Jahr ${eur(rb.abweichung.summe, { sign: true })}` : t`seit Planbeginn`}</small>
					</div>
				)}
			</div>
			{(bester || schwaechster) && (
				<p className="hint">
					{bester && schwaechster
						? t`Am besten lief es ${abschnittText(bester)} mit ${eur(bester.diff)} mehr als geplant, am schwächsten ${abschnittText(schwaechster)} mit ${eur(-schwaechster.diff)} weniger.`
						: bester
							? t`Am besten lief es ${abschnittText(bester)} mit ${eur(bester.diff)} mehr als geplant.`
							: schwaechster && t`Am schwächsten lief es ${abschnittText(schwaechster)} mit ${eur(-schwaechster.diff)} weniger.`}
				</p>
			)}
		</section>
	);
}

function Geldfluss({ rb }: { rb: RueckblickDaten }) {
	const { monate } = rb.geld;
	const mitVorjahr = !!rb.vorjahr;
	return (
		<section className="sa-rb-teil">
			<h3>{t`Geldfluss ${rb.y} laut Plan`}</h3>
			<table className="data sa-rb-tab">
				<thead>
					<tr>
						<th>{rb.laufend ? t`bis Dezember, ${plural(monate, { one: '# Monate', other: '# Monate' })}` : plural(monate, { one: '# Monate', other: '# Monate' })}</th>
						<th>{rb.y}</th>
						{mitVorjahr && <th title={t`Im Schnitt pro Monat, das erste Planjahr ist oft kürzer`}>{t`zu ${rb.y - 1}`}</th>}
					</tr>
				</thead>
				<tbody>
					{geldZeilen(rb).map((z) => (
						<tr key={z.label}>
							<td title={z.titel}>{z.label}</td>
							<td className={z.neg ? 'neg' : ''}>{z.wert}</td>
							{mitVorjahr && <td className="sa-rb-vj">{z.vj}</td>}
						</tr>
					))}
				</tbody>
			</table>
			{rb.kategorien.length > 0 && (
				<>
					<h4>{t`Größte Ausgaben nach Kategorie`}</h4>
					<table className="data sa-rb-tab">
						<tbody>
							{rb.kategorien.map((k) => (
								<tr key={k.name}>
									<td>{anzeigeName(k.name)}</td>
									<td>{eur(k.betrag)}</td>
									{mitVorjahr && <td className="sa-rb-vj">{k.aenderung === null ? t`neu` : prozent(k.aenderung)}</td>}
								</tr>
							))}
						</tbody>
					</table>
				</>
			)}
			<p className="hint">
				{t`Einnahmen und Ausgaben stehen so im Plan, wirklich gemessen sind nur die Ist-Stände.`}
				{mitVorjahr && ' ' + t`Verglichen mit ${rb.y - 1} im Schnitt pro Monat.`}
			</p>
		</section>
	);
}

function Toepfe({ rb }: { rb: RueckblickDaten }) {
	if (!rb.toepfe.length) return null;
	return (
		<>
			<h3>{t`Töpfe`}</h3>
			<table className="data sa-rb-tab">
				<thead>
					<tr>
						<th />
						<th>{t`angespart`}</th>
						<th>{t`ausgegeben`}</th>
						<th>{t`Ende ${rb.y}`}</th>
					</tr>
				</thead>
				<tbody>
					{rb.toepfe.map((topf) => (
						<tr key={topf.id}>
							<td>
								{topf.name}
								{Math.abs(topf.anfang) >= 0.5 && <small className="sa-rb-klein">{t`aus ${rb.y - 1}: ${eur(topf.anfang)}`}</small>}
							</td>
							<td>{eur(topf.angespart)}</td>
							<td>{topf.ausgegeben >= 0.5 ? eur(topf.ausgegeben) : '–'}</td>
							<td className={topf.ende < -0.5 ? 'neg' : ''}>{eur(topf.ende)}</td>
						</tr>
					))}
				</tbody>
			</table>
			{rb.ausgaben.length > 0 && (
				<>
					<h4>{t`Größte Ausgaben aus den Töpfen`}</h4>
					<ul className="sa-rb-liste">
						{rb.ausgaben.map((a, i) => (
							<Punkt key={i} text={a.text || t`Ausgabe`} klein={`${a.topf}, ${datumLang(a.datum, false)}`}>
								<b>{eur(a.betrag)}</b>
							</Punkt>
						))}
					</ul>
				</>
			)}
		</>
	);
}

function Ausblick({ rb, szenario }: { rb: RueckblickDaten; szenario: string | null }) {
	const naechstes = rb.y + 1;
	return (
		<section className="sa-rb-teil">
			<h3>{t`Ausblick auf ${naechstes}`}</h3>
			{rb.etappen.length > 0 && (
				<>
					<h4>{t`Zieletappen ${rb.y}`}</h4>
					<ul className="sa-rb-liste">
						{rb.etappen.map((e, i) => (
							<EtappePunkt key={i} e={e} vorbei={e.mi < rb.heute} />
						))}
					</ul>
				</>
			)}
			{rb.naechste.length > 0 && (
				<>
					<h4>{t`Zieletappen ${naechstes}`}</h4>
					<ul className="sa-rb-liste">
						{rb.naechste.map((e, i) => (
							<EtappePunkt key={i} e={e} vorbei={false} />
						))}
					</ul>
				</>
			)}
			{rb.aenderungen.length > 0 && (
				<>
					<h4>{t`Was sich ${naechstes} ändert`}</h4>
					<ul className="sa-rb-liste">
						{rb.aenderungen.map((a) => (
							<Punkt key={a.mi + a.text} text={a.text} klein={MONATE[a.mi % 12]}>
								<b className={richtung(a.betrag)}>{a.einmalig ? t`${eur(a.betrag, { sign: true })} einmalig` : t`${eur(a.betrag, { sign: true })} im Monat`}</b>
							</Punkt>
						))}
					</ul>
				</>
			)}
			{!rb.etappen.length && !rb.naechste.length && !rb.aenderungen.length && (
				<p className="hint">{t`Für ${naechstes} steht nichts Neues im Plan: keine Zieletappe und keine größere Änderung bei Einnahmen oder Ausgaben.`}</p>
			)}
			{szenario && <p className="hint">{t`Alles aus dem Szenario „${szenario}“.`}</p>}
		</section>
	);
}

function EtappePunkt({ e, vorbei }: { e: RbEtappe; vorbei: boolean }) {
	return (
		<Punkt text={e.name} klein={e.ruhestand ? t`Ruhestand` : MONATE[e.mi % 12]}>
			<b className={e.ok ? 'pos' : 'neg'}>{etappeText(e, vorbei)}</b>
		</Punkt>
	);
}

/** A row of the lists: name with a note on the left, the amount on the right */
function Punkt({ text, klein, children }: { text: string; klein: string; children: ReactNode }) {
	return (
		<li>
			<span>
				{text}
				<small>{klein}</small>
			</span>
			{children}
		</li>
	);
}
