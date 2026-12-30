import { t } from '@lingui/core/macro';
import { Trans } from '@lingui/react/macro';
import { useState, type ReactNode } from 'react';
import type { GeheimnisArt, GeheimnisFrage, Speicher, SpeicherFragen } from '$lib/financePlan/speicher';
import type { Fenster } from '../fenster';
import { AenderungenDialog, aenderungenSatz, type Meldungen } from '../meldungen';
import { Haken } from '../Panel';
import { useUi } from '../ui';
import { useStand } from '../useStand';
import { zuerst } from '../zeiger';
import { Zeichen, type ZeichenName } from '../Zeichen';
import { Absaetze, Bestaetigen, Dialog } from './Dialog';

/** What $lib/financePlan/speicher uses to ask and report */
export function speicherFragen(fenster: Fenster, meldungen: Meldungen): SpeicherFragen {
	return {
		geheimnis: <T,>(frage: GeheimnisFrage<T>) => fenster.frage<T>((antworte) => <GeheimnisDialog frage={frage} antworte={antworte} />, !frage.abbrechen),
		code: async (frage) => (await fenster.frage<true>((antworte) => <CodeDialog frage={frage} antworte={antworte} melde={meldungen.melde} />, frage.pflicht)) ?? false,
		einlass: (frage) => fenster.zeigeDialog(<EinlassDialog {...frage} zu={fenster.dialogZu} melde={meldungen.melde} />),
		bestaetigen: async (frage) => (await fenster.frage<boolean>((antworte) => <Bestaetigen {...frage} antworte={antworte} />)) ?? false,
		version: (liste) => fenster.frage<string>((antworte) => <VersionDialog liste={liste} antworte={antworte} />),
		gesperrt: (grund) => fenster.zeigeDialog(<GesperrtDialog {...grund} />, true),
		offen: fenster.offen,
		melde: meldungen.melde,
		aenderungen(satz, liste, nachsatz) {
			const { text, mehr } = aenderungenSatz(satz, liste, nachsatz);
			meldungen.melde(text, mehr ? { label: t`Alle ansehen`, fn: () => fenster.zeigeDialog(<AenderungenDialog satz={satz} liste={liste} zu={fenster.dialogZu} />) } : undefined);
		},
	};
}

const meldung = (e: unknown) => (e instanceof Error && e.message ? e.message : String(e));

/** What the field is called, and what belongs in it */
const FELDER: Record<GeheimnisArt, { name: string; platzhalter?: string }> = {
	fulmio: { name: t`Dein Passwort für Fulmio` },
	frueher: { name: t`Finanzplan-Passwort` },
	code: { name: t`Dein Code`, platzhalter: 'XXXX-XXXX-XXXX-XXXX' },
	einlass: { name: t`Der Code von dort`, platzhalter: 'XXXX-XXXX-XXXX' }
};

/**
 * Asks for something that opens the plan. If there are several ways, the others are behind links. The
 * dialog stays open until the input fits.
 */
