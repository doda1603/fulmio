import { t } from '@lingui/core/macro';
import { Trans } from '@lingui/react/macro';
import { useState, type ReactNode } from 'react';
import type { GeheimnisFrage, PasswortAntwort, PasswortFrage, Speicher, SpeicherFragen } from '$lib/financePlan/speicher';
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
		passwort: <T,>(frage: PasswortFrage<T>) => fenster.frage<PasswortAntwort<T>>((antworte) => <PasswortDialog frage={frage} antworte={antworte} />, !frage.abbrechen),
		code: async (frage) => (await fenster.frage<true>((antworte) => <CodeDialog frage={frage} antworte={antworte} melde={meldungen.melde} />, frage.pflicht)) ?? false,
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

/**
 * Asks for the finance plan password, sets a new one or, via the link, takes the recovery code. The
 * dialog stays open until the input fits.
 */
function PasswortDialog<T>({ frage, antworte }: { frage: PasswortFrage<T>; antworte: (a: PasswortAntwort<T> | null) => void }) {
	const [mitCode, setMitCode] = useState(false);
	const [eingabe, setEingabe] = useState({ erste: '', zweite: '' });
	const [fehler, setFehler] = useState('');
	const [rechnet, setRechnet] = useState(false);
	const aktiv: GeheimnisFrage<T> = mitCode && frage.code ? frage.code : frage;
	const neu = !!frage.neu && !mitCode;

	async function absenden() {
		const { erste, zweite } = eingabe;
		const falsch = !erste
			? mitCode
				? t`Bitte den Code eingeben.`
				: t`Bitte das Passwort eingeben.`
			: neu && erste.length < 8
				? t`Bitte mindestens 8 Zeichen.`
				: neu && erste !== zweite
					? t`Die beiden Eingaben sind nicht gleich.`
					: '';
		setFehler(falsch);
		if (falsch) return;
		setRechnet(true);
		await aktiv.pruefen(erste).then(
			(wert) => antworte({ wert, mitCode }),
			(e: unknown) => {
				setFehler(meldung(e));
				setRechnet(false);
			}
		);
	}
	function code() {
		setMitCode(true);
		setEingabe({ erste: '', zweite: '' });
		setFehler('');
	}
	return (
		<Dialog
			titel={aktiv.titel}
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
						{rechnet ? t`Einen Moment …` : aktiv.ok}
					</button>
				</>
			}
		>
			<div className="sa-intro">
				<Absaetze text={aktiv.text} />
			</div>
			{/* So that the password manager knows what the password is for */}
			{/* eslint-disable-next-line lingui/no-unlocalized-strings -- the name of the saved entry, a second language must not make a second one */}
			<input type="text" name="username" value="Finanzplan" autoComplete="username" hidden readOnly />
			<div className="sa-fields">
				<label className="field">
					<span className="sa-label">{mitCode ? t`Wiederherstellungscode` : neu ? t`Neues Finanzplan-Passwort` : t`Finanzplan-Passwort`}</span>
					<input
						key={mitCode ? 'code' : 'passwort'}
						className="input"
						value={eingabe.erste}
						onChange={(e) => {
							const erste = e.target.value;
							setEingabe((alt) => ({ ...alt, erste }));
						}}
						{...(mitCode
							? { type: 'text', autoComplete: 'off', placeholder: 'PLAN-XXXX-XXXX-XXXX-XXXX', spellCheck: false, autoCapitalize: 'characters' }
							: { type: 'password', autoComplete: neu ? 'new-password' : 'current-password' })}
						ref={zuerst}
					/>
				</label>
				{neu && (
					<label className="field">
						<span>{t`Noch einmal`}</span>
						<input
							className="input"
							type="password"
							autoComplete="new-password"
							value={eingabe.zweite}
							onChange={(e) => {
								const zweite = e.target.value;
								setEingabe((alt) => ({ ...alt, zweite }));
							}}
						/>
					</label>
				)}
			</div>
			{frage.code && !mitCode && (
				<p className="small-print sa-alt">
					<button type="button" className="sa-link" onClick={code}>
						{frage.code.link}
					</button>
				</p>
			)}
			<Fehler text={fehler} />
		</Dialog>
	);
}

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

