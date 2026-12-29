import { eur, monthLong, monthShort, nowIdx, sum } from '$lib/financePlan/format';
import { RUECKLAGENKONTO } from '$lib/financePlan/model';
import type { Sim, SimRow } from '$lib/financePlan/simulate';
import { unterschied, veraenderungen, zuletzt } from '$lib/financePlan/veraenderungen';
import { TippZeile } from '../tipp';
import { szColor, type FpUi } from '../ui';
import { zeileVon, type KapitalBild, type Stelle } from './KapitalBild';
import { betragText, danachText, jeMonat, weitere } from './KapitalTexte';

/** Tooltip at the pointer in the capital chart: the balance at the end of a month and what happens in it */
export function KapitalTipp({ ui, bild, k, linie }: { ui: FpUi; bild: KapitalBild } & Stelle) {
	const r = bild.rows[k], { sim } = bild.linien[linie];
	return (
		<>
			<h4>
				Ende {monthLong(r.mi)}
				{bild.heutig && <small>in heutigem Geld</small>}
			</h4>
			{bild.vergleich ? <Szenarien ui={ui} bild={bild} mi={r.mi} linie={linie} /> : <Stand ui={ui} probe={bild.probe} r={r} />}
			<Geaendert sim={sim} mi={r.mi} />
			{/* One-time items are then already among the changes */}
			{!bild.vergleich && <Ereignisse r={r} ohneEinmalige={veraenderungen(sim).some((v) => v.mi === r.mi)} />}
		</>
	);
}

/** In the comparison: every visible scenario, and why the line at the pointer is higher or lower than the shown one */
function Szenarien({ ui, bild, mi, linie }: { ui: FpUi; bild: KapitalBild; mi: number; linie: number }) {
	const [{ sim }] = bild.linien, amZeiger = bild.linien[linie].sim;
	const u = linie ? unterschied(sim, amZeiger, mi, ui.personName) : null;
	const rest = u ? sum(u.ursachen.slice(4), (x) => x.betrag) : 0;
	return (
		<>
			{ui.App.data!.szenarien.map((s) => {
				const da = bild.linien.find((l) => l.sim.sz.id === s.id);
				if (!da) return null;
				const row = zeileVon(da.sim, mi);
				const name = (
					<>
						<span className="sw" style={{ background: szColor(s) }} />
						{s.name}
					</>
				);
				return <TippZeile key={s.id} label={name} wert={row ? eur(row.saldo) : '–'} klasse={da.sim === amZeiger ? 'main' : ''} />;
			})}
			{u && (
				<>
					<div className="tt-sep" />
					<div className="tt-ev sa-tt-kopf">
						„{amZeiger.sz.name}“ {Math.abs(u.diff) < 1 ? 'liegt gleichauf mit' : `hat ${eur(Math.abs(u.diff))} ${u.diff > 0 ? 'mehr' : 'weniger'} als`} „{sim.sz.name}“
					</div>
					{u.ursachen.slice(0, 4).map((x, i) => (
						<GrundZeile key={i} name={x.name} wert={eur(x.betrag, { sign: true })} ton={x.betrag < 0 ? 'neg' : 'pos'} />
					))}
					{Math.abs(rest) >= 1 && <TippZeile label="Übriges" wert={eur(rest, { sign: true })} klasse="sa-grund faint" />}
				</>
			)}
		</>
	);
}

function GrundZeile({ name, wert, ton }: { name: string; wert: string; ton: string }) {
	return (
		<div className="tt-row sa-grund">
			<span>{name}</span>
			<b className={ton}>{wert}</b>
		</div>
	);
}

/** The balance with everything that belongs to it */
function Stand({ ui, probe, r }: { ui: FpUi; probe: Sim | null; r: SimRow }) {
	const { App } = ui, { sim, nominal, heutig, meilensteine } = ui.anzeige()!;
	const durchgespielt = probe && zeileVon(probe, r.mi);
	const { depot } = sim.sz;
	return (
		<>
			<TippZeile label="Kapital" wert={eur(r.saldo)} klasse="main" />
			{/* The respective other kind of money right below: what the number is worth today, or what will then be in the account */}
			{heutig ? <TippZeile label="Auf dem Konto steht dann" wert={eur(zeileVon(nominal, r.mi)!.saldo)} /> : !!sim.iM && r.mi >= nowIdx() && <TippZeile label="In heutigem Geld" wert={eur(r.real)} />}
			{meilensteine?.liste
				.filter((m) => m.mi === r.mi)
				.map((m) => (
					<div key={m.key} className="tt-ev sa-tt-ms">
						Meilenstein: {m.titel}
					</div>
				))}
			{durchgespielt && (
				<TippZeile
					label={
						<>
							<span className="sw sa-probe" />
							Durchgespielt
						</>
					}
					wert={
						<>
							{eur(durchgespielt.saldo)} <span className="faint">({eur(durchgespielt.saldo - r.saldo, { sign: true })})</span>
						</>
					}
				/>
			)}
			<Bandzeile ui={ui} k={r.mi - sim.start} mi={r.mi} />
			{depot && (
				<>
					<TippZeile label="davon Depot" wert={eur(r.depot)} />
					<TippZeile label="davon Sparkonto" wert={eur(r.spar)} />
				</>
			)}
			<TippZeile label="Überschuss im Monat" wert={eur(r.ueberschuss, { sign: true })} />
			<TippZeile label="Einnahmen" wert={eur(r.zu)} />
			<TippZeile label="Ausgaben" wert={r.ab ? '−' + eur(r.ab) : eur(0)} />
			{r.zins >= 1 && <TippZeile label="Zinsen" wert={eur(r.zins, { sign: true })} />}
			{r.steuer >= 1 && <TippZeile label="Steuern auf Zinsen und Gewinne" wert={'−' + eur(r.steuer)} />}
			{Math.abs(r.depotZu) >= 0.5 && <TippZeile label={r.depotZu > 0 ? 'Ins Depot' : 'Aus dem Depot zurück'} wert={eur(Math.abs(r.depotZu))} />}
			{r.depotVerkauf >= 0.5 && <TippZeile label={depot?.halten ? 'Aus dem Depot, das Sparkonto bleibt' : 'Aus dem Depot, weil das Sparkonto nicht reicht'} wert={eur(r.depotVerkauf)} />}
			{r.werte > 0.5 && <TippZeile label="Vermögenswerte" wert={eur(r.werte)} />}
			{r.schuld > 0.5 && <TippZeile label="Restschuld Kredite" wert={'−' + eur(r.schuld)} />}
			{(r.schuld > 0.5 || r.werte > 0.5) && <TippZeile label={r.werte > 0.5 ? 'Gesamtvermögen' : 'Nach Abzug der Schulden'} wert={eur(r.saldo - r.schuld + r.werte)} />}
			{r.ist !== null && <Istzeilen r={r} diff={App.sollIst?.punkte.find((p) => p.mi === r.mi)?.diff} geld={ui.geld} />}
		</>
	);
}

