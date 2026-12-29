import { t } from '@lingui/core/macro';
import type { FpUi } from '../ui';

/* "In heutigem Geld" switch, in the overview and the pension tab */
export function HeutigSchalter({ ui }: { ui: FpUi }) {
	return (
		<label className="toggle" title={t`Alle Beträge in Diagrammen und Tabellen so, wie viel sie heute wert wären. Aus: die Beträge, die dann wirklich auf dem Konto stehen`}>
			<input type="checkbox" checked={ui.App.kaufkraft} onChange={(e) => ui.tun.zeige({ kaufkraft: e.target.checked })} />
			<span className="track" />
			{t`In heutigem Geld`}
		</label>
	);
}
