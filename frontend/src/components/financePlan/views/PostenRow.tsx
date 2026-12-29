import { eur, monthLong, monthShort, pctSatz, ymToIdx } from '$lib/financePlan/format';
import { rhythmusLabel, type Posten } from '$lib/financePlan/model';
import type { FpUi } from '../ui';
import { PlanZeile, ZeileKnoepfe, ZeileSchalter } from './zeile';

/** „Gemeinsam, Wohnen, Konto: Haushalt, monatlich ab Jan 2027 …“ */
function beschreibung(ui: FpUi, p: Posten): string {
	const sim = ui.App.sim!;
	const r = +p.rhythmus, s = ymToIdx(p.start);
	const parts: string[] = [];
	if (p.person) parts.push(ui.personName(p.person));
	if (p.kategorie) parts.push(p.kategorie);
	if (p.konto && p.art === 'ausgabe') parts.push(`Konto: ${p.konto}`);
	if (r === 0) parts.push(`im ${monthLong(s)}`);
	else {
		let z = `${rhythmusLabel(r)} ${s < sim.start ? 'seit' : 'ab'} ${monthShort(s)}`;
		if (p.ende) z += ` bis ${monthShort(ymToIdx(p.ende))}`;
		const rx = sim.rp && p.person && p.art === 'einnahme' ? sim.rp.byW[p.person] : null;
		if (rx && (!p.ende || ymToIdx(p.ende) >= rx.ab)) z += `, endet mit der Rente ${monthShort(rx.ab)}`;
		parts.push(z);
		if (p.wieInflation) parts.push(`+${pctSatz(+ui.S().grund.inflation || 0)} pro Jahr (wie Inflation)`);
		else if (p.steigerung) parts.push(`${p.steigerung > 0 ? '+' : '−'}${pctSatz(Math.abs(p.steigerung))} pro Jahr`);
	}
	if (p.notiz) parts.push(p.notiz);
	return parts.join(', ');
}

/* A row in the planning: switch, name with description, amount and actions */
export function PostenRow({ ui, p }: { ui: FpUi; p: Posten }) {
	const r = +p.rhythmus;
	const oeffnen = () => ui.tun.postenPanel(p);
	return (
		<PlanZeile className={`row-item ${p.aktiv ? '' : 'inactive'}`} onOeffnen={oeffnen}>
			<ZeileSchalter ui={ui} art="posten" x={p} />{' '}
			<div className="ri-main">
				<span className="ri-name">{p.name}</span>
				<span className="ri-meta">{beschreibung(ui, p)}</span>
			</div>
			<div className={`ri-amount ${p.art === 'einnahme' ? 'pos' : ''}`}>
				{p.art === 'einnahme' ? '+' : '−'}
				{eur(p.betrag)}
				{r > 1 && <small>≈ {eur(p.betrag / r)} pro Monat</small>}
			</div>
			<ZeileKnoepfe ui={ui} art="posten" id={p.id} name={p.name} onOeffnen={oeffnen} />
		</PlanZeile>
	);
}
