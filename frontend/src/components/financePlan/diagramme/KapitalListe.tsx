import { plural, t } from '@lingui/core/macro';
import type { ReactNode } from 'react';
import { eur, monthLong } from '$lib/financePlan/format';
import { unterschied, type Unterschied, type Veraenderung } from '$lib/financePlan/veraenderungen';
import type { FpUi } from '../ui';
import { HeutigTag } from '../views/HeutigTag';
import { mitFinger } from '../zeiger';
import type { Kapital } from './Kapital';
import type { KapitalBild, Linie, Stelle } from './KapitalBild';
import { betragText, danachText, jeMonat, richtung } from './KapitalTexte';

/** Below the capital chart: what the numbers in it mean, or why the scenarios drift apart */
export function KapitalListe({ ui, kapital }: { ui: FpUi; kapital: Kapital }) {
	const { bild, stelle } = kapital;
	if (!bild) return null;
	const mi = stelle && bild.rows[stelle.k].mi;
	if (!bild.vergleich) {
		if (!bild.marken.length) return null;
		return (
			<div className="sa-was" id="capWas">
				<h3>
					{t`Was die Linie verändert`}
					<HeutigTag ui={ui} />
				</h3>
				<ol>
					{bild.marken.map(({ v }, i) => (
						<Eintrag key={v.mi} kapital={kapital} stelle={{ k: v.mi - bild.achse.start, linie: 0 }} an={v.mi === mi}>
							<VeraenderungZeile v={v} nr={i + 1} />
						</Eintrag>
					))}
				</ol>
				<OhneNummer n={bild.veraenderungen - bild.marken.length} />
			</div>
		);
	}
	// With only one other line, the bridge under "Im Vergleich" explains the gap more precisely
	if (bild.linien.length < 3) return null;
	return (
		<div className="sa-was" id="capWas">
			<h3>
				{t`Warum die Linien auseinanderlaufen`}
				<HeutigTag ui={ui} />
			</h3>
			<Unterschiede kapital={kapital} bild={bild} liste={unterschiede(ui, bild)} />
		</div>
	);
}

/** An entry shows its position in the chart; a click brings it into view for that */
function Eintrag({ kapital, stelle, an, children }: { kapital: Kapital; stelle: Stelle; an: boolean; children: ReactNode }) {
	const zeigen = () => kapital.zeige(stelle);
	return (
		<li>
			<button
				type="button"
				className={an ? 'an' : undefined}
				onMouseEnter={zeigen}
				onFocus={zeigen}
				onMouseLeave={kapital.weg}
				onBlur={kapital.weg}
				// A press outside the chart removes the tooltip, with the mouse on the entry it should stay
				onPointerDown={(ev) => ev.pointerType === 'mouse' && zeigen()}
				onClick={() => kapital.springe(stelle)}
			>
				{children}
			</button>
		</li>
	);
}

function VeraenderungZeile({ v, nr }: { v: Veraenderung; nr: number }) {
	const ton = richtung(v), monatlich = jeMonat(v), [erster, ...andere] = v.gruende;
	const dazu = andere.slice(0, 2).map((g) => `${g.text} (${betragText(g)})`).join(', ');
	return (
		<>
			<span className={`sa-nr ${ton}`}>{nr}</span>
			<span className="sa-was-text">
				<small>{monthLong(v.mi)}</small>
				<b>{erster.text}</b>
				{dazu && <small>{andere.length > 2 ? plural(andere.length - 2, { one: `Dazu: ${dazu} und eine weitere`, other: `Dazu: ${dazu} und # weitere` }) : t`Dazu: ${dazu}`}</small>}
				{monatlich && <small>{danachText(v)}</small>}
			</span>
			<span className={`sa-was-wert ${ton}`}>
				{monatlich ? eur(v.proMonat, { sign: true }) : Math.abs(v.einmalig) < 1 ? t`±0 €` : eur(v.einmalig, { sign: true })}
				<small>{monatlich ? t`im Monat` : Math.abs(v.einmalig) < 1 ? t`gleicht sich aus` : t`einmalig`}</small>
			</span>
		</>
	);
}

/** Changes that have no room next to the most important ones */
function OhneNummer({ n }: { n: number }) {
	if (n <= 0) return null;
	const wo = mitFinger()
		? plural(n, { one: 'Eine weitere Veränderung steht im Hinweis, wenn du auf die Linie tippst.', other: '# weitere Veränderungen stehen im Hinweis, wenn du auf die Linie tippst.' })
		: plural(n, { one: 'Eine weitere Veränderung steht im Hinweis, wenn du über die Linie fährst.', other: '# weitere Veränderungen stehen im Hinweis, wenn du über die Linie fährst.' });
	return (
		<p className="faint">
			{wo} {t`Ein kürzerer Zeitraum zeigt mehr davon.`}
		</p>
	);
}

/** Per scenario, the gap to the shown one at the end of the period and where it comes from */
function unterschiede(ui: FpUi, { linien: [haupt, ...andere], rows }: KapitalBild) {
	const { mi } = rows[rows.length - 1];
	return andere
		.map((l, i) => ({ l, linie: i + 1, u: unterschied(haupt.sim, l.sim, Math.min(mi, l.sim.rows[l.sim.rows.length - 1].mi), ui.personName) }))
		.sort((a, b) => b.u.diff - a.u.diff);
}

function Unterschiede({ kapital, bild, liste }: { kapital: Kapital; bild: KapitalBild; liste: ReturnType<typeof unterschiede> }) {
	const letzter = bild.rows.length - 1;
	return (
		<>
			<p className="faint">
				{t`Kapital Ende ${monthLong(bild.rows[letzter].mi)}, verglichen mit „${bild.linien[0].sim.sz.name}“.`} {mitFinger() ? t`Tippe auf eine Linie, um den Stand in jedem Monat zu sehen.` : t`Fahr über eine Linie, um den Stand in jedem Monat zu sehen.`}
			</p>
			<ul>
				{liste.map(({ l, linie, u }) => (
					<Eintrag key={l.sim.sz.id} kapital={kapital} stelle={{ k: letzter, linie }} an={kapital.stelle?.linie === linie}>
						<UnterschiedZeile l={l} u={u} />
					</Eintrag>
				))}
			</ul>
		</>
	);
}

function UnterschiedZeile({ l, u }: { l: Linie; u: Unterschied }) {
	return (
		<>
			<span className="sa-sw" style={{ background: l.farbe }} />
			<span className="sa-was-text">
				<b>{l.sim.sz.name}</b>
				{u.ursachen.length ? (
					<span className="sa-gruende">
						{u.ursachen.slice(0, 4).map((x, i) => (
							<small key={i}>
								<i className={x.betrag < 0 ? 'neg' : 'pos'}>{eur(x.betrag, { sign: true })}</i> {x.name}
								{x.teile.length > 0 && ` (${x.teile.join(', ')})`}
							</small>
						))}
					</span>
				) : (
					<small>{t`Kein Unterschied.`}</small>
				)}
			</span>
			<span className={`sa-was-wert ${u.diff > 1 ? 'plus' : u.diff < -1 ? 'minus' : 'gleich'}`}>{Math.abs(u.diff) < 1 ? t`gleich` : eur(u.diff, { sign: true })}</span>
		</>
	);
}
