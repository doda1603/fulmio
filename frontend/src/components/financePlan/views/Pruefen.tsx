import { plural, t } from '@lingui/core/macro';
import type { FpUi } from '../ui';
import { Zeichen } from '../Zeichen';

/** From five notices on, four first, the rest at the push of a button (App.zu, like the collapsible inputs) */
const ZEIGEN = 4;

/* Overview: "Plan prüfen". For each notice a card with a traffic light, a sentence, a button to where it can be changed,
   and "Passt so" to hide it per scenario and device. Below, in one line, what is fine.
   Calculation in $lib/financePlan/pruefen. No CSS of its own: finanzplan.css. */
export function Pruefen({ ui }: { ui: FpUi }) {
	const { tun } = ui;
	const d = ui.pruefen();
	if (!d || !(d.offen.length || d.gruen.length || d.weg.length)) return null;
	const rot = d.offen.filter((p) => p.ampel === 'rot').length;
	const gelb = d.offen.filter((p) => p.ampel === 'gelb').length;
	const kopf = rot || gelb ? [rot ? t`${rot} kritisch` : '', gelb ? plural(gelb, { one: '# Hinweis', other: '# Hinweise' }) : ''].filter(Boolean).join(', ') : t`Nichts aufgefallen`;
	const viele = d.offen.length > ZEIGEN + 1;
	const zu = ui.App.zu.pruefen ?? true;
	const sichtbar = zu && viele ? d.offen.slice(0, ZEIGEN) : d.offen;
	return (
		<section className="block sa-pr" aria-labelledby="saPrKopf">
			<div className="block-head">
				<h2 id="saPrKopf">{t`Plan prüfen`}</h2>
				<p className={rot ? 'sa-pr-rot' : ''}>{kopf}</p>
			</div>
			{d.offen.length > 0 && (
				<>
					<ul className="sa-pr-liste">
						{sichtbar.map((p) => (
							<li key={p.id} className={`sa-pr-punkt ${p.ampel}`}>
								<span className="sa-pr-ampel">
									<Zeichen name="warn" className="sa-pr-symbol" />
									<span className="visually-hidden">{p.ampel === 'rot' ? t`Kritisch:` : t`Hinweis:`}</span>
								</span>{' '}
								<div className="sa-pr-text">
									<b>{p.titel}</b>
									<p>{p.satz}</p>
									<div className="sa-pr-knoepfe">
										{p.ziel && (
											<button className="btn sm" type="button" onClick={() => tun.pruefGehe(p.id)}>
												{p.ziel.text}
											</button>
										)}
										<button className="btn sm quiet" type="button" title={t`Für „${ui.S().name}“ auf diesem Gerät nicht mehr zeigen`} onClick={() => tun.pruefAusblenden(p.id)}>
											{t`Passt so`}
										</button>
									</div>
								</div>
							</li>
						))}
					</ul>{' '}
					{viele && (
						<button className="btn sm quiet sa-pr-mehr" type="button" aria-expanded={!zu} onClick={() => tun.klappen('pruefen', !zu)}>
							{zu ? t`${d.offen.length - ZEIGEN} weitere Hinweise zeigen` : t`Weniger zeigen`}
						</button>
					)}
				</>
			)}{' '}
			{(d.gruen.length > 0 || d.weg.length > 0) && (
				<p className="sa-pr-gruen">
					<Zeichen name="ok" className="sa-pr-symbol" />
					<span>
						{d.offen.length ? t`Außerdem geprüft:` : t`Geprüft:`} {d.gruen.map((p) => p.titel).join(' · ')}
						{d.weg.length > 0 && (
							<>
								{d.gruen.length ? ' · ' : ''}
								<button className="sa-link" type="button" onClick={tun.pruefZeigen}>
									{t`${d.weg.length} ausgeblendet, wieder zeigen`}
								</button>
							</>
						)}
					</span>
				</p>
			)}
		</section>
	);
}
