import { t } from '@lingui/core/macro';
import type { FpUi } from '../ui';
import { ContextRow } from './ContextRow';
import { Etappen } from './Etappen';
import { Konten } from './Konten';
import { Monate } from './Monate';
import { Planung } from './Planung';
import { Rente } from './Rente';
import { Ruecklagen } from './Ruecklagen';
import { Ueberblick } from './Ueberblick';
import { Welcome } from './Welcome';

const REITER = { ueberblick: Ueberblick, planung: Planung, etappen: Etappen, konten: Konten, ruecklagen: Ruecklagen, rente: Rente, monate: Monate };

/*
 * Content of the finance plan: welcome or notice, context row and the chosen tab.
 * No styles of its own: the original's stylesheet applies in the shadow DOM (finanzplan.css).
 */
export function FpView({ ui }: { ui: FpUi }) {
	if (!ui.App.data) return <Welcome ui={ui} />;
	const fehler = ui.speicherFehler;
	const Reiter = REITER[ui.App.view];
	return (
		<>
			{fehler && (
				<div className="notice" role="alert">
					<p>
						<b>{t`Speichern hat nicht geklappt.`}</b> {fehler} {t`Deine Änderungen sind auf diesem Gerät zwischengespeichert.`}
					</p>
					<button className="btn sm" onClick={ui.tun.erneutSpeichern}>
						{t`Erneut speichern`}
					</button>
				</div>
			)}
			<ContextRow ui={ui} />
			<Reiter ui={ui} />
		</>
	);
}
