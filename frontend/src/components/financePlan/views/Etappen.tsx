import type { ReactNode } from 'react';
import { etappenWeg, nachDatum, type EtappenWeg } from '$lib/financePlan/etappenWeg';
import { eur, monthLong, nowIdx } from '$lib/financePlan/format';
import type { EtappenErgebnis, RenteErgebnis } from '$lib/financePlan/simulate';
import { WegDiagramm } from '../diagramme/Weg';
import type { FpUi } from '../ui';
import { Zeichen } from '../Zeichen';
import { bandEtappe } from './bandText';
import { mehrSatz, renteZeilen } from './renteText';

/** Past: what was there at the end of the target month, real with an actual balance, otherwise according to the plan */
function vergangen(ui: FpUi, e: EtappenErgebnis): ReactNode {
	const echt = ui.App.sim!.rows[e.kT]?.ist !== null && !e.e.entnahme;
	return (
		<>
			<Zeichen name={e.ok ? 'ok' : 'warn'} />
			{e.ok ? 'Erreicht' : 'Nicht erreicht'}. Ende {monthLong(e.t)} waren es {echt ? '' : 'laut Plan '}
			<b>{eur(e.wert)}</b>, {e.ok ? `also ${eur(e.puffer)} mehr als nötig` : `es fehlten ${eur(e.luecke)}`}.
		</>
	);
}

/** Status lines below the path, the first with an icon */
function statusZeilen(ui: FpUi, e: EtappenErgebnis, weg: EtappenWeg | null): ReactNode[] {
	const heute = nowIdx();
	const zeilen: ReactNode[] = [];
	if (e.auto) zeilen.push(...renteZeilen(e, ui.App.rente as RenteErgebnis, ui.personName));
	else if (e.vorStart)
		zeilen.push(
			<>
				<Zeichen name={e.ok ? 'ok' : 'warn'} />
				Der Zielmonat liegt vor dem Planbeginn.{e.ok && ' Mit dem Startkapital ist das Ziel erreicht.'}
			</>
		);
	else if (e.t < heute) {
		zeilen.push(vergangen(ui, e));
		if (!e.ok && e.reachIdx !== null && e.reachIdx !== undefined) zeilen.push(`Der Betrag ist ${e.reachIdx < heute ? 'seit' : 'voraussichtlich im'} ${monthLong(e.reachIdx)} da.`);
	} else if (e.ok) {
		zeilen.push(
			<>
				<Zeichen name="ok" />
				Auf Kurs. Prognose im {monthLong(e.t)}: <b>{eur(e.wert)}</b>, also {eur(e.puffer)} Puffer.
			</>
		);
		const ab = weg?.erreicht ?? null, frueher = ab === null ? 0 : e.t - ab;
		if (weg && ab === null) zeilen.push(heute < ui.App.sim!.start ? 'Das Startkapital reicht bereits.' : 'Der Betrag ist heute schon da.');
		else if (frueher > 0) zeilen.push(`Voraussichtlich schon ab ${monthLong(ab!)} erreicht, ${frueher === 1 ? 'einen Monat' : frueher + ' Monate'} früher.`);
	} else {
		zeilen.push(
			<>
				<Zeichen name="warn" />
				Es fehlen voraussichtlich <b>{eur(e.luecke)}</b>. Prognose im {monthLong(e.t)}: {eur(e.wert)}.
			</>
		);
		if (e.extra) zeilen.push(mehrSatz(e));
		if (e.reach !== null && e.reach !== undefined) zeilen.push(`Ohne Änderung erreichst du den Betrag im ${monthLong(e.reachIdx!)}, ${e.diff === 1 ? 'einen Monat' : e.diff + ' Monate'} später.`);
		else zeilen.push('Im berechneten Zeitraum wird der Betrag nicht erreicht.');
	}
	if (e.davor) zeilen.push(`Im selben Monat gehen vorher schon ${eur(e.davor)} für andere Zieletappen ab, das ist hier abgezogen.`);
	if (e.ausserhalb && !e.auto) zeilen.push('Der Zielmonat liegt nach dem gewählten Planungszeitraum. Für diese Auswertung wurde bis dorthin weitergerechnet.');
	const band = e.t < heute ? '' : bandEtappe(ui.App.band, e); // what is past no longer fluctuates
	if (band) zeilen.push(`Mit schwankendem Depot (${ui.App.band!.schwankung} % im Jahr): ${band}.`);
	return zeilen;
}

function meta(ui: FpUi, e: EtappenErgebnis): string {
	if (e.auto) return `${eur(e.ziel)} bis Ende ${monthLong(e.t)}, damit euer Geld bis ${monthLong((ui.App.rente as RenteErgebnis).endeMi)} reicht`;
	return `${eur(e.ziel)} bis ${monthLong(e.t)}${e.e.entnahme ? ', wird im Zielmonat ausgegeben' : ''}`;
}

