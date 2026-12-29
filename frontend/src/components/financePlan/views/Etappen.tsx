import { plural, t } from '@lingui/core/macro';
import { Trans } from '@lingui/react/macro';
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
			{e.ok ? t`Erreicht.` : t`Nicht erreicht.`} <Damals e={e} echt={echt} />
		</>
	);
}

function Damals({ e, echt }: { e: EtappenErgebnis; echt: boolean }) {
	const monat = monthLong(e.t), wert = eur(e.wert), puffer = eur(e.puffer), luecke = eur(e.luecke);
	if (echt)
		return e.ok ? (
			<Trans>
				Ende {monat} waren es <b>{wert}</b>, also {puffer} mehr als nötig.
			</Trans>
		) : (
			<Trans>
				Ende {monat} waren es <b>{wert}</b>, es fehlten {luecke}.
			</Trans>
		);
	return e.ok ? (
		<Trans>
			Ende {monat} waren es laut Plan <b>{wert}</b>, also {puffer} mehr als nötig.
		</Trans>
	) : (
		<Trans>
			Ende {monat} waren es laut Plan <b>{wert}</b>, es fehlten {luecke}.
		</Trans>
	);
}

/** Status lines below the path, the first with an icon */
function statusZeilen(ui: FpUi, e: EtappenErgebnis, weg: EtappenWeg | null): ReactNode[] {
	const heute = nowIdx();
	const zeilen: ReactNode[] = [];
	const monat = monthLong(e.t), wert = eur(e.wert), puffer = eur(e.puffer), luecke = eur(e.luecke);
	if (e.auto) zeilen.push(...renteZeilen(e, ui.App.rente as RenteErgebnis, ui.personName));
	else if (e.vorStart)
		zeilen.push(
			<>
				<Zeichen name={e.ok ? 'ok' : 'warn'} />
				{t`Der Zielmonat liegt vor dem Planbeginn.`}
				{e.ok && <> {t`Mit dem Startkapital ist das Ziel erreicht.`}</>}
			</>
		);
	else if (e.t < heute) {
		zeilen.push(vergangen(ui, e));
		if (!e.ok && e.reachIdx !== null && e.reachIdx !== undefined) zeilen.push(e.reachIdx < heute ? t`Der Betrag ist seit ${monthLong(e.reachIdx)} da.` : t`Der Betrag ist voraussichtlich im ${monthLong(e.reachIdx)} da.`);
	} else if (e.ok) {
		zeilen.push(
			<>
				<Zeichen name="ok" />
				<Trans>
					Auf Kurs. Prognose im {monat}: <b>{wert}</b>, also {puffer} Puffer.
				</Trans>
			</>
		);
		const ab = weg?.erreicht ?? null, frueher = ab === null ? 0 : e.t - ab;
		if (weg && ab === null) zeilen.push(heute < ui.App.sim!.start ? t`Das Startkapital reicht bereits.` : t`Der Betrag ist heute schon da.`);
		else if (frueher > 0) {
			const schonAb = monthLong(ab!);
			zeilen.push(plural(frueher, { one: `Voraussichtlich schon ab ${schonAb} erreicht, einen Monat früher.`, other: `Voraussichtlich schon ab ${schonAb} erreicht, # Monate früher.` }));
		}
	} else {
		zeilen.push(
			<>
				<Zeichen name="warn" />
				<Trans>
					Es fehlen voraussichtlich <b>{luecke}</b>.
				</Trans>{' '}
				{t`Prognose im ${monat}: ${wert}.`}
			</>
		);
		if (e.extra) zeilen.push(mehrSatz(e));
		if (e.reach !== null && e.reach !== undefined) {
			const erst = monthLong(e.reachIdx!);
			zeilen.push(plural(e.diff!, { one: `Ohne Änderung erreichst du den Betrag im ${erst}, einen Monat später.`, other: `Ohne Änderung erreichst du den Betrag im ${erst}, # Monate später.` }));
		} else zeilen.push(t`Im berechneten Zeitraum wird der Betrag nicht erreicht.`);
	}
	if (e.davor) zeilen.push(t`Im selben Monat gehen vorher schon ${eur(e.davor)} für andere Zieletappen ab, das ist hier abgezogen.`);
	if (e.ausserhalb && !e.auto) zeilen.push(t`Der Zielmonat liegt nach dem gewählten Planungszeitraum. Für diese Auswertung wurde bis dorthin weitergerechnet.`);
	const band = e.t < heute ? '' : bandEtappe(ui.App.band, e); // what is past no longer fluctuates
	if (band) zeilen.push(t`Mit schwankendem Depot (${ui.App.band!.schwankung} % im Jahr): ${band}.`);
	return zeilen;
}