function GeheimnisDialog<T>({ frage, antworte }: { frage: GeheimnisFrage<T>; antworte: (a: T | null) => void }) {
	const [nr, setNr] = useState(0);
	const [eingabe, setEingabe] = useState('');
	const [fehler, setFehler] = useState('');
	const [rechnet, setRechnet] = useState(false);
	const weg = frage.wege[nr], feld = FELDER[weg.art], passwort = weg.art === 'fulmio' || weg.art === 'frueher';

	async function absenden() {
		setFehler(eingabe ? '' : passwort ? t`Bitte das Passwort eingeben.` : t`Bitte den Code eingeben.`);
		if (!eingabe) return;
		setRechnet(true);
		await weg.pruefen(eingabe).then(antworte, (e: unknown) => {
			setFehler(meldung(e));
			setRechnet(false);
		});
	}
	function wechsle(zu: number) {
		setNr(zu);
		setEingabe('');
		setFehler('');
	}
	return (
		<Dialog
			titel={weg.titel}
			onAbsenden={() => void absenden()}
			fuss={
				<>
					{frage.abbrechen ? (
						<button type="button" className="btn quiet" onClick={() => antworte(null)}>
							{t`Abbrechen`}
						</button>
					) : (
						<ZurApp className="btn quiet left" />
					)}
					<button type="submit" className="btn primary" disabled={rechnet}>
						{rechnet ? t`Einen Moment …` : weg.ok}
					</button>
				</>
			}
		>
			<div className="sa-intro">
				<Absaetze text={weg.text} />
			</div>
			{/* So that the password manager offers the one from before for it, and not that of Fulmio */}
			{/* eslint-disable-next-line lingui/no-unlocalized-strings -- the name it was saved under, in every language */}
			{weg.art === 'frueher' && <input type="text" name="username" value="Finanzplan" autoComplete="username" hidden readOnly />}
			<div className="sa-fields">
				<label className="field">
					<span className="sa-label">{feld.name}</span>
					<input
						key={weg.art}
						className="input"
						value={eingabe}
						onChange={(e) => setEingabe(e.target.value)}
						{...(passwort ? { type: 'password', autoComplete: 'current-password' } : { type: 'text', autoComplete: 'off', placeholder: feld.platzhalter, spellCheck: false, autoCapitalize: 'characters' })}
						ref={zuerst}
					/>
				</label>
			</div>
			{(frage.wege.length > 1 || frage.aufgeben) && (
				<div className="small-print sa-alt">
					{frage.wege.map((anderer, i) => i !== nr && anderer.link && <Link key={anderer.art} text={anderer.link} onClick={() => wechsle(i)} />)}
					{frage.aufgeben && <Link text={frage.aufgeben} onClick={() => antworte(null)} />}
				</div>
			)}
			<Fehler text={fehler} />
		</Dialog>
	);
}
const Link = ({ text, onClick }: { text: string; onClick: () => void }) => (
	<p>
		<button type="button" className="sa-link" onClick={onClick}>
			{text}
		</button>
	</p>
);

const Fehler = ({ text }: { text: string }) => (
	<p className="sa-err status-gap" role="alert" hidden={!text}>
		{text}
	</p>
);
const ZurApp = ({ className }: { className: string }) => (
	<a className={className} href="/">
		{t`Zu Fulmio`}
	</a>
);

async function kopiere(code: string, melde: (text: string) => void) {
	await navigator.clipboard.writeText(code).then(
		() => melde(t`Code kopiert.`),
		() => melde(t`Kopieren ging nicht, bitte abschreiben.`)
	);
}

/** Shows a new recovery code of the account once; it only counts once it has been noted */
function CodeDialog({ frage, antworte, melde }: { frage: Parameters<SpeicherFragen['code']>[0]; antworte: (a: true | null) => void; melde: (text: string) => void }) {
	const [notiert, setNotiert] = useState(false);
	const [passwort, setPasswort] = useState('');
	const [rechnet, setRechnet] = useState(false);
	const [fehler, setFehler] = useState('');
	const fertig = notiert && !rechnet && (!frage.passwort || !!passwort);

	async function absenden() {
		if (!fertig) return;
		setRechnet(true);
		setFehler('');
		await frage.anlegen(passwort).then(
			() => antworte(true),
			(e: unknown) => {
				setFehler(meldung(e));
				setRechnet(false);
			}
		);
	}
	return (
		<Dialog
			titel={t`Dein neuer Recovery-Code`}
			onAbsenden={() => void absenden()}
			fuss={
				<>
					{!frage.pflicht && (
						<button type="button" className="btn quiet" onClick={() => antworte(null)}>
							{t`Später`}
						</button>
					)}
					<button type="submit" className="btn primary" disabled={!fertig}>
						{rechnet ? t`Einen Moment …` : t`Fertig`}
					</button>
				</>
			}
		>
			<p>{t`Vergisst du dein Fulmio-Passwort, bringt er dein Konto und deinen Finanzplan zurück. Schreib ihn auf oder leg ihn in einen Passwort-Manager, Fulmio zeigt ihn nur jetzt. Der alte Recovery-Code gilt dann nicht mehr.`}</p>
			<p className="sa-code" aria-label={t`Recovery-Code`}>
				{frage.code}
			</p>
			<div className="small-print">
				<Link text={t`Code kopieren`} onClick={() => void kopiere(frage.code, melde)} />
			</div>
			<div style={{ marginTop: 14 }}>
				<Haken an={notiert} onAn={setNotiert}>
					{t`Ich habe den Code notiert`}
				</Haken>
			</div>
			{frage.passwort && (
				<div className="sa-fields">
					<label className="field">
						<span className="sa-label">{FELDER.fulmio.name}</span>
						<input className="input" type="password" autoComplete="current-password" value={passwort} onChange={(e) => setPasswort(e.target.value)} />
					</label>
				</div>
			)}
			<Fehler text={fehler} />
		</Dialog>
	);
}