/* Goals tab: by date, for each goal the path from today's balance to the target, status and actions; what is past
   comes below. Order and path: $lib/financePlan/etappenWeg */
export function Etappen({ ui }: { ui: FpUi }) {
	const { tun } = ui;
	const { offen, vorbei } = nachDatum(ui.App.etappen, nowIdx());
	return (
		<>
			{!ui.App.sim!.rp && (
				<div className="notice">
					<p>
						<b>Ruhestand planen:</b> Im Reiter „Rente“ tragt ihr Geburtsmonat, Rentenalter und Lebenserwartung ein. Der Ruhestand wird dann automatisch eine Zieletappe.
					</p>
					<button className="btn sm" onClick={() => tun.ansicht('rente')}>
						Zur Rente
					</button>
				</div>
			)}
			{!ui.App.etappen.length ? (
				<section className="block" style={{ borderTop: 0, marginTop: 0, paddingTop: 0 }}>
					<h2>Noch keine Zieletappen</h2>
					<p className="muted" style={{ margin: '10px 0 18px', maxWidth: '62ch' }}>
						Eine Zieletappe ist ein Betrag, den du bis zu einem bestimmten Monat erreichen willst, zum Beispiel ein Notgroschen oder das Eigenkapital für eine Wohnung. Die App zeigt dir, ob du auf Kurs bist und wie viel pro Monat fehlt.
					</p>
					<button className="btn primary" onClick={() => tun.etappePanel(null)}>
						<Zeichen name="plus" /> Erste Zieletappe anlegen
					</button>
				</section>
			) : (
				<>
					<ol className="etappen">
						{offen.map((e) => (
							<Etappe key={e.e.id} ui={ui} e={e} offen />
						))}
					</ol>
					{vorbei.length > 0 && (
						<section className="block">
							<h2>Schon vorbei</h2>
							<ol className="etappen vorbei">
								{vorbei.map((e) => (
									<Etappe key={e.e.id} ui={ui} e={e} offen={false} />
								))}
							</ol>
						</section>
					)}
				</>
			)}
		</>
	);
}

function Etappe({ ui, e, offen }: { ui: FpUi; e: EtappenErgebnis; offen: boolean }) {
	const { tun } = ui;
	const weg = offen ? etappenWeg(ui.App.sim!, e, nowIdx()) : null;
	return (
		<li className={`etappe ${e.auto ? 'auto' : ''}`}>
			<span className={`n ${e.ok ? '' : 'gap'}`} aria-hidden="true">
				<Zeichen name={e.ok ? 'ok' : 'warn'} />
			</span>{' '}
			<div>
				<h3>
					{e.e.name}
					{e.auto && (
						<>
							{' '}
							<span className="badge ms">automatisch aus „Rente“</span>
						</>
					)}
				</h3>
				<p className="meta">{meta(ui, e)}</p>
				{weg && (
					<WegDiagramm
						ui={ui}
						e={e}
						label={`Weg zum Ziel: jetzt ${eur(weg.punkte[0].v)}, Prognose im ${monthLong(e.t)} ${eur(e.wert!)}, Ziel ${eur(e.ziel)}. Mit den Pfeiltasten durch die Monate gehen.`}
					/>
				)}
				<div className={`status ${e.ok ? 'status-ok' : 'status-gap'}`}>
					{statusZeilen(ui, e, weg).map((zeile, i) => (
						<p key={i}>{zeile}</p>
					))}
				</div>
				{e.e.notiz && <p className="note">{e.e.notiz}</p>}
			</div>
			<div className="actions">
				{e.auto ? (
					<button className="btn sm quiet" title="Rentenbeginn, Lebenserwartung und Ausgaben im Reiter Rente ändern" onClick={() => tun.ansicht('rente')}>
						<Zeichen name="edit" /> Im Reiter Rente ändern
					</button>
				) : (
					<>
						<button className="icon-btn sm" title="Bearbeiten" aria-label={`${e.e.name} bearbeiten`} onClick={() => tun.etappePanel(e.e)}>
							<Zeichen name="edit" />
						</button>
						<button className="icon-btn sm" title="Duplizieren" aria-label={`${e.e.name} duplizieren`} onClick={() => tun.duplizieren('etappe', e.e.id)}>
							<Zeichen name="copy" />
						</button>
						<button className="icon-btn sm danger" title="Löschen" aria-label={`${e.e.name} löschen`} onClick={() => tun.loeschen('etappe', e.e.id)}>
							<Zeichen name="trash" />
						</button>
					</>
				)}
			</div>
		</li>
	);
}
