import { plural, t } from '@lingui/core/macro';
import type { ComponentProps, KeyboardEvent } from 'react';
import { MONATE, MON_KURZ, eur, fmtInput, monthLong, nowIdx, parseNum, sum, yearOf } from '$lib/financePlan/format';
import type { SimRow } from '$lib/financePlan/simulate';
import type { SollIst } from '$lib/financePlan/sollIst';
import { Eingabe, zahl } from '../felder';
import type { FpUi } from '../ui';
import { Zeichen } from '../Zeichen';

const ereignisse = (r: SimRow) => r.items.filter((i) => i.r === 0 || i.r >= 6);
function hatEreignis(ui: FpUi, r: SimRow) {
	return !!(ereignisse(r).length || r.etappen.length || r.korr || r.umb || r.ist !== null || r.istDepot !== null || r.notiz || ui.App.sim!.sz.monate[r.mk]?.depot !== undefined || r.depotVerkauf > 0.5);
}

function zusammenstellen(ui: FpUi) {
	const { App } = ui, sim = App.sim!, rows = sim.horizon;
	const hasPausch = rows.some((r) => r.pausch);
	const hasZins = rows.some((r) => r.zins >= 0.5);
	const hasSteuer = rows.some((r) => r.steuer >= 0.5);
	const hasUmb = rows.some((r) => r.umb);
	const hasSchuld = rows.some((r) => r.schuld > 0.5);
	const depot = !!sim.sz.depot;
	// Actual-balance fields for the investment account even without one in the scenario, once someone has entered a balance
	const istDepot = depot || Object.keys(App.data?.istDepot ?? {}).length > 0;
	const years = [...new Set(rows.map((r) => yearOf(r.mi)))];
	const ni = nowIdx();
	const openYears = ui.offeneJahre();
	const alle = App.monthYear === 'alle';
	const jahre = years
		.filter((y) => alle || String(App.monthYear) === String(y))
		.map((y) => {
			const yr = rows.filter((r) => yearOf(r.mi) === y);
			const open = !alle || openYears.has(y);
			return { y, yr, open, ue: sum(yr, (r) => r.ueberschuss), last: yr[yr.length - 1], monate: open ? yr.filter((r) => !App.nurEreignisse || hatEreignis(ui, r)) : [] };
		});
	const cols = 8 + (hasPausch ? 1 : 0) + (hasZins ? 1 : 0) + (hasSteuer ? 1 : 0) + (hasUmb ? 1 : 0) + (hasSchuld ? 1 : 0) + (depot ? 2 : 0) + (istDepot ? 1 : 0);
	return {
		hasPausch,
		hasZins,
		hasSteuer,
		hasUmb,
		hasSchuld,
		depot,
		istDepot,
		monate: sim.sz.monate,
		cols,
		ni,
		jahre,
		/** Planned vs. actual for each month with an actual balance ($lib/financePlan/sollIst) */
		sollIst: new Map((App.sollIst?.punkte ?? []).map((p) => [p.mi, p])),
	};
}

type Zahlen = ReturnType<typeof zusammenstellen>;
type Punkt = SollIst['punkte'][number];

const istTitel = (p: Punkt | undefined) =>
	p ? t`Plan ${eur(p.soll)}, Abweichung ${eur(p.diff, { sign: true })}; seit dem Ist-Stand davor ${eur(p.diffAbVorher, { sign: true })}` : '';