/** A code for whoever comes in next. It only helps somebody whom an admin has already added to the plan. */
function EinlassDialog({ code, namen, zu, melde }: { code: string; namen: string[]; zu: () => void; melde: (text: string) => void }) {
	const [name] = namen;
	return (
		<Dialog
			titel={t`Jemanden hereinlassen`}
			fuss={
				<button type="button" className="btn primary" onClick={zu}>
					{t`Fertig`}
				</button>
			}
		>
			<p>
				{namen.length === 1
					? t`Zeig ${name} diesen Code oder lies ihn vor. ${name} öffnet in Fulmio den Finanzplan und gibt ihn dort ein, einmal genügt.`
					: t`Zeig diesen Code allen, die noch fehlen: ${namen.join(', ')}. Sie öffnen in Fulmio den Finanzplan und geben ihn dort ein, einmal genügt.`}
			</p>
			<p className="sa-code" aria-label={t`Code zum Hereinlassen`}>
				{code}
			</p>
			<div className="small-print">
				<Link text={t`Code kopieren`} onClick={() => void kopiere(code, melde)} />
			</div>
			<p className="small-print">{t`Er gilt sieben Tage und nur für Leute, die ein Admin zu diesem Plan hinzugefügt hat.`}</p>
		</Dialog>
	);
}

function VersionDialog({ liste, antworte }: { liste: { wert: string; label: string }[]; antworte: (wert: string | null) => void }) {
	const [wahl, setWahl] = useState(liste[0].wert);
	return (
		<Dialog
			titel={t`Früheren Stand zurückholen`}
			onAbsenden={() => antworte(wahl)}
			fuss={
				<>
					<button type="button" className="btn quiet" onClick={() => antworte(null)}>
						{t`Abbrechen`}
					</button>
					<button type="submit" className="btn primary">
						{t`Zurückholen`}
					</button>
				</>
			}
		>
			<p className="muted">
				{t`Fulmio hebt frühere Stände 30 Tage lang auf: den Stand vor jeder Sitzung und vor jeder Änderung von jemand anderem. Was du jetzt ersetzt, kommt selbst in die Liste, und „Rückgängig“ holt es auch zurück.`}
			</p>
			<div className="sa-fields">
				<label className="field">
					<span>{t`Stand von`}</span>
					<select className="input" value={wahl} onChange={(e) => setWahl(e.target.value)}>
						{liste.map((v) => (
							<option key={v.wert} value={v.wert}>
								{v.label}
							</option>
						))}
					</select>
				</label>
			</div>
		</Dialog>
	);
}

/** No way forward here: only back to Fulmio or reload */
function GesperrtDialog({ titel, text, erneut, extra }: Parameters<SpeicherFragen['gesperrt']>[0]) {
	return (
		<Dialog
			titel={titel}
			fuss={
				<>
					<ZurApp className={`btn ${erneut ? 'quiet left' : 'primary'}`} />
					{extra && (
						<button className="btn" type="button" onClick={extra.fn}>
							{extra.label}
						</button>
					)}
					{erneut && (
						<button className="btn primary" type="button" onClick={() => location.reload()}>
							{t`Erneut versuchen`}
						</button>
					)}
				</>
			}
		>
			<p>{text}</p>
		</Dialog>
	);
}