/** Shows the recovery code once; the key slot only exists once the code has been noted */
function CodeDialog({ frage, antworte, melde }: { frage: Parameters<SpeicherFragen['code']>[0]; antworte: (a: true | null) => void; melde: (text: string) => void }) {
	const [notiert, setNotiert] = useState(false);
	const [rechnet, setRechnet] = useState(false);
	const [fehler, setFehler] = useState('');

	async function kopieren() {
		await navigator.clipboard.writeText(frage.code).then(
			() => melde(t`Code kopiert.`),
			() => melde(t`Kopieren ging nicht, bitte abschreiben.`)
		);
	}
	async function absenden() {
		if (!notiert || rechnet) return;
		setRechnet(true);
		setFehler('');
		await frage.anlegen().then(
			() => antworte(true),
			(e: unknown) => {
				setFehler(meldung(e));
				setRechnet(false);
			}
		);
	}
	return (
		<Dialog
			titel={t`Wiederherstellungscode`}
			onAbsenden={() => void absenden()}
			fuss={
				<>
					{!frage.pflicht && (
						<button type="button" className="btn quiet" onClick={() => antworte(null)}>
							{t`Abbrechen`}
						</button>
					)}
					<button type="submit" className="btn primary" disabled={!notiert || rechnet}>
						{rechnet ? t`Einen Moment …` : t`Fertig`}
					</button>
				</>
			}
		>
			<p>{t`Mit diesem Code öffnet ihr den Plan, wenn das Finanzplan-Passwort vergessen ist. Er gilt für alle, die den Plan teilen. Schreib ihn auf oder leg ihn in einen Passwort-Manager, Fulmio zeigt ihn nur jetzt.`}</p>
			<p className="sa-code" aria-label={t`Wiederherstellungscode`}>
				{frage.code}
			</p>
			<p className="small-print">
				<button type="button" className="sa-link" onClick={() => void kopieren()}>
					{t`Code kopieren`}
				</button>
			</p>
			{frage.ersetzt && (
				<p className="small-print">
					{t`Der bisherige Code öffnet den Plan danach nicht mehr direkt. Der Schlüssel des Plans selbst bleibt aber gleich: Wer den alten Code kennt und sich in Fulmio als einer von euch anmelden kann, kommt über einen früheren Stand (30 Tage) weiter an den Plan.`}
				</p>
			)}
			<div style={{ marginTop: 14 }}>
				<Haken an={notiert} onAn={setNotiert}>
					{t`Ich habe den Code notiert`}
				</Haken>
			</div>
			<Fehler text={fehler} />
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
						{bereit ? <WoErLiegt andere={s.andere} hatCode={s.hatCode} /> : t`Zum Öffnen wird das Finanzplan-Passwort gebraucht. Lade die Seite neu.`}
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
					<Knopf zeichen="key" an={bereit} onClick={() => void speicher.passwortAendern()}>
						{t`Finanzplan-Passwort ändern`}
					</Knopf>
					<Knopf zeichen="lock" an={bereit} onClick={() => void speicher.codeErstellen()}>
						{s.hatCode ? t`Neuen Wiederherstellungscode` : t`Wiederherstellungscode anlegen`}
					</Knopf>
					<Knopf zeichen="lock" an={bereit} onClick={() => void speicher.geraetSperren()}>
						{t`Auf diesem Gerät sperren`}
					</Knopf>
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
function WoErLiegt({ andere, hatCode }: { andere: string[]; hatCode: boolean }) {
	const namen = andere.map((name, i) => (
		<span key={name}>
			{i > 0 && ', '}
			<b>{name}</b>
		</span>
	));
	return (
		<>
			{t`Jede Änderung wird auf diesem Gerät verschlüsselt und dann in Fulmio gespeichert. Lesen kann den Plan nur, wer das Finanzplan-Passwort kennt, auch kein Admin.`}{' '}
			{andere.length ? <Trans>Geteilt mit {namen}.</Trans> : t`Nur du hast Zugriff. Teilen richtet ein Admin in Fulmio unter Admin › Finanzplan ein.`}
			{hatCode ? (
				` ${t`Ein Wiederherstellungscode ist angelegt.`}`
			) : (
				<>
					<br />
					<span className="status-gap">{t`Noch kein Wiederherstellungscode: Ist das Passwort vergessen, lässt sich der Plan nicht mehr öffnen.`}</span>
				</>
			)}
		</>
	);
}
