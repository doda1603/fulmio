import { t } from '@lingui/core/macro';
import { eur, monthShort, nowIdx, pctSatz, ymToIdx } from '$lib/financePlan/format';
import { kreditPlan } from '$lib/financePlan/kredit';
import type { Kredit } from '$lib/financePlan/model';
import { anzeigeName } from '$lib/financePlan/namen';
import { anlageAus, sonderKurz, sonderVergleich } from '$lib/financePlan/sondertilgung';
import type { FpUi } from '../ui';
import { PlanZeile, ZeileKnoepfe, ZeileSchalter } from './zeile';

/** Short in the row: "320.000 € zu 3,5 % ab Jun 2027, getilgt Mai 2047 (oder: Schlussrate 16.000 € im Mär 2030), Zinsbindung bis Jun 2037", everything else in the tooltip */
function eckdaten(ui: FpUi, k: Kredit) {
	const plan = kreditPlan(k);
	const s = ymToIdx(k.start), ni = nowIdx();
	const kurz = [s < ni ? t`${eur(k.betrag)} zu ${pctSatz(k.zins)} seit ${monthShort(s)}` : t`${eur(k.betrag)} zu ${pctSatz(k.zins)} ab ${monthShort(s)}`];
	const lang: string[] = [];
	if (plan.schluss) {
		kurz.push(t`Schlussrate ${eur(plan.schluss.betrag)} im ${monthShort(plan.schluss.mi)}`);
		if (!plan.schluss.passt) lang.push(t`eingetragen sind ${eur(k.schluss)}, gerechnet wird mit dem, was dann noch offen ist`);
		lang.push(t`Zinsen insgesamt ${eur(plan.zinsen)}`);
	} else if (plan.waechst) kurz.push(t`die Rate deckt nicht einmal die Zinsen`);
	else if (plan.ende !== null) {
		kurz.push(t`getilgt ${monthShort(plan.ende)}`);
		lang.push(t`Zinsen insgesamt ${eur(plan.zinsen)}`);
	}
	if (s < ni && (plan.ende === null || plan.ende >= ni)) kurz.push(t`heute noch ${eur(plan.restAm(ni))} offen`);
	const an = plan.anschluss;
	if (k.zinsbindung) {
		const zb = ymToIdx(k.zinsbindung);
		if (an) {
			// Follow-up financing: new interest rate, the installment only if it changes
			kurz.push(
				k.anschlussRate
					? t`Zinsbindung bis ${monthShort(zb)}, danach ${pctSatz(an.zins)} und ${eur(an.rate)} Rate`
					: t`Zinsbindung bis ${monthShort(zb)}, danach ${pctSatz(an.zins)}`,
			);
			lang.push(t`Ende der Zinsbindung ${monthShort(zb)}: noch ${eur(an.rest)} offen`);
			if (an.waechst) kurz.push(t`danach deckt die Rate nicht einmal die Zinsen`);
		} else if (plan.ende === null || zb < plan.ende) {
			kurz.push(t`Zinsbindung bis ${monthShort(zb)}`);
			lang.push(t`Ende der Zinsbindung ${monthShort(zb)}: noch ${eur(plan.restAm(zb))} offen, danach wie bisher gerechnet`);
		}
	}
	if (k.sonder) {
		lang.push(t`Sondertilgung ${eur(k.sonder)} im Jahr`);
		// Is it worth more than the scenario's investment? Details in the panel
		const sv = sonderVergleich(k, anlageAus(ui.S()));
		if (sv) lang.push(sonderKurz(sv));
	}
	if (k.aufsKonto) lang.push(t`Auszahlung aufs Sparkonto`);
	if (k.konto) lang.push(t`Konto: ${anzeigeName(k.konto)}`);
	if (k.notiz) lang.push(k.notiz);
	// The installment that applies right now: the new one after the fixed-interest period
	const rate = an && ni >= an.ab ? an.rate : k.rate;
	return { kurz: kurz.join(', '), lang: [...kurz, ...lang].join(', '), rate };
}

/* A loan in the planning: switch, name with key data, installment and actions (like PostenRow) */
export function KreditRow({ ui, k }: { ui: FpUi; k: Kredit }) {
	const info = eckdaten(ui, k);
	const oeffnen = () => ui.tun.kreditPanel(k);
	return (
		<PlanZeile className={`row-item ${k.aktiv ? '' : 'inactive'}`} onOeffnen={oeffnen}>
			<ZeileSchalter ui={ui} art="kredit" x={k} />{' '}
			<div className="ri-main">
				<span className="ri-name">{k.name}</span>
				<span className="ri-meta" title={info.lang}>
					{info.kurz}
				</span>
			</div>
			<div className="ri-amount">
				−{eur(info.rate)}
				<small>{t`pro Monat`}</small>
			</div>
			<ZeileKnoepfe ui={ui} art="kredit" id={k.id} name={k.name} onOeffnen={oeffnen} />
		</PlanZeile>
	);
}
