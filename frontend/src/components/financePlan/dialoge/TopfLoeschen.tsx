import { plural, t } from '@lingui/core/macro';
import { useState, type ReactNode } from 'react';
import { clamp, eurC, idxToYm, monthLong, nowIdx, uid, ymToIdx } from '$lib/financePlan/format';
import { heuteDatum, SPAR, SPARKONTO, type Buchung, type FinanzDaten, type Posten } from '$lib/financePlan/model';
import { anzeigeName } from '$lib/financePlan/namen';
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
	// eslint-disable-next-line lingui/no-unlocalized-strings -- ids
	return topfSzenarien(p.id).length > 1 ? 'wo' : 'keine';
}

/** Delete a pot: without history optionally only here or everywhere, with history dissolve it (in all scenarios) */
export function TopfLoeschen({ p }: { p: Posten }) {
	const ui = useUi();
	const n = ui.topfSzenarien(p.id).length;
	return topfFrage(ui, p) === 'wo' ? <WoLoeschen p={p} n={n} /> : <Aufloesen p={p} n={n} />;
}

interface Props {
	p: Posten;
	/** Scenarios in which the pot exists */
	n: number;
}

const geloescht = ({ p, n }: Props): string => (n > 1 ? t`„${p.name}“ in allen ${n} Szenarien gelöscht.` : t`„${p.name}“ gelöscht.`);

/** Nothing paid in and nothing booked yet: pure planning */
function WoLoeschen({ p, n }: Props) {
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
			{ ziele: [], toast: geloescht({ p, n }), undoable: true }
		);
	}
	return (
		<Dialog
			titel={t`„${p.name}“ löschen?`}
			fuss={
				<>
					<button type="button" className="btn quiet left" onClick={tun.dialogZu}>
						{t`Abbrechen`}
					</button>
					<button type="button" className="btn" onClick={hier}>
						{t`Nur in diesem Szenario`}
					</button>
					<button type="button" className="btn danger" onClick={alle}>
						{t`In allen Szenarien`}
					</button>
				</>
			}
		>
			<p>{t`Den Topf gibt es in ${n} Szenarien. Bisher ist nichts eingezahlt und nichts gebucht.`}</p>
			<p>{t`Soll er nur in diesem Szenario fehlen, etwa weil es dort den Sprinter nicht mehr gibt? Oder ganz weg?`}</p>
		</Dialog>
	);
}

/** What is in the pot today, to the cent. Below that it counts as empty */
function standJetzt(R: Ruecklagen, id: string): number {
	const topf = R.toepfe.get(id), stand = topf ? Math.round(topf.bal[clamp(nowIdx() - R.first, 0, R.N - 1)] * 100) / 100 : 0;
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
	const seiten = stand > 0 ? { von: p.id, nach: ziel, text: t`Rest aus „${p.name}“` } : { von: ziel, nach: p.id, text: t`Ausgleich für „${p.name}“` };
	d.ruecklagen.buchungen.push({ id: uid(), art: 'umbuchung', datum: heuteDatum(), betrag: Math.abs(stand), ...seiten });
}

/** What disappears with the pot */
function verschwindet(n: number, gebucht: number): string {
	if (!gebucht) {
		return n > 1 ? t`Der Topf verschwindet aus allen ${n} Szenarien, auch mit allen bisherigen Sparraten.` : t`Der Topf verschwindet aus der Planung, auch mit allen bisherigen Sparraten.`;
	}
	return n > 1
		? plural(gebucht, {
				one: `Der Topf verschwindet aus allen ${n} Szenarien, auch mit allen bisherigen Sparraten, und seine Buchung wird gelöscht.`,
				other: `Der Topf verschwindet aus allen ${n} Szenarien, auch mit allen bisherigen Sparraten, und seine # Buchungen werden gelöscht.`,
			})
		: plural(gebucht, {
				one: 'Der Topf verschwindet aus der Planung, auch mit allen bisherigen Sparraten, und seine Buchung wird gelöscht.',
				other: 'Der Topf verschwindet aus der Planung, auch mit allen bisherigen Sparraten, und seine # Buchungen werden gelöscht.',
			});
}

function Aufloesen({ p, n }: Props) {
	const { App, tun } = useUi();
	const R = App.rl!, stand = standJetzt(R, p.id), gebucht = buchungenVon(App.data!, p.id).length;
	const [ziel, setZiel] = useState(SPAR);
	const ab = monthLong(nowIdx() + 1);

	function absenden() {
		tun.dialogZu();
		tun.commit((d) => aufloesen(d, p, stand, ziel), { ziele: [], toast: n > 1 ? t`Topf „${p.name}“ in allen ${n} Szenarien aufgelöst.` : t`Topf „${p.name}“ aufgelöst.`, undoable: true });
	}
	async function ganz() {
		const ok = await tun.bestaetigen({
			titel: t`„${p.name}“ ganz löschen?`,
			text: `${verschwindet(n, gebucht)} ${t`Mit ⌘Z bzw. Strg+Z holst du alles zurück.`}`,
			ok: t`Ganz löschen`,
			gefahr: true,
		});
		if (!ok) return;
		tun.commit(
			(d) => {
				for (const s of d.szenarien) s.posten = s.posten.filter((x) => x.id !== p.id);
				d.ruecklagen.buchungen = d.ruecklagen.buchungen.filter((b) => b.von !== p.id && b.nach !== p.id);
			},
			{ ziele: [], toast: geloescht({ p, n }), undoable: true }
		);
	}
	return (
		<Dialog
			titel={t`„${p.name}“ auflösen?`}
			onAbsenden={absenden}
			fuss={
				<>
					<button type="button" className="btn quiet left" style={{ color: 'var(--gap)' }} onClick={() => void ganz()}>
						<Zeichen name="trash" /> {t`Ganz löschen`}
					</button>
					<button type="button" className="btn quiet" onClick={tun.dialogZu}>
						{t`Abbrechen`}
					</button>
					<button type="submit" className="btn primary">
						{t`Auflösen`}
					</button>
				</>
			}
		>
			<p>
				{n > 1 ? t`Ab ${ab} fließt nichts mehr in diesen Topf, und zwar in allen ${n} Szenarien.` : t`Ab ${ab} fließt nichts mehr in diesen Topf.`} {t`Was bisher eingezahlt und ausgegeben wurde, bleibt in der Übersicht erhalten.`}
			</p>
			{stand !== 0 && (
				<Rest label={stand > 0 ? t`Der Rest von ${eurC(stand)} geht an` : t`Der Topf liegt mit ${eurC(-stand)} im Minus. Ausgleichen aus`} ziel={ziel} onZiel={setZiel}>
					{[...R.toepfe.values()]
						.filter((x) => x.plan && x.id !== p.id)
						.map((x) => (
							<option key={x.id} value={x.id}>
								{x.name}
							</option>
						))}
				</Rest>
			)}
			{n > 1 && (
				<p className="small-print" style={{ marginTop: 12 }}>
					{t`Soll der Topf nur in diesem Szenario künftig wegfallen, stell dort beim Topf stattdessen „Bis einschließlich“ ein.`}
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
				<option value={SPAR}>{anzeigeName(SPARKONTO)}</option>
				{children}
			</select>
		</label>
	);
}