/** Where 8 of 10 paths with a fluctuating investment account end up */
function Bandzeile({ ui, k, mi }: { ui: FpUi; k: number; mi: number }) {
	const { band, bandZeigen, sim } = ui.App;
	if (!bandZeigen || !band || k < band.ab || k >= band.p10.length) return null;
	const name = (
		<>
			<span className="sw sa-band" style={{ background: szColor(sim!.sz) }} />8 von 10 Verläufen
		</>
	);
	return <TippZeile label={name} wert={`${eur(ui.geld(band.p10[k], mi))} bis ${eur(ui.geld(band.p90[k], mi))}`} />;
}

function Istzeilen({ r, diff, geld }: { r: SimRow; diff: number | undefined; geld: FpUi['geld'] }) {
	return (
		<>
			<TippZeile label="Ist-Stand" wert={eur(r.ist)} />
			{r.istDepot !== null && r.istSpar !== null && <TippZeile label="davon Depot" wert={eur(r.istDepot)} />}
			{diff !== undefined && <TippZeile label="Abweichung zum Plan" wert={eur(geld(diff, r.mi), { sign: true })} klasse={diff < 0 ? 'neg' : ''} />}
		</>
	);
}

/** What happens in this month, otherwise what last changed the line */
function Geaendert({ sim, mi }: { sim: Sim; mi: number }) {
	const alle = veraenderungen(sim), v = alle.find((x) => x.mi === mi);
	if (v) {
		const mehr = v.gruende.length - 4;
		return (
			<>
				<div className="tt-sep" />
				<div className="tt-ev sa-tt-kopf">Das ändert sich</div>
				{v.gruende.slice(0, 4).map((g, i) => (
					<GrundZeile key={i} name={g.text} wert={betragText(g)} ton={g.betrag < -1 ? 'neg' : g.betrag > 1 ? 'pos' : ''} />
				))}
				{mehr > 0 && <div className="tt-ev faint">und {weitere(mehr)}</div>}
				{jeMonat(v) && <div className="tt-ev faint">{danachText(v)}</div>}
			</>
		);
	}
	const z = zuletzt(alle, mi - sim.start);
	if (!z) return null;
	return (
		<>
			<div className="tt-sep" />
			<div className="tt-ev faint">
				Zuletzt im {monthShort(z.mi)}: {z.gruende.find((g) => !g.einmalig)?.text} ({eur(z.proMonat, { sign: true })} im Monat)
			</div>
		</>
	);
}

/** One-time and infrequent payments of a month, goals, adjustment and note; also in the chart "Einnahmen und Ausgaben" */
export function Ereignisse({ r, ohneEinmalige = false }: { r: SimRow; ohneEinmalige?: boolean }) {
	const zahlungen = r.items.filter((i) => (i.r === 0 && !ohneEinmalige) || i.r >= 6), korrektur = !ohneEinmalige && r.korr;
	if (!zahlungen.length && !r.etappen.length && !korrektur && !r.umb && !r.notiz) return null;
	return (
		<>
			<div className="tt-sep" />
			{zahlungen.slice(0, 5).map((p, i) => (
				<div key={i} className="tt-ev">
					{p.name}: {p.art === 'einnahme' ? '+' : '−'}
					{eur(p.betrag)}
				</div>
			))}
			{zahlungen.length > 5 && <div className="tt-ev faint">und {zahlungen.length - 5} weitere</div>}
			{r.etappen.map((e) => (
				<div key={e.id} className="tt-ev">
					Zieletappe: {e.name}, {eur(e.betrag)}
					{e.entnahme && ' (wird ausgegeben)'}
				</div>
			))}
			{!!korrektur && <div className="tt-ev">Korrektur: {eur(korrektur, { sign: true })}</div>}
			{!!r.umb && (
				<div className="tt-ev">
					{r.umb > 0 ? 'Vom' : 'Ans'} {RUECKLAGENKONTO} umgebucht: {eur(r.umb, { sign: true })}
				</div>
			)}
			{r.notiz && <div className="tt-ev faint">{r.notiz}</div>}
		</>
	);
}