/* Month by month tab: table per year (expandable), correction, actual balance and note per month */
export function Monate({ ui }: { ui: FpUi }) {
	const v = zusammenstellen(ui);
	return (
		<>
			<p className="muted" style={{ fontSize: '13.5px', margin: '-6px 0 16px', maxWidth: '80ch' }}>
				{t`Korrektur ändert den Überschuss eines einzelnen Monats. Beim Ist-Stand trägst du deinen echten Kontostand am Monatsende ein und vergleichst ihn mit der Prognose.`}
				{v.depot && ' ' + t`„Ins Depot“ zeigt grau, was laut Plan ins Depot geht. Ein eigener Betrag gilt nur für diesen Monat: 0 heißt nichts, ein Minus holt Geld aus dem Depot aufs Sparkonto.`} {t`Alle Felder speichern beim Verlassen.`}
			</p>
			<div className="months-wrap">
				<table className="months">
					<thead>
						<tr>
							<th>{t`Monat`}</th>
							<th>{t`Einnahmen`}</th>
							<th>{t`Ausgaben`}</th>
							{v.hasPausch && <th>{t`Pauschal`}</th>}
							<th>{t`Korrektur`}</th>
							{v.hasUmb && <th title={t`Umbuchungen zwischen Sparkonto und Rücklagenkonto`}>{t`Rücklagen`}</th>}
							<th>{t`Überschuss`}</th>
							{v.depot && <th>{t`Ins Depot`}</th>}
							{v.hasZins && <th>{t`Zinsen`}</th>}
							{v.hasSteuer && <th title={t`Auf Zinsen und auf Gewinne beim Verkauf aus dem Depot`}>{t`Steuern`}</th>}
							<th>{t`Kapital`}</th>
							{v.depot && <th title={t`Stand des Depots, im Kapital enthalten`}>{t`davon Depot`}</th>}
							{v.hasSchuld && <th>{t`Restschuld`}</th>}
							<th>{v.istDepot ? t`Ist Sparkonto` : t`Ist-Stand`}</th>
							{v.istDepot && <th>{t`Ist Depot`}</th>}
							<th style={{ textAlign: 'left' }}>{t`Ereignisse und Notizen`}</th>
						</tr>
					</thead>
					{v.jahre.map((j) => (
						<tbody key={j.y}>
							<tr className={`year ${j.open ? 'open' : ''}`}>
								<td colSpan={v.cols}>
									<button aria-expanded={j.open} onClick={() => ui.tun.jahrKlappen(j.y)}>
										<span className="y">
											<Zeichen name="chev" />
											{j.y}
											{j.yr.length < 12 && (
												<>
													{' '}
													<span className="faint" style={{ fontFamily: 'var(--font-ui)', fontSize: '13px' }}>
														{plural(j.yr.length, { one: '# Monate', other: '# Monate' })}
													</span>
												</>
											)}
										</span>
										<span className="ys">
											<span>
												{t`Überschuss`} <b>{eur(j.ue, { sign: true })}</b>
											</span>
											<span>
												{t`Kapital Ende ${MON_KURZ[j.last.mi % 12]}`} <b>{eur(j.last.saldo)}</b>
											</span>
										</span>
									</button>
								</td>
							</tr>
							{j.monate.map((r) => (
								<Monat key={r.mi} ui={ui} v={v} r={r} />
							))}
						</tbody>
					))}
				</table>
			</div>
		</>
	);
}

/** Enter jumps to the same column of the next row, across years too */
function eineZeileWeiter(ev: KeyboardEvent<HTMLInputElement>) {
	if (ev.key !== 'Enter') return;
	ev.preventDefault();
	const feld = ev.currentTarget, spalte = feld.closest('td')!.cellIndex;
	const felder = [...feld.closest('table')!.rows].flatMap((zeile) => zeile.cells[spalte]?.querySelector('input') ?? []);
	const naechstes = felder[felder.indexOf(feld) + 1];
	if (naechstes) naechstes.focus();
	else feld.blur();
}

const Zelle = (props: Pick<ComponentProps<typeof Eingabe>, 'wert' | 'onFertig' | 'placeholder' | 'title' | 'aria-label'>) => (
	<Eingabe className="cell-input" inputMode="decimal" markieren onKeyDown={eineZeileWeiter} {...props} />
);

