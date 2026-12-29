import { plural, t } from '@lingui/core/macro';
import type { Ref } from 'react';
import { qn, type OffeneUebernahme } from '$lib/financePlan/sitzung';
import { useUi } from './ui';

/** The bar at the bottom: what was changed only here, with a suggestion, a selection and "Nur hier" */
export function UebernahmeLeiste({ ref }: { ref: Ref<HTMLDivElement> }) {
	const { uebernahmen } = useUi();
	return (
		<div className="sa-ueb" id="saUeb" role="region" aria-label={t`In andere Szenarien übernehmen`} hidden={!uebernahmen.length} ref={ref}>
			{uebernahmen.length > 0 && <Inhalt x={uebernahmen[0]} danach={uebernahmen.slice(1)} />}
		</div>
	);
}

/** Suggested per part is where the same thing was there before; open is where there is still something to do */
function vorschlag({ es }: OffeneUebernahme) {
	const zu = es.flatMap((e) => e.ziele.filter((z) => z.stand !== 'schon'));
	const vor = new Set(zu.filter((z) => z.vor).map((z) => z.id));
	return { vor: [...vor], ueberall: zu.every((z) => z.vor), bleiben: [...new Set(zu.map((z) => z.id))].filter((id) => !vor.has(id)) };
}

function Inhalt({ x, danach }: { x: OffeneUebernahme; danach: OffeneUebernahme[] }) {
	const { App, szName, tun } = useUi();
	const { vor, ueberall, bleiben } = vorschlag(x), andere = App.data!.szenarien.length - 1;
	const mehr = x.es.length - 1;
	const label = !vor.length ? '' : ueberall && vor.length === andere && andere > 1 ? t`In alle übernehmen` : vor.length === 1 ? t`In „${szName(vor[0])}“ übernehmen` : t`In ${vor.length} Szenarien übernehmen`;
	const bleibende = bleiben.map((id) => qn(szName(id))).reduce((a, b) => (a ? t`${a} und ${b}` : b), '');
	const nachher = danach.map((y) => qn(y.src.name)).join(', ');
	return (
		<>
			<p className="sa-ueb-text">
				<b>{t`Nur in „${x.src.name}“ geändert:`}</b> {x.es[0].text}
				{mehr > 0 && (
					<>
						{' '}
						<span className="sa-ueb-mehr">{plural(mehr, { one: 'und # weitere Änderung', other: 'und # weitere Änderungen' })}</span>
					</>
				)}
			</p>
			{bleiben.length > 0 && (
				<p className="sa-ueb-sub">
					{plural(bleiben.length, {
						one: `${bleibende} weicht dort ab und bleibt, wie es ist, außer du wählst es aus.`,
						other: `${bleibende} weichen dort ab und bleiben, wie sie sind, außer du wählst sie aus.`,
					})}
				</p>
			)}
			{danach.length > 0 && (
				<p className="sa-ueb-sub">
					{plural(danach.length, { one: `Danach: eine Änderung in ${nachher}.`, other: `Danach: # Änderungen in ${nachher}.` })}
				</p>
			)}
			<div className="sa-ueb-knoepfe">
				{label && (
					<button type="button" className="btn sm primary" onClick={() => tun.uebernahmeVorschlagen(x)}>
						{label}
					</button>
				)}
				<button type="button" className={`btn sm${label ? '' : ' primary'}`} onClick={() => tun.uebernahmeWaehlen(x)}>
					{t`Auswählen …`}
				</button>
				<button type="button" className="btn sm quiet" onClick={() => tun.uebernahmeNurHier(x)}>
					{t`Nur hier`}
				</button>
			</div>
		</>
	);
}
