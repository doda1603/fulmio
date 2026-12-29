import { useState, type ReactNode } from 'react';
import { clamp, eurC, idxToYm, monthLong, nowIdx, uid, ymToIdx } from '$lib/financePlan/format';
import { heuteDatum, SPAR, SPARKONTO, type Buchung, type FinanzDaten, type Posten } from '$lib/financePlan/model';
import type { Ruecklagen } from '$lib/financePlan/ruecklagen';
import type { Ansicht } from '$lib/financePlan/sitzung';
import { useUi } from '../ui';
import { Zeichen } from '../Zeichen';
import { Dialog } from './Dialog';

const buchungenVon = (data: FinanzDaten, id: string): Buchung[] => data.ruecklagen.buchungen.filter((b) => b.von === id || b.nach === id);

/**
 * What has to be clarified before deleting a pot: nothing if it has no history yet and exists only in the shown
 * scenario, otherwise where it is removed. If something has already been paid in or booked, it is dissolved.
 */
export function topfFrage({ App, topfSzenarien }: Pick<Ansicht, 'App' | 'topfSzenarien'>, p: Posten): 'keine' | 'wo' | 'aufloesen' {
	if (ymToIdx(p.start) < nowIdx() || buchungenVon(App.data!, p.id).length) return 'aufloesen';
	return topfSzenarien(p.id).length > 1 ? 'wo' : 'keine';
}

/** Delete a pot: without history optionally only here or everywhere, with history dissolve it (in all scenarios) */
export function TopfLoeschen({ p }: { p: Posten }) {
	const ui = useUi();
	const n = ui.topfSzenarien(p.id).length, ueberall = n > 1 ? ` in allen ${n} Szenarien` : '';
	return topfFrage(ui, p) === 'wo' ? <WoLoeschen p={p} n={n} ueberall={ueberall} /> : <Aufloesen p={p} n={n} ueberall={ueberall} />;
}

interface Props {
	p: Posten;
	/** Scenarios in which the pot exists */
	n: number;
	/** " in allen 3 Szenarien", empty if there is only one */
	ueberall: string;
}

/** Nothing paid in and nothing booked yet: pure planning */
function WoLoeschen({ p, n, ueberall }: Props) {
	const { tun } = useUi();
	function hier() {
		tun.dialogZu();
		tun.postenEntfernen(p.id, []);
	}
	function alle() {
		tun.dialogZu();
		tun.commit(
			(d) => {
				for (const s of d.szenarien) s.posten = s.posten.filter((x) => x.id !== p.id);
			},
			{ ziele: [], toast: `„${p.name}“${ueberall} gelöscht.`, undoable: true }
		);
	}
	return (
		<Dialog
			titel={`„${p.name}“ löschen?`}
			fuss={
				<>
					<button type="button" className="btn quiet left" onClick={tun.dialogZu}>
						Abbrechen
					</button>
					<button type="button" className="btn" onClick={hier}>
						Nur in diesem Szenario
					</button>
					<button type="button" className="btn danger" onClick={alle}>
						In allen Szenarien
					</button>
				</>
			}
		>
			<p>Den Topf gibt es in {n} Szenarien. Bisher ist nichts eingezahlt und nichts gebucht.</p>
			<p>Soll er nur in diesem Szenario fehlen, etwa weil es dort den Sprinter nicht mehr gibt? Oder ganz weg?</p>
		</Dialog>
	);
}

/** What is in the pot today, to the cent. Below that it counts as empty */
function standJetzt(R: Ruecklagen, id: string): number {
	const t = R.toepfe.get(id), stand = t ? Math.round(t.bal[clamp(nowIdx() - R.first, 0, R.N - 1)] * 100) / 100 : 0;
	return Math.abs(stand) >= 0.01 ? stand : 0;
}

