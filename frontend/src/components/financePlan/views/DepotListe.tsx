import { t } from '@lingui/core/macro';
import { eur, monthShort, nowIdx, pctSatz, ymToIdx } from '$lib/financePlan/format';
import type { DepotPlan } from '$lib/financePlan/model';
import { notgroschenAm } from '$lib/financePlan/simulate';
import type { FpUi } from '../ui';
import { Zeichen } from '../Zeichen';
import { PlanZeile, ZeileKnoepfe } from './zeile';

const zeitraum = (p: DepotPlan) => (p.bis ? t`${monthShort(ymToIdx(p.von))} bis ${monthShort(ymToIdx(p.bis))}` : t`ab ${monthShort(ymToIdx(p.von))}, offen`);

function zusammenstellen(ui: FpUi) {
	const sz = ui.S(), sim = ui.App.sim!, dp = sz.depot;
	if (!dp) return null;
	const ni = nowIdx();
	const row = (mi: number) => sim.rows.find((r) => r.mi === mi);
	const jetzt = row(ni) ?? (ni < sim.start ? null : sim.rows[sim.rows.length - 1]);
	/** First month from `mi` at whose end the emergency fund is in the savings account (null: never in the plan) */
	const vollAb = (mi: number) => sim.rows.find((r) => r.mi >= mi && r.spar >= notgroschenAm(sim, r.mi) - 0.5)?.mi ?? null;
	const ab = Math.max(ni, sim.start);
	const voll = dp.notgroschen ? vollAb(ab) : ab;
	const notgroschen = eur(dp.notgroschen);
	const depotMeta = [
		t`Startstand ${eur(dp.start)} im ${monthShort(sim.start)}`,
		t`Rendite ${pctSatz(dp.rendite)} pro Jahr`,
		jetzt && ni >= sim.start ? t`Ende ${monthShort(jetzt.mi)} ${eur(jetzt.depot)}` : '',
		!dp.notgroschen
			? ''
			: voll === null
				? t`Notgroschen ${notgroschen}, wird im Plan nicht voll`
				: voll > ab
					? t`Notgroschen ${notgroschen}, voll im ${monthShort(voll)}`
					: t`Notgroschen ${notgroschen}`,
		dp.halten ? t`Sparkonto wird nicht angetastet` : '',
	].filter(Boolean).join(', ');
	const plaene = [...dp.plaene].sort((a, b) => ymToIdx(a.von) - ymToIdx(b.von));
	/** "gerade 250 € im Monat": in the current month or in the first month of the period */
	const betrag = (p: DepotPlan) => {
		const von = ymToIdx(p.von), bis = p.bis ? ymToIdx(p.bis) : Infinity;
		if (bis < ni) return null;
		const mi = Math.max(von, ni, sim.start);
		const r = row(mi);
		if (!r || mi > bis) return null;
		const wert = (Math.max(0, r.sparrate) * p.anteil) / 100;
		// The emergency fund is not full yet: less goes in until it is
		const gebremst = !!dp.notgroschen && r.depotFest === null && r.depotZu < wert - 0.5;
		return { mi, wert, jetzt: mi === ni, gebremst, voll: gebremst ? vollAb(mi) : null };
	};
	return { depotMeta, wert: jetzt ? jetzt.depot : dp.start, plaene: plaene.map((p) => ({ p, b: betrag(p), vorbei: !!p.bis && ymToIdx(p.bis) < ni })) };
}

type Zeitraum = NonNullable<ReturnType<typeof zusammenstellen>>['plaene'][number];

function planMeta({ p, b }: Zeitraum): string {
	if (!b) return zeitraum(p);
	return [
		zeitraum(p),
		b.jetzt ? t`Betrag gerade` : t`Betrag im ${monthShort(b.mi)}`,
		!b.gebremst ? '' : b.voll === null ? t`der Notgroschen füllt sich erst` : t`bis ${monthShort(b.voll)} füllt sich erst der Notgroschen`,
	].filter(Boolean).join(', ');
}

/* Planning: investment account next to the savings account. One row for the account (opening balance, return, balance
   today), below it for each period the share of the savings rate that goes in. Edited in the panel. */
export function DepotListe({ ui }: { ui: FpUi }) {
	const { tun } = ui;
	const v = zusammenstellen(ui);
	return (
		<section className="liste">
			<div className="liste-head">
				<h2>{t`Depot`}</h2>
				<button className="btn sm" onClick={() => (v ? tun.depotPlanPanel(null) : tun.depotPanel())}>
					<Zeichen name="plus" /> {v ? t`Zeitraum` : t`Depot`}
				</button>
			</div>
			{v ? (
				<>
					<PlanZeile className="row-item sa-ohne-schalter" onOeffnen={tun.depotPanel}>
						<div className="ri-main">
							<span className="ri-name">{t`Depot`}</span>
							<span className="ri-meta">{v.depotMeta}</span>
						</div>
						<div className="ri-amount">
							{eur(v.wert)}
							<small>{t({ message: 'Stand', context: 'balance' })}</small>
						</div>
						<div className="ri-actions">
							<button className="icon-btn sm" title={t`Bearbeiten`} aria-label={t`Depot bearbeiten`} onClick={tun.depotPanel}>
								<Zeichen name="edit" />
							</button>
						</div>
					</PlanZeile>
					{v.plaene.map((x) => (
						<PlanZeile key={x.p.id} className={`row-item sa-ohne-schalter ${x.vorbei ? 'inactive' : ''}`} onOeffnen={() => tun.depotPlanPanel(x.p)}>
							<div className="ri-main">
								<span className="ri-name">{t`${pctSatz(x.p.anteil)} der Sparrate`}</span>
								<span className="ri-meta">{planMeta(x)}</span>
							</div>
							<div className="ri-amount">
								{x.b ? eur(x.b.wert) : pctSatz(x.p.anteil)}
								<small>{x.b ? t`im Monat` : t`ins Depot`}</small>
							</div>
							<ZeileKnoepfe ui={ui} art="depot-plan" id={x.p.id} name={t({ message: 'Zeitraum', context: 'in a sentence' })} onOeffnen={() => tun.depotPlanPanel(x.p)} />
						</PlanZeile>
					))}
					{!v.plaene.length && <p className="empty-note">{t`Noch kein Zeitraum: Es geht nichts ins Depot. Leg fest, ab wann wie viel Prozent der Sparrate hineingehen.`}</p>}
				</>
			) : (
				<p className="empty-note">{t`Ein Teil der Sparrate geht jeden Monat in ETFs oder Gold, der Rest bleibt auf dem Sparkonto. Das Depot bekommt eine eigene Rendite.`}</p>
			)}
		</section>
	);
}
