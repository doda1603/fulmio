import { t } from '@lingui/core/macro';
import { eur, monthShort, nowIdx, pctSatz, ymToIdx } from '$lib/financePlan/format';
import type { Vermoegenswert } from '$lib/financePlan/model';
import { verkaufVon, wertAm } from '$lib/financePlan/werte';
import type { FpUi } from '../ui';
import { PlanZeile, ZeileKnoepfe, ZeileSchalter } from './zeile';

/** "400.000 € im Jun 2027, +2 % pro Jahr, Verkauf im Jun 2037 für 466.000 €", on the right the value today or from when it counts */
function eckdaten(w: Vermoegenswert) {
	const s = ymToIdx(w.monat), ni = nowIdx();
	const v = verkaufVon(w);
	const steigerung = `${w.steigerung > 0 ? '+' : ''}${pctSatz(w.steigerung)}`;
	const kurz = [t`${eur(w.wert)} im ${monthShort(s)}`, t`${steigerung} pro Jahr`];
	if (v) {
		const monat = monthShort(v.mi), erloes = eur(v.erloes), kosten = w.kosten ? pctSatz(w.kosten) : '';
		if (v.mi < ni) kurz.push(kosten ? t`verkauft im ${monat} für ${erloes} nach ${kosten} Kosten` : t`verkauft im ${monat} für ${erloes}`);
		else kurz.push(kosten ? t`Verkauf im ${monat} für ${erloes} nach ${kosten} Kosten` : t`Verkauf im ${monat} für ${erloes}`);
	}
	const lang = [...kurz];
	if (w.notiz) lang.push(w.notiz);
	const betrag = s > ni ? { wert: w.wert, text: t`ab ${monthShort(s)}` } : v && v.mi <= ni ? { wert: 0, text: t`verkauft` } : { wert: wertAm(w, ni), text: t`heute` };
	return { kurz: kurz.join(', '), lang: lang.join(', '), betrag };
}

/* An asset in the planning: switch, name with key data, value today and actions (like KreditRow) */
export function WertRow({ ui, w }: { ui: FpUi; w: Vermoegenswert }) {
	const info = eckdaten(w);
	const oeffnen = () => ui.tun.wertPanel(w);
	return (
		<PlanZeile className={`row-item ${w.aktiv ? '' : 'inactive'}`} onOeffnen={oeffnen}>
			<ZeileSchalter ui={ui} art="wert" x={w} />{' '}
			<div className="ri-main">
				<span className="ri-name">{w.name}</span>
				<span className="ri-meta" title={info.lang}>
					{info.kurz}
				</span>
			</div>
			<div className="ri-amount">
				{eur(info.betrag.wert)}
				<small>{info.betrag.text}</small>
			</div>
			<ZeileKnoepfe ui={ui} art="wert" id={w.id} name={w.name} onOeffnen={oeffnen} />
		</PlanZeile>
	);
}
