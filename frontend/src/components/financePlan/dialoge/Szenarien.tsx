import { t } from '@lingui/core/macro';
import { useState } from 'react';
import { MAX_SZENARIEN, type Szenario } from '$lib/financePlan/model';
import type { OffeneUebernahme } from '$lib/financePlan/sitzung';
import type { Einheit, ZielStand } from '$lib/financePlan/uebernahme';
import { Haken } from '../Panel';
import { useUi } from '../ui';
import { zuerst } from '../zeiger';
import { Zeichen } from '../Zeichen';
import { Dialog } from './Dialog';

/** Rename, copy, delete */
export function SzenarioDialog({ sz }: { sz: Szenario }) {
	const { App, tun } = useUi();
	const [name, setName] = useState(sz.name);
	const anzahl = App.data!.szenarien.length;

	function speichern() {
		tun.dialogZu();
		if (name.trim() && name.trim() !== sz.name) tun.szenarioUmbenennen(sz.id, name.trim());
	}
	async function loeschen() {
		const ok = await tun.bestaetigen({
			titel: t`„${sz.name}“ löschen?`,
			text: t`Das Szenario mit allen Posten, Zieletappen und Monatsanpassungen wird entfernt. Ist-Stände bleiben erhalten.`,
			ok: t`Löschen`,
			gefahr: true,
		});
		if (ok) tun.szenarioLoeschen(sz.id);
	}
	return (
		<Dialog
			titel={t`Szenario bearbeiten`}
			onAbsenden={speichern}
			fuss={
				<>
					{anzahl > 1 && (
						<button type="button" className="btn quiet left" style={{ color: 'var(--gap)' }} onClick={() => void loeschen()}>
							<Zeichen name="trash" /> {t`Löschen`}
						</button>
					)}
					{anzahl < MAX_SZENARIEN && (
						<button type="button" className="btn" onClick={() => void tun.szenarioHinzufuegen()}>
							<Zeichen name="copy" /> {t`Kopie anlegen`}
						</button>
					)}
					<button type="button" className="btn quiet" onClick={tun.dialogZu}>
						{t`Abbrechen`}
					</button>
					<button type="submit" className="btn primary">
						{t`Speichern`}
					</button>
				</>
			}
		>
			<label className="field">
				<span>{t`Name`}</span>
				<input className="input" value={name} maxLength={40} ref={zuerst} onFocus={(e) => e.target.select()} onChange={(e) => setName(e.target.value)} />
			</label>
		</Dialog>
	);
}

const offeneZiele = (e: Einheit) => e.ziele.filter((z) => z.stand !== 'schon');
const schluessel = (e: Einheit, z: ZielStand) => `${z.id} ${e.key}`;

/** Selection per change and scenario, preselected is where the same thing was there before */
export function UebernahmeDialog({ x }: { x: OffeneUebernahme }) {
	const { App, szName, tun } = useUi();
	const paare = x.es.flatMap((e) => offeneZiele(e).map((z) => ({ e, z })));
	const [wahl, setWahl] = useState(() => new Set(paare.filter((p) => p.z.vor).map((p) => schluessel(p.e, p.z))));

	function setze(e: Einheit, z: ZielStand, an: boolean) {
		const neu = new Set(wahl);
		if (an) neu.add(schluessel(e, z));
		else neu.delete(schluessel(e, z));
		setWahl(neu);
	}
	function uebernehmen() {
		const je = new Map<string, Set<string>>();
		for (const { e, z } of paare) if (wahl.has(schluessel(e, z))) je.set(z.id, (je.get(z.id) ?? new Set()).add(e.key));
		tun.dialogZu();
		tun.uebernahmeAnwenden(x, je);
	}
	return (
		<Dialog
			titel={t`In andere Szenarien übernehmen`}
			onAbsenden={uebernehmen}
			fuss={
				<>
					<button type="button" className="btn quiet" onClick={tun.dialogZu}>
						{t`Abbrechen`}
					</button>
					<button type="submit" className="btn primary">
						{t({ message: 'Übernehmen', context: 'in other scenarios' })}
					</button>
				</>
			}
		>
			<p>{t`Geändert in „${x.src.name}“. Wähle je Änderung, wo sie auch gelten soll. Vorausgewählt ist, wo vorher dasselbe stand.`}</p>
			<div className="sa-ueb-liste">
				{x.es.map((e) => (
					<fieldset key={e.key} className="sa-ueb-teil">
						<legend>{e.text}</legend>
						{offeneZiele(e).map((z) => (
							<Haken key={z.id} an={wahl.has(schluessel(e, z))} onAn={(an) => setze(e, z, an)} hinweis={z.hinweis || undefined}>
								{szName(z.id)}
							</Haken>
						))}
					</fieldset>
				))}
			</div>
			{(App.data!.szenarien.length > 2 || x.es.length > 1) && (
				<p className="small-print sa-ueb-alle">
					<button type="button" className="sa-link" onClick={() => setWahl(new Set(paare.map((p) => schluessel(p.e, p.z))))}>
						{t`Überall`}
					</button>{' '}
					·{' '}
					<button type="button" className="sa-link" onClick={() => setWahl(new Set())}>
						{t`Nirgends`}
					</button>
				</p>
			)}
		</Dialog>
	);
}
