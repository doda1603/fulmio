import { clamp, monthLong, nowIdx, yearOf } from '$lib/financePlan/format';
import { MAX_SZENARIEN } from '$lib/financePlan/model';
import { istLeer } from '$lib/financePlan/sitzung';
import { szColor, type FpUi } from '../ui';
import { Zeichen } from '../Zeichen';
import { HeutigSchalter } from './HeutigSchalter';
import { Steuer } from './Steuer';

/* Row above every tab: scenarios on the left, the tab's controls on the right. In the overview,
   period and switches (Steuer.tsx) are not here on the phone but in the card below the chart. */
export function ContextRow({ ui }: { ui: FpUi }) {
	const { tun } = ui;
	const szs = ui.App.data!.szenarien;
	const act = ui.S();
	return (
		<div className="context-row">
			<div className="sa-ctx-oben">
				<div className="scenario-bar" role="group" aria-label="Szenarien">
					<span className="label">Szenario</span>
					{szs.map((s) => (
						<button key={s.id} className="pill" aria-pressed={s.id === act.id} onClick={() => tun.szenarioZeigen(s.id)}>
							<span className="sdot" style={{ background: szColor(s) }} />
							{s.name}
						</button>
					))}
					<button className="icon-btn sm" title={`Szenario „${act.name}“ umbenennen, kopieren oder löschen`} aria-label="Szenario bearbeiten" onClick={tun.szenarioMenue}>
						<Zeichen name="dots" />
					</button>
					{szs.length < MAX_SZENARIEN && (
						<button className="pill add" title="Kopie des aktuellen Szenarios anlegen, um Varianten durchzuspielen" onClick={tun.szenarioHinzufuegen}>
							<Zeichen name="plus" size={14} /> Szenario
						</button>
					)}
				</div>
				<button className="icon-btn sm sa-suche-knopf" aria-label="Im Plan suchen" title="Im Plan suchen (/ oder ⌘K)" onClick={tun.suche}>
					<Zeichen name="search" />
				</button>
			</div>
			<div className="spacer" />
			<Reiter ui={ui} />
		</div>
	);
}

/** Controls of the tab shown */
function Reiter({ ui }: { ui: FpUi }) {
	const { App, tun } = ui;
	switch (App.view) {
		case 'ueberblick':
			return <Steuer ui={ui} wo="kopf" />;
		case 'planung':
			return (
				<button className="btn sm" title="Kind, Immobilienkauf, Jobwechsel oder Auto: mit vorgeschlagenen Beträgen auf einmal eintragen" onClick={() => tun.vorlagePanel()}>
					<Zeichen name="plus" size={14} /> Lebensereignis
				</button>
			);
		case 'rente':
			return ui.S().grund.inflation && App.rente && !istLeer(App.rente) ? <HeutigSchalter ui={ui} /> : null;
		case 'etappen':
			return (
				<button className="btn primary" onClick={() => tun.etappePanel(null)}>
					<Zeichen name="plus" /> Zieletappe hinzufügen
				</button>
			);
		case 'konten':
			return <Monatswahl ui={ui} />;
		case 'ruecklagen':
			return <Ruecklagenjahr ui={ui} />;
		case 'monate':
			return <Monatstabelle ui={ui} />;
	}
}

function Monatswahl({ ui }: { ui: FpUi }) {
	const { tun } = ui;
	const mi = ui.kontoMonat();
	const rows = ui.App.sim!.horizon;
	const first = rows[0].mi, last = rows[rows.length - 1].mi;
	return (
		<>
			{mi !== clamp(nowIdx() + 1, first, last) && (
				<button className="btn sm quiet" onClick={() => tun.zeige({ kontoMonat: null })}>
					Zum nächsten Monat
				</button>
			)}
			<div className="ue-month">
				<button className="icon-btn sm prev" aria-label="Vormonat" disabled={mi <= first} onClick={() => tun.zeige({ kontoMonat: mi - 1 })}>
					<Zeichen name="chev" />
				</button>
				<b>{monthLong(mi)}</b>
				<button className="icon-btn sm" aria-label="Folgemonat" disabled={mi >= last} onClick={() => tun.zeige({ kontoMonat: mi + 1 })}>
					<Zeichen name="chev" />
				</button>
			</div>
		</>
	);
}

function Ruecklagenjahr({ ui }: { ui: FpUi }) {
	const { tun } = ui;
	const { y0, y1, y } = ui.rlJahrAuswahl();
	const jetzt = clamp(yearOf(nowIdx()), y0, y1);
	return (
		<div className="rl-ctx">
			{y !== jetzt && (
				<button className="btn sm quiet" onClick={() => tun.zeige({ rlJahr: jetzt })}>
					Zum aktuellen Jahr
				</button>
			)}
			<div className="ue-month rl-jahr">
				<button className="icon-btn sm prev" aria-label="Vorjahr" disabled={y <= y0} onClick={() => tun.zeige({ rlJahr: y - 1 })}>
					<Zeichen name="chev" />
				</button>
				<b>{y}</b>
				<button className="icon-btn sm" aria-label="Folgejahr" disabled={y >= y1} onClick={() => tun.zeige({ rlJahr: y + 1 })}>
					<Zeichen name="chev" />
				</button>
			</div>
			<button className="btn sm" onClick={() => tun.buchungPanel(null, { art: 'umbuchung' })}>
				<Zeichen name="swap" /> Umbuchen
			</button>
			<button className="btn sm primary" onClick={() => tun.buchungPanel(null, { art: 'ausgabe' })}>
				<Zeichen name="plus" /> Ausgabe eintragen
			</button>
		</div>
	);
}

function Monatstabelle({ ui }: { ui: FpUi }) {
	const { App, tun } = ui;
	const years = [...new Set(App.sim!.horizon.map((r) => yearOf(r.mi)))];
	return (
		<>
			<button className="btn sm quiet" title="Wie das Jahr gegenüber dem Plan lief, was die Töpfe hergaben und was als Nächstes kommt" onClick={() => tun.rueckblickPanel()}>
				Jahresrückblick
			</button>
			<button className="btn sm primary" title="Kontostände eintragen, Ausgaben aus den Töpfen buchen und sehen, wie der Monat lief" onClick={() => tun.abschlussPanel()}>
				Monat abschließen
			</button>
			<select className="input sm" style={{ width: 'auto' }} aria-label="Jahr wählen" value={App.monthYear} onChange={(e) => tun.zeige({ monthYear: e.target.value })}>
				<option value="alle">Alle Jahre</option>
				{years.map((y) => (
					<option key={y} value={String(y)}>
						{y}
					</option>
				))}
			</select>
			<label className="toggle">
				<input type="checkbox" checked={App.nurEreignisse} onChange={(e) => tun.zeige({ nurEreignisse: e.target.checked })} />
				<span className="track" />
				Nur Monate mit Ereignissen
			</label>
			<button className="btn sm quiet" onClick={tun.jahreKlappen}>
				Alle aufklappen
			</button>
			<button className="btn sm" onClick={tun.csvHerunterladen}>
				<Zeichen name="table" /> Als CSV exportieren
			</button>
		</>
	);
}
