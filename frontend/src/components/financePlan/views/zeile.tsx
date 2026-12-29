import { t } from '@lingui/core/macro';
import type { MouseEvent, ReactNode } from 'react';
import type { ListenArt } from '$lib/financePlan/sitzung';
import type { FpUi } from '../ui';
import { Zeichen } from '../Zeichen';

/* What every row of the planning carries: items, loans, assets and periods for the investment account */

/** Click anywhere in a row, just not on the switches and buttons in it: those do their own thing */
export const nebenKnoepfen = (tu: () => void) => (ev: MouseEvent) => {
	if (!(ev.target as Element).closest('button')) tu();
};

/** A click on the row opens its panel */
export function PlanZeile({ className, onOeffnen, children }: { className: string; onOeffnen: () => void; children: ReactNode }) {
	return (
		// For keyboard and screen readers there is a "Bearbeiten" button in the row
		// eslint-disable-next-line jsx-a11y/click-events-have-key-events, jsx-a11y/no-static-element-interactions
		<div className={className} onClick={nebenKnoepfen(onOeffnen)}>
			{children}
		</div>
	);
}

/** Does the entry count? */
export function ZeileSchalter({ ui, art, x }: { ui: FpUi; art: 'posten' | 'kredit' | 'wert'; x: { id: string; name: string; aktiv: boolean } }) {
	return (
		<button
			className="switch"
			role="switch"
			aria-checked={x.aktiv}
			title={x.aktiv ? t`Zählt mit. Klicken zum Ausschalten` : t`Ausgeschaltet. Klicken zum Einschalten`}
			aria-label={t`${x.name} berücksichtigen`}
			onClick={() => ui.tun.umschalten(art, x.id)}
		/>
	);
}

export function ZeileKnoepfe({ ui, art, id, name, onOeffnen }: { ui: FpUi; art: ListenArt; id: string; name: string; onOeffnen: () => void }) {
	const { tun } = ui;
	return (
		<div className="ri-actions">
			<button className="icon-btn sm" title={t`Bearbeiten`} aria-label={t`${name} bearbeiten`} onClick={onOeffnen}>
				<Zeichen name="edit" />
			</button>
			<button className="icon-btn sm" title={t`Duplizieren`} aria-label={t`${name} duplizieren`} onClick={() => tun.duplizieren(art, id)}>
				<Zeichen name="copy" />
			</button>
			<button className="icon-btn sm danger" title={t`Löschen`} aria-label={t`${name} löschen`} onClick={() => tun.loeschen(art, id)}>
				<Zeichen name="trash" />
			</button>
		</div>
	);
}
