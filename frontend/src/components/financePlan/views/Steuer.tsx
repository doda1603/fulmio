import { t } from '@lingui/core/macro';
import type { FpUi } from '../ui';
import { HeutigSchalter } from './HeutigSchalter';

function schalter(ui: FpUi) {
	const { App } = ui, szs = App.data!.szenarien, act = ui.S();
	// In the comparison, a switch also applies if only another scenario has inflation, loans or assets
	const v = ui.vergleich(), gesamt = !!v && !v.leer && v.gesamtMoeglich;
	const werte = (act.werte ?? []).some((w) => w.aktiv) || gesamt;
	return {
		opts: ui.rangeOptions(),
		mehrere: szs.length > 1,
		inflation: !!act.grund.inflation || (App.compare && szs.some((s) => !!s.grund.inflation)),
		schulden: werte || (act.kredite ?? []).some((k) => k.aktiv),
		werte,
		band: !!App.band && !App.compare,
	};
}

/* Period and switches of the overview. They are in the markup twice, only one is ever visible (finanzplan.css):
   in the row above the tab (`kopf`), and on the phone in the card right below the chart (`karte`). */
export function Steuer({ ui, wo }: { ui: FpUi; wo: 'kopf' | 'karte' }) {
	const { App, tun } = ui;
	const z = schalter(ui);
	return (
		<div className={`sa-steuer ${wo}`}>
			<div className="segmented" role="group" aria-label={t`Zeitraum`}>
				{z.opts.map((o) => (
					<button key={o.v} aria-pressed={App.range === o.v} onClick={() => tun.zeige({ range: o.v })}>
						{o.label}
					</button>
				))}
			</div>
			{z.mehrere && (
				<label className="toggle">
					<input type="checkbox" checked={App.compare} onChange={(e) => tun.zeige({ compare: e.target.checked, vergleichMonat: null })} />
					<span className="track" />
					{t`Szenarien vergleichen`}
				</label>
			)}
			{z.inflation && <HeutigSchalter ui={ui} />}
			{z.schulden && (
				<label className="toggle" title={z.werte ? t`Kapital plus Vermögenswerte minus Schulden` : undefined}>
					<input type="checkbox" checked={App.schulden} onChange={(e) => tun.zeige({ schulden: e.target.checked })} />
					<span className="track" />
					{z.werte ? t`Gesamtvermögen` : t`Schulden abziehen`}
				</label>
			)}
			{z.band && (
				<label className="toggle" title={t`In 8 von 10 Verläufen mit schwankendem Depot landet das Kapital in diesem Band`}>
					<input type="checkbox" checked={App.bandZeigen} onChange={(e) => tun.zeige({ bandZeigen: e.target.checked })} />
					<span className="track" />
					{t`Bandbreite zeigen`}
				</label>
			)}
		</div>
	);
}
