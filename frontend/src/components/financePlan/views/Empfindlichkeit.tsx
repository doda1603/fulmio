import { t } from '@lingui/core/macro';
import { useState } from 'react';
import type { EmpfMass, Seite } from '$lib/financePlan/empfindlichkeit';
import { eur, monthLong, monthShort } from '$lib/financePlan/format';
import { useErstmals } from '../diagramm';
import type { FpUi } from '../ui';
import { mitFinger } from '../zeiger';
import { HeutigTag } from './HeutigTag';
import { eigene } from './stile';

type Daten = NonNullable<ReturnType<FpUi['empfindlichkeit']>>;

const LABEL: Record<EmpfMass, string> = { kapital: t`Kapital`, puffer: t`Ruhestand`, frueh: t`Frühestens in Rente` };
const schlechter = (s: Seite) => s.besser < 0 || (s.besser === 0 && s.v < 0);

function planText(e: Daten): string {
	if (e.plan === null) return '';
	return e.mass === 'kapital' ? t`Plan: ${eur(e.plan)}` : e.mass === 'puffer' ? t`Plan: ${eur(e.plan)} Puffer` : t`Plan: ${monthShort(e.plan)}`;
}

const gemessen = (e: Daten) =>
	e.mass === 'kapital'
		? t`Kapital Ende ${monthLong(e.bis)}`
		: e.mass === 'puffer'
			? t`Puffer im Ruhestand, also was zu Rentenbeginn über den Bedarf hinaus da ist`
			: t`frühester Monat, ab dem das Geld bis zum Lebensende reicht`;

/* Overview: "Worauf es ankommt". For each assumption a bar to the left (worse than planned) and to the right (better),
   the strongest lever on top, measured by capital, by the buffer in retirement or by the earliest start of the pension.
   Calculation in $lib/financePlan/empfindlichkeit; a tap on a value plays it through in "Schnell durchspielen".
   No CSS of its own: finanzplan.css. */
export function Empfindlichkeit({ ui }: { ui: FpUi }) {
	const { tun } = ui;
	const erstmals = useErstmals('empfindlichkeit');
	/** With every other measure, the bars grow in once more */
	const [gewechselt, setGewechselt] = useState(false);
	const e = ui.empfindlichkeit();
	if (!e || !e.zeilen.length) return null;
	/** Share of the half track: the largest swing fills it, and so does "nicht mehr möglich" */
	const breite = (b: number) => `${e.max <= 0 ? 0 : isFinite(b) ? (Math.abs(b) / e.max) * 50 : 50}%`;
	const messen = (mass: EmpfMass) => {
		if (mass === e.mass) return;
		setGewechselt(true);
		tun.zeige({ empfMass: mass });
	};
	return (
		<section className="block sa-em" aria-labelledby="saEmKopf">
			<div className="block-head">
				<h2 id="saEmKopf">
					{t`Worauf es ankommt`}
					{e.mass !== 'frueh' && <HeutigTag ui={ui} />}
				</h2>
				{e.masse.length > 1 && (
					<div className="segmented" role="group" aria-label={t`Gemessen an`}>
						{e.masse.map((m) => (
							<button key={m} type="button" aria-pressed={e.mass === m} onClick={() => messen(m)}>
								{LABEL[m]}
							</button>
						))}
					</div>
				)}
			</div>
			<p className="sa-em-satz">{e.satz}</p>
			<div className="sa-em-achse" aria-hidden="true">
				<span />
				<i>{t`← schlechter`}</i>
				<b>{planText(e)}</b>
				<i>{t`besser →`}</i>
			</div>
			{/* The key is the position: if an assumption moves up, a moved bar would start growing from scratch */}
			<ol key={e.mass} className={`sa-em-liste ${erstmals || gewechselt ? 'auf' : ''}`} aria-label={t`Gemessen: ${gemessen(e)}`}>
				{e.zeilen.map((z, i) => (
					<li key={i} className="sa-em-zeile" style={eigene({ '--i': i })}>
						<span className="sa-em-name">
							{z.titel}
							<small>{z.hinweis}</small>
						</span>{' '}
						<span className="sa-em-links">
							{z.seiten.filter(schlechter).map((s) => (
								<Wert key={s.v} ui={ui} titel={z.titel} s={s} />
							))}
						</span>{' '}
						<span className="sa-em-spur" aria-hidden="true">
							<b className="sa-em-null" />
							{/* the longer bar first, so a shorter one on the same side lies on top */}
							{[...z.seiten]
								.sort((a, b) => Math.abs(b.besser) - Math.abs(a.besser))
								.map((s, j) => (
									// For keyboard and screen readers, the same values are on the left and right as buttons
									// eslint-disable-next-line jsx-a11y/click-events-have-key-events, jsx-a11y/no-static-element-interactions
									<i
										key={j}
										className={`sa-em-balken ${schlechter(s) ? 'schlechter' : 'besser'}`}
										style={schlechter(s) ? { right: '50%', width: breite(s.besser) } : { left: '50%', width: breite(s.besser) }}
										onClick={() => tun.empfDurchspielen(s.key, s.v)}
									/>
								))}
						</span>{' '}
						<span className="sa-em-rechts">
							{z.seiten
								.filter((s) => !schlechter(s))
								.map((s) => (
									<Wert key={s.v} ui={ui} titel={z.titel} s={s} />
								))}
						</span>
					</li>
				))}
			</ol>
			<p className="faint sa-em-fuss">
				{t`Jede Annahme für sich verschoben, alles andere wie geplant.`}{' '}
				{mitFinger() ? t`Tippe auf einen Wert, um ihn unten in „Schnell durchspielen“ zu sehen.` : t`Klick auf einen Wert, um ihn unten in „Schnell durchspielen“ zu sehen.`}
			</p>
		</section>
	);
}

function Wert({ ui, titel, s }: { ui: FpUi; titel: string; s: Seite }) {
	return (
		<button
			type="button"
			className={`sa-em-wert ${s.besser === 0 ? 'gleich' : schlechter(s) ? 'schlechter' : 'besser'}`}
			title={t`${titel}: ${s.text} durchspielen`}
			onClick={() => ui.tun.empfDurchspielen(s.key, s.v)}
		>
			<span>{s.text}</span>
			<b>{s.wirkung}</b>
		</button>
	);
}