function meta(ui: FpUi, e: EtappenErgebnis): string {
	if (e.auto) return t`${eur(e.ziel)} bis Ende ${monthLong(e.t)}, damit euer Geld bis ${monthLong((ui.App.rente as RenteErgebnis).endeMi)} reicht`;
	return e.e.entnahme ? t`${eur(e.ziel)} bis ${monthLong(e.t)}, wird im Zielmonat ausgegeben` : t({ message: `${eur(e.ziel)} bis ${monthLong(e.t)}`, context: 'amount to reach by a month' });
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
						<b>{t`Ruhestand planen:`}</b> {t`Im Reiter „Rente“ tragt ihr Geburtsmonat, Rentenalter und Lebenserwartung ein. Der Ruhestand wird dann automatisch eine Zieletappe.`}
					</p>
					<button className="btn sm" onClick={() => tun.ansicht('rente')}>
						{t`Zur Rente`}
					</button>
				</div>
			)}
			{!ui.App.etappen.length ? (
				<section className="block" style={{ borderTop: 0, marginTop: 0, paddingTop: 0 }}>
					<h2>{t`Noch keine Zieletappen`}</h2>
					<p className="muted" style={{ margin: '10px 0 18px', maxWidth: '62ch' }}>
						{t`Eine Zieletappe ist ein Betrag, den du bis zu einem bestimmten Monat erreichen willst, zum Beispiel ein Notgroschen oder das Eigenkapital für eine Wohnung. Die App zeigt dir, ob du auf Kurs bist und wie viel pro Monat fehlt.`}
					</p>
					<button className="btn primary" onClick={() => tun.etappePanel(null)}>
						<Zeichen name="plus" /> {t`Erste Zieletappe anlegen`}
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
							<h2>{t`Schon vorbei`}</h2>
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
							<span className="badge ms">{t`automatisch aus „Rente“`}</span>
						</>
					)}
				</h3>
				<p className="meta">{meta(ui, e)}</p>
				{weg && (
					<WegDiagramm
						ui={ui}
						e={e}
						label={t`Weg zum Ziel: jetzt ${eur(weg.punkte[0].v)}, Prognose im ${monthLong(e.t)} ${eur(e.wert!)}, Ziel ${eur(e.ziel)}. Mit den Pfeiltasten durch die Monate gehen.`}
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
					<button className="btn sm quiet" title={t`Rentenbeginn, Lebenserwartung und Ausgaben im Reiter Rente ändern`} onClick={() => tun.ansicht('rente')}>
						<Zeichen name="edit" /> {t`Im Reiter Rente ändern`}
					</button>
				) : (
					<>
						<button className="icon-btn sm" title={t`Bearbeiten`} aria-label={t`${e.e.name} bearbeiten`} onClick={() => tun.etappePanel(e.e)}>
							<Zeichen name="edit" />
						</button>
						<button className="icon-btn sm" title={t`Duplizieren`} aria-label={t`${e.e.name} duplizieren`} onClick={() => tun.duplizieren('etappe', e.e.id)}>
							<Zeichen name="copy" />
						</button>
						<button className="icon-btn sm danger" title={t`Löschen`} aria-label={t`${e.e.name} löschen`} onClick={() => tun.loeschen('etappe', e.e.id)}>
							<Zeichen name="trash" />
						</button>
					</>
				)}
			</div>
		</li>
	);
}