/** "Speicherort und Daten": where the plan is stored and everything that can be done with it as a whole */
export function SpeicherDialog({ speicher }: { speicher: Speicher }) {
	const { App, tun } = useUi();
	const s = useStand(speicher.status);
	const [touch] = useState(() => window.matchMedia('(pointer: coarse)').matches);
	const bereit = s.modus === 'offen', plan = !!App.data;

	return (
		<>
			<div className="m-body">
				<h2>{t`Speicherort und Daten`}</h2>
				<div className="store-box">
					<div className="row">
						<span className={`dot ${s.fehler ? 'warn' : bereit ? '' : 'action'}`} />
						{bereit ? t`Verschlüsselt in Fulmio` : t`Finanzplan gesperrt`}
					</div>
					<p className="muted">
						{bereit ? <WoErLiegt andere={s.andere} gesichert={s.gesichert} mitCode={s.mitCode} /> : t`Er ist hier noch nicht offen. Lade die Seite neu.`}
						{s.fehler && (
							<>
								<br />
								<span className="status-gap">{t`Letzter Fehler: ${s.fehler}`}</span>
							</>
						)}
					</p>
				</div>
				<div className="store-actions">
					<Knopf zeichen="down" an={plan} onClick={tun.planHerunterladen}>
						{t`Stand als daten.js herunterladen`}
					</Knopf>
					<Knopf zeichen="up" an={bereit} onClick={tun.importieren}>
						{t`Daten importieren`}
					</Knopf>
					<Knopf zeichen="history" an={bereit} onClick={() => void speicher.zurueckholen()}>
						{t`Früheren Stand zurückholen`}
					</Knopf>
					<Knopf zeichen="table" an={plan} onClick={tun.csvHerunterladen}>
						{t`Monatswerte als CSV`}
					</Knopf>
					{!s.gesichert && (
						<Knopf zeichen="key" an={bereit} onClick={() => void speicher.kontoSichern()}>
							{t`Auf allen Geräten öffnen`}
						</Knopf>
					)}
					{s.warten.length > 0 && (
						<Knopf zeichen="key" an={bereit} onClick={() => void speicher.hereinlassen()}>
							{t`Jemanden hereinlassen`}
						</Knopf>
					)}
					{s.gesichert && !s.mitCode && (
						<Knopf zeichen="lock" an={bereit} onClick={() => void speicher.codeErstellen()}>
							{t`Neuer Recovery-Code`}
						</Knopf>
					)}
					{touch && (
						<Knopf
							zeichen="undo"
							an={App.kannZurueck}
							onClick={() => {
								tun.dialogZu();
								tun.undo();
							}}
						>
							{t`Letzte Änderung rückgängig`}
						</Knopf>
					)}
					<Knopf zeichen="reset" klasse=" danger" an={plan && bereit} onClick={() => void speicher.zuruecksetzen()}>
						{t`Alles zurücksetzen`}
					</Knopf>
				</div>
				<p className="small-print">
					{t`Frühere Stände hebt Fulmio 30 Tage lang auf.`} {!touch && t`Mit ⌘Z oder Strg+Z machst du die letzte Änderung rückgängig.`}
				</p>
			</div>
			<div className="m-foot">
				<a
					className="btn quiet left"
					href="/"
					onClick={(ev) => {
						ev.preventDefault();
						tun.dialogZu();
						void tun.zurApp();
					}}
				>
					{t`Zu Fulmio`}
				</a>
				<button type="button" className="btn primary" onClick={tun.dialogZu}>
					{t`Fertig`}
				</button>
			</div>
		</>
	);
}
function Knopf({ zeichen, an, klasse = '', onClick, children }: { zeichen: ZeichenName; an: boolean; klasse?: string; onClick: () => void; children: ReactNode }) {
	return (
		<button type="button" className={`btn${klasse}`} disabled={!an} onClick={onClick}>
			<Zeichen name={zeichen} /> {children}
		</button>
	);
}
function WoErLiegt({ andere, gesichert, mitCode }: { andere: string[]; gesichert: boolean; mitCode: boolean }) {
	const namen = andere.map((name, i) => (
		<span key={name}>
			{i > 0 && ', '}
			<b>{name}</b>
		</span>
	));
	const fehlt = !gesichert
		? t`Auf anderen Geräten geht er erst auf, wenn du hier einmal dein Fulmio-Passwort eingibst.`
		: !mitCode && t`Vergisst du dein Fulmio-Passwort, ist der Plan verloren. Ein neuer Recovery-Code rettet beides.`;
	return (
		<>
			{t`Jede Änderung wird auf diesem Gerät verschlüsselt und dann in Fulmio gespeichert. Dein Fulmio-Passwort öffnet den Plan auf jedem Gerät. Sonst kann ihn niemand lesen, auch kein Admin.`}{' '}
			{andere.length ? <Trans>Geteilt mit {namen}.</Trans> : t`Nur du hast Zugriff. Teilen richtet ein Admin in Fulmio unter Admin › Finanzplan ein.`}
			{fehlt && (
				<>
					<br />
					<span className="status-gap">{fehlt}</span>
				</>
			)}
		</>
	);
}