/** No more savings installment from next month on, the remainder goes to `ziel` (or comes from there) */
function aufloesen(d: FinanzDaten, p: Posten, stand: number, ziel: string): void {
	const jetzt = nowIdx();
	for (const s of d.szenarien) {
		const q = s.posten.find((x) => x.id === p.id);
		if (!q) continue;
		if (ymToIdx(q.start) > jetzt) q.aktiv = false;
		else if (!q.ende || ymToIdx(q.ende) > jetzt) q.ende = idxToYm(jetzt);
	}
	if (!stand) return;
	const seiten = stand > 0 ? { von: p.id, nach: ziel, text: `Rest aus „${p.name}“` } : { von: ziel, nach: p.id, text: `Ausgleich für „${p.name}“` };
	d.ruecklagen.buchungen.push({ id: uid(), art: 'umbuchung', datum: heuteDatum(), betrag: Math.abs(stand), ...seiten });
}

function Aufloesen({ p, n, ueberall }: Props) {
	const { App, tun } = useUi();
	const R = App.rl!, stand = standJetzt(R, p.id), gebucht = buchungenVon(App.data!, p.id).length;
	const [ziel, setZiel] = useState(SPAR);

	function absenden() {
		tun.dialogZu();
		tun.commit((d) => aufloesen(d, p, stand, ziel), { ziele: [], toast: `Topf „${p.name}“${ueberall} aufgelöst.`, undoable: true });
	}
	async function ganz() {
		const ok = await tun.bestaetigen({
			titel: `„${p.name}“ ganz löschen?`,
			text: `Der Topf verschwindet${n > 1 ? ` aus allen ${n} Szenarien` : ' aus der Planung'}, auch mit allen bisherigen Sparraten${gebucht ? `, und ${gebucht === 1 ? 'seine Buchung wird' : `seine ${gebucht} Buchungen werden`} gelöscht` : ''}. Mit ⌘Z bzw. Strg+Z holst du alles zurück.`,
			ok: 'Ganz löschen',
			gefahr: true,
		});
		if (!ok) return;
		tun.commit(
			(d) => {
				for (const s of d.szenarien) s.posten = s.posten.filter((x) => x.id !== p.id);
				d.ruecklagen.buchungen = d.ruecklagen.buchungen.filter((b) => b.von !== p.id && b.nach !== p.id);
			},
			{ ziele: [], toast: `„${p.name}“${ueberall} gelöscht.`, undoable: true }
		);
	}
	return (
		<Dialog
			titel={`„${p.name}“ auflösen?`}
			onAbsenden={absenden}
			fuss={
				<>
					<button type="button" className="btn quiet left" style={{ color: 'var(--gap)' }} onClick={() => void ganz()}>
						<Zeichen name="trash" /> Ganz löschen
					</button>
					<button type="button" className="btn quiet" onClick={tun.dialogZu}>
						Abbrechen
					</button>
					<button type="submit" className="btn primary">
						Auflösen
					</button>
				</>
			}
		>
			<p>
				Ab {monthLong(nowIdx() + 1)} fließt nichts mehr in diesen Topf{n > 1 && `, und zwar${ueberall}`}. Was bisher eingezahlt und ausgegeben wurde, bleibt in der Übersicht erhalten.
			</p>
			{stand !== 0 && (
				<Rest label={stand > 0 ? `Der Rest von ${eurC(stand)} geht an` : `Der Topf liegt mit ${eurC(-stand)} im Minus. Ausgleichen aus`} ziel={ziel} onZiel={setZiel}>
					{[...R.toepfe.values()]
						.filter((t) => t.plan && t.id !== p.id)
						.map((t) => (
							<option key={t.id} value={t.id}>
								{t.name}
							</option>
						))}
				</Rest>
			)}
			{n > 1 && (
				<p className="small-print" style={{ marginTop: 12 }}>
					Soll der Topf nur in diesem Szenario künftig wegfallen, stell dort beim Topf stattdessen „Bis einschließlich“ ein.
				</p>
			)}
		</Dialog>
	);
}
/** Where the remainder goes: to the savings account or into another pot */
function Rest({ label, ziel, onZiel, children }: { label: string; ziel: string; onZiel: (id: string) => void; children: ReactNode }) {
	return (
		<label className="field">
			<span>{label}</span>
			<select className="input" name="ziel" value={ziel} onChange={(e) => onZiel(e.target.value)}>
				<option value={SPAR}>{SPARKONTO}</option>
				{children}
			</select>
		</label>
	);
}