function Monat({ ui, v, r }: { ui: FpUi; v: Zahlen; r: SimRow }) {
	const { tun } = ui;
	const ev = ereignisse(r);
	const badges = ev.length + r.etappen.length > 0;
	const punkt = v.sollIst.get(r.mi);
	const monat = monthLong(r.mi);
	return (
		<tr className={r.mi === v.ni ? 'now' : ''}>
			<td>{MONATE[r.mi % 12]}</td>
			<td data-l={t`Einnahmen`} className={r.ein ? 'pos' : 'faint'}>
				{r.ein ? eur(r.ein) : '–'}
			</td>
			<td data-l={t`Ausgaben`} className={r.aus + r.entnahme ? '' : 'faint'}>
				{r.aus + r.entnahme ? '−' + eur(r.aus + r.entnahme) : '–'}
			</td>
			{v.hasPausch && <td data-l={t`Pauschal`}>{eur(r.pausch, { sign: true })}</td>}
			<td data-l={t`Korrektur`}>
				<Zelle wert={r.korr ? fmtInput(r.korr) : ''} onFertig={(text) => tun.monat(r.mk, { korrektur: zahl(text) })} placeholder="0" aria-label={t`Korrektur ${monat}`} />
			</td>
			{v.hasUmb && (
				<td data-l={t`Rücklagen`} className={r.umb ? '' : 'faint'}>
					{r.umb ? eur(r.umb, { sign: true }) : '–'}
				</td>
			)}
			<td data-l={t`Überschuss`} className={r.ueberschuss < 0 ? 'neg' : ''}>
				{eur(r.ueberschuss, { sign: true })}
			</td>
			{v.depot && <InsDepot ui={ui} r={r} fest={v.monate[r.mk]?.depot} />}
			{v.hasZins && (
				<td data-l={t`Zinsen`} className="faint">
					{eur(r.zins)}
				</td>
			)}
			{v.hasSteuer && (
				<td data-l={t`Steuern`} className="faint">
					{r.steuer >= 0.5 ? '−' + eur(r.steuer) : '–'}
				</td>
			)}
			<td data-l={t`Kapital`} className={r.saldo < 0 ? 'balance-neg' : ''} style={{ fontWeight: 700 }}>
				{eur(r.saldo)}
			</td>
			{v.depot && (
				<td data-l={t`davon Depot`} className={r.depot ? '' : 'faint'}>
					{r.depot ? eur(r.depot) : '–'}
				</td>
			)}
			{v.hasSchuld && (
				<td data-l={t`Restschuld`} className={r.schuld > 0.5 ? '' : 'faint'}>
					{r.schuld > 0.5 ? '−' + eur(r.schuld) : '–'}
				</td>
			)}
			<td data-l={v.istDepot ? t`Ist Sparkonto` : t`Ist-Stand`}>
				<Zelle
					wert={r.istSpar !== null ? fmtInput(r.istSpar) : ''}
					onFertig={(text) => tun.istStand(r.mk, 'spar', parseNum(text))}
					placeholder="–"
					title={istTitel(punkt)}
					aria-label={v.istDepot ? t`Ist Sparkonto ${monat}` : t`Ist-Stand ${monat}`}
				/>
				{!v.istDepot && punkt && <Abweichung p={punkt} />}
			</td>
			{v.istDepot && (
				<td data-l={t`Ist Depot`}>
					<Zelle
						wert={r.istDepot !== null ? fmtInput(r.istDepot) : ''}
						onFertig={(text) => tun.istStand(r.mk, 'depot', parseNum(text))}
						placeholder="–"
						title={istTitel(punkt)}
						aria-label={t`Ist Depot ${monat}`}
					/>
					{punkt && <Abweichung p={punkt} />}
				</td>
			)}
			<td className="ev" data-l={badges ? t`Ereignisse und Notiz` : t`Notiz`}>
				<div className="ev-wrap">
					{ev.map((i, n) => (
						<span key={n} className="badge">
							{i.name} {i.art === 'einnahme' ? '+' : '−'}
							{eur(i.betrag)}
						</span>
					))}
					{r.etappen.map((e) => (
						<span key={e.id} className="badge ms">
							{t`Zieletappe: ${e.name}`}
						</span>
					))}
					<Eingabe
						className="cell-input note"
						markieren
						wert={r.notiz}
						onFertig={(text) => tun.monat(r.mk, { notiz: text.trim() })}
						onKeyDown={eineZeileWeiter}
						placeholder={t`Notiz`}
						aria-label={t`Notiz ${monat}`}
						data-feld={`notiz-${r.mk}`}
					/>
				</div>
			</td>
		</tr>
	);
}

/** What goes into the investment account this month: gray according to the plan, otherwise your own amount */
function InsDepot({ ui, r, fest }: { ui: FpUi; r: SimRow; fest: number | undefined }) {
	return (
		<td data-l={t`Ins Depot`}>
			<Zelle
				wert={fest !== undefined ? fmtInput(fest) : ''}
				onFertig={(text) => ui.tun.monat(r.mk, { depot: parseNum(text) })}
				placeholder={fmtInput(Math.round(r.depotZu))}
				title={fest !== undefined ? t`Eigener Betrag für diesen Monat. Leeren für den Plan.` : t`Laut Plan ${eur(r.depotZu)} (Sparrate ${eur(r.sparrate)})`}
				aria-label={t`Ins Depot ${monthLong(r.mi)}`}
			/>
			{fest !== undefined && Math.abs(fest - r.depotZu) > 0.5 && <small className="sa-ist-diff">{t`nur ${eur(r.depotZu)} möglich`}</small>}
			{r.depotVerkauf > 0.5 && <small className="sa-ist-diff neg">{t`${eur(r.depotVerkauf)} aus dem Depot`}</small>}
		</td>
	);
}

function Abweichung({ p }: { p: Punkt }) {
	return <small className={`sa-ist-diff ${p.diff < -0.5 ? 'neg' : p.diff > 0.5 ? 'pos' : ''}`}>{t`${eur(p.diff, { sign: true })} zum Plan`}</small>;
}
