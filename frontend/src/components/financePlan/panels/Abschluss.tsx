import { plural, t } from '@lingui/core/macro';
import { Activity, useEffect, useRef, useState, type KeyboardEvent, type ReactNode, type RefObject } from 'react';
import { flushSync } from 'react-dom';
import {
	abschlussDatum,
	abschlussMonat,
	abschlussVergleich,
	erwartet,
	mitDepot,
	toepfeImMonat,
	vergleichKurz,
	vergleichSatz,
	type AbschlussMonat,
	type AbschlussVergleich,
	type TopfImMonat,
} from '$lib/financePlan/abschluss';
import { eur, fmtInput, MONATE, monthLong, nowIdx, parseNum, sum, uid, ymToIdx } from '$lib/financePlan/format';
import type { Aenderung } from '$lib/financePlan/gilt';
import { aktivesSzenario, heuteDatum, type Buchung, type FinanzDaten, type Szenario } from '$lib/financePlan/model';
import { verlassenMitEnter, zahl } from '../felder';
import { Feld } from '../Panel';
import { useUi } from '../ui';
import { Zeichen } from '../Zeichen';
import { mitFinger } from '../zeiger';
import { Erinnerung } from './Erinnerung';
import { useFormular, Vorschau, ZahlFeld } from './formular';
import { Kopf, NurMeldung, Rahmen, Schliessen } from './Rahmen';

type Monat = Pick<AbschlussMonat, 'mi' | 'mk' | 'erledigt'>;
interface Ausgabe {
	id: string;
	topf: string;
	betrag: string;
	text: string;
}
interface Eingabe {
	spar: string;
	depot: string;
	ausgaben: Ausgabe[];
	notiz: string;
}

/** Step by step: balances, expenses from the pots (only with pots), note, close */
type Schritt = 'stand' | 'toepfe' | 'notiz' | 'fertig';

const leereAusgabe = (topf: string): Ausgabe => ({ id: uid(), topf, betrag: '', text: '' });
const notizVon = (sz: Szenario, mk: string): string => sz.monate[mk]?.notiz || '';

function welcherMonat(data: FinanzDaten, sz: Szenario, mk: string | undefined): Monat | null {
	return mk ? { mi: ymToIdx(mk), mk, erledigt: mk in data.ist } : abschlussMonat(data, sz, nowIdx(), new Date().getDate());
}

/** The whole closing as one change. Without an investment account balance (null), the plan applies there */
const abschliessen =
	(mk: string, spar: number, depot: number | null | undefined, buchungen: Buchung[], notiz: string): Aenderung =>
	(d) => {
		d.ist[mk] = spar;
		if (depot !== undefined) {
			const stand = { ...d.istDepot };
			if (depot === null) delete stand[mk];
			else stand[mk] = depot;
			if (Object.keys(stand).length) d.istDepot = stand;
			else delete d.istDepot;
		}
		d.ruecklagen.buchungen.push(...buchungen);
		const s = aktivesSzenario(d), monat = { ...(s.monate[mk] ?? { korrektur: 0, notiz: '' }), notiz };
		if (!monat.korrektur && !monat.notiz && monat.depot === undefined) delete s.monate[mk];
		else s.monate[mk] = monat;
	};

/**
 * Month-end closing: actual balances, expenses from the pots and a note in one panel. Nothing is saved until
 * "Abschließen", and then as one change.
 */
export function AbschlussPanel({ mk }: { mk?: string }) {
	const ui = useUi();
	// Fixed when the panel opens, even if someone else closes this month in the meantime
	const [monat] = useState(() => welcherMonat(ui.App.data!, ui.S(), mk));
	if (!monat) return <NurMeldung text={t`Der Plan beginnt im ${monthLong(ymToIdx(ui.S().grund.startmonat))}. Abschließen lässt sich ein Monat, sobald er vorbei ist.`} />;
	return <Schritte monat={monat} />;
}

function useErwartet(mk: string) {
	const ui = useUi();
	return erwartet(ui.S(), ui.App.data!, mk, { personName: ui.personName });
}
function useVergleich(mk: string, spar: number | null, depot: number | null): AbschlussVergleich | null {
	const ui = useUi();
	return spar === null ? null : abschlussVergleich(ui.S(), ui.App.data!, mk, spar, depot, { personName: ui.personName });
}

/** The row in which an amount is missing or not above 0, otherwise −1 */
const falscheAusgabe = (ausgaben: Ausgabe[]): number => ausgaben.findIndex((a) => (a.text.trim() || parseNum(a.betrag) !== null) && !(zahl(a.betrag) > 0));
/** The amount field of a row */
const betragVon = (liste: Element, i: number): HTMLInputElement => liste.children[i].querySelector('input')!;

function Schritte({ monat: { mi, mk, erledigt } }: { monat: Monat }) {
	const ui = useUi(), { tun } = ui, data = ui.App.data!, sz = ui.S();
	const name = MONATE[mi % 12], mitDep = mitDepot(data, sz), altNotiz = notizVon(sz, mk);
	const toepfe = ui.App.rl ? toepfeImMonat(ui.App.rl, mi) : [];
	const { werte: e, setze, fehler, setFehler } = useFormular<Eingabe>(() => ({
		spar: fmtInput(data.ist[mk]),
		depot: fmtInput(data.istDepot?.[mk]),
		ausgaben: [leereAusgabe(toepfe[0]?.id ?? '')],
		notiz: altNotiz,
	}));
	const [nr, setNr] = useState(0);
	const schritte: Schritt[] = toepfe.length ? ['stand', 'toepfe', 'notiz', 'fertig'] : ['stand', 'notiz', 'fertig'];
	const schritt = schritte[nr], titelFertig = erledigt ? t`Speichern` : t`Abschließen`;
	const titel = { stand: t`Kontostände`, toepfe: t`Ausgaben aus den Töpfen`, notiz: t`Notiz`, fertig: titelFertig }[schritt];

	const mitte = useRef<HTMLDivElement>(null), sparFeld = useRef<HTMLInputElement>(null), ausgabenListe = useRef<HTMLDivElement>(null), notizFeld = useRef<HTMLTextAreaElement>(null);
	useEffect(() => {
		mitte.current!.scrollTop = 0;
		if (mitFinger()) return;
		if (schritt === 'stand') sparFeld.current!.focus();
		else if (schritt === 'toepfe') betragVon(ausgabenListe.current!, 0).focus();
		else if (schritt === 'notiz') notizFeld.current!.focus();
	}, [schritt]);

	const spar = parseNum(e.spar), depot = mitDep ? parseNum(e.depot) : null, notiz = e.notiz.trim();
	const gebucht = e.ausgaben.map((a) => ({ von: a.topf, betrag: zahl(a.betrag), text: a.text.trim() })).filter((a) => a.betrag > 0);
	const vergleich = useVergleich(mk, spar, depot), satz = vergleich && vergleichSatz(vergleich);

	function gehe(zu: number) {
		setNr(zu);
		setFehler('');
	}
	/** Move on once this step is correct */
	function absenden() {
		if (spar === null) {
			setFehler(t`Bitte tragt den Stand des Sparkontos Ende ${name} ein.`);
			sparFeld.current?.focus();
			return;
		}
		const falsch = schritt === 'toepfe' ? falscheAusgabe(e.ausgaben) : -1;
		if (falsch >= 0) {
			setFehler(t`Bitte einen Betrag über 0 eintragen oder die Zeile entfernen.`);
			betragVon(ausgabenListe.current!, falsch).focus();
			return;
		}
		if (schritt === 'fertig') speichern(spar);
		else gehe(nr + 1);
	}
	function speichern(stand: number) {
		const datum = abschlussDatum(mk, heuteDatum());
		const buchungen = gebucht.map((a): Buchung => ({ id: uid(), art: 'ausgabe', datum, betrag: Math.round(a.betrag * 100) / 100, von: a.von, nach: '', text: a.text }));
		// The note also goes into the scenarios that had the same one for the month
		const ziele = notiz === altNotiz ? [] : data.szenarien.filter((s) => s.id !== sz.id && notizVon(s, mk) === altNotiz).map((s) => s.id);
		const was = erledigt ? t`${name} gespeichert` : t`${name} abgeschlossen`;
		tun.panelZu();
		tun.commit(abschliessen(mk, stand, mitDep ? depot : undefined, buchungen, notiz), {
			ziele,
			toast: vergleich ? `${was}, ${vergleichKurz(vergleich)}.` : `${was}.`,
			undoable: true,
		});
	}
	return (
		<Rahmen
			mitte={mitte}
			onAbsenden={absenden}
			kopf={
				<>
					<Kopf titel={t`Monatsabschluss ${monthLong(mi)}`}>
						{t`Schritt ${nr + 1} von ${schritte.length}: ${titel}`}
					</Kopf>
					<Schliessen />
				</>
			}
			fuss={
				<>
					{nr > 0 && (
						<button type="button" className="btn quiet sa-abs-zurueck" onClick={() => gehe(nr - 1)}>
							{t`Zurück`}
						</button>
					)}
					<button type="button" className="btn quiet" onClick={tun.panelZu}>
						{t`Abbrechen`}
					</button>
					<button type="submit" className="btn primary">
						{schritt === 'fertig' ? titelFertig : t`Weiter`}
					</button>
				</>
			}
		>
			<Teil zeigen={schritt === 'stand'}>
				<Kontostaende e={e} setze={setze} monat={name} mk={mk} mitDepot={mitDep} sparFeld={sparFeld} satz={satz} />
			</Teil>
			{toepfe.length > 0 && (
				<Teil zeigen={schritt === 'toepfe'}>
					<Toepfe ausgaben={e.ausgaben} onAusgaben={(ausgaben) => setze({ ausgaben })} toepfe={toepfe} monat={name} liste={ausgabenListe} />
				</Teil>
			)}
			<Teil zeigen={schritt === 'notiz'}>
				<Feld label={t`Was war im ${name} besonders?`} hinweis={t`Optional. Steht in „Monat für Monat“ und im Kapitaldiagramm beim Monat.`}>
					<textarea className="input" name="notiz" rows={3} ref={notizFeld} value={e.notiz} placeholder={t`z. B. Waschmaschine ersetzt, Bonus bekommen`} onChange={(ev) => setze({ notiz: ev.target.value })} />
				</Feld>
			</Teil>
			<Teil zeigen={schritt === 'fertig'}>
				<ul className="sa-abs-summe">
					<Summe label={t`Sparkonto`}>{eur(spar)}</Summe>
					{mitDep && <Summe label={t`Depot`}>{depot === null ? t`wie im Plan` : eur(depot)}</Summe>}
					{toepfe.length > 0 && (
						<Summe label={gebucht.length ? plural(gebucht.length, { one: 'Eine Ausgabe aus den Töpfen', other: '# Ausgaben aus den Töpfen' }) : t`Keine Ausgabe aus den Töpfen`}>
							{gebucht.length > 0 && eur(sum(gebucht, (a) => a.betrag))}
						</Summe>
					)}
					<Summe label={t`Notiz`} className="sa-abs-notiz">
						{notiz || '–'}
					</Summe>
				</ul>
				<p className="sa-abs-satz">{satz}</p>
				<Erinnerung />
			</Teil>
			<Vorschau fehler={fehler} />
		</Rahmen>
	);
}

/** One step. Going back finds everything as it was; the reminder only loads once it is visible */
const Teil = ({ zeigen, children }: { zeigen: boolean; children: ReactNode }) => (
	<Activity mode={zeigen ? 'visible' : 'hidden'}>
		<section className="sa-abs-teil">{children}</section>
	</Activity>
);

function Kontostaende({ e, setze, monat, mk, mitDepot: mitDep, sparFeld, satz }: {
	e: Eingabe;
	setze: (change: Partial<Eingabe>) => void;
	monat: string;
	mk: string;
	mitDepot: boolean;
	sparFeld: RefObject<HTMLInputElement | null>;
	satz: string | null;
}) {
	const erw = useErwartet(mk);
	const laut = (v: number) => t`Laut Plan etwa ${eur(v)}.`;
	return (
		<>
			<p className="hint" style={{ fontSize: 13.5 }}>
				{mitDep ? t`Was lag Ende ${monat} auf den Konten? Am besten der Stand aus dem Kontoauszug.` : t`Was lag Ende ${monat} auf dem Sparkonto? Am besten der Stand aus dem Kontoauszug.`}
			</p>
			<Feld label={t`Sparkonto`} hinweis={erw && laut(mitDep ? erw.spar : erw.gesamt)}>
				<ZahlFeld einheit="€" name="spar" ref={sparFeld} value={e.spar} placeholder="0" onWert={(spar) => setze({ spar })} />
			</Feld>
			{mitDep && (
				<Feld label={t`Depot`} hinweis={`${erw ? laut(erw.depot) : ''} ${t`Leer gelassen gilt der Plan.`}`}>
					<ZahlFeld einheit="€" name="dep" value={e.depot} placeholder="0" onWert={(depot) => setze({ depot })} />
				</Feld>
			)}
			<p className="sa-abs-satz" aria-live="polite">
				{satz}
			</p>
		</>
	);
}

function Toepfe({ ausgaben, onAusgaben, toepfe, monat, liste }: { ausgaben: Ausgabe[]; onAusgaben: (neu: Ausgabe[]) => void; toepfe: TopfImMonat[]; monat: string; liste: RefObject<HTMLDivElement | null> }) {
	const aendere = (a: Ausgabe, change: Partial<Ausgabe>) => onAusgaben(ausgaben.map((x) => (x === a ? { ...a, ...change } : x)));
	/** The last row stays, just empty */
	const entferne = (a: Ausgabe) => (ausgaben.length > 1 ? onAusgaben(ausgaben.filter((x) => x !== a)) : aendere(a, { betrag: '', text: '' }));
	function dazu() {
		// same pot as in the row before; the new field gets focus within the same tap, or the phone keyboard would stay closed
		flushSync(() => onAusgaben([...ausgaben, leereAusgabe(ausgaben[ausgaben.length - 1].topf)]));
		betragVon(liste.current!, ausgaben.length).focus();
	}
	return (
		<>
			<p className="hint" style={{ fontSize: 13.5 }}>
				{t`Was habt ihr im ${monat} aus den Töpfen bezahlt? Jede Ausgabe steht danach im Reiter Rücklagen.`}
			</p>
			<ul className="sa-abs-toepfe">
				{toepfe.map((topf) => (
					<TopfStand key={topf.id} topf={topf} neu={ausgaben.filter((a) => a.topf === topf.id && zahl(a.betrag) > 0)} />
				))}
			</ul>
			<div className="sa-abs-ausgaben" ref={liste}>
				{ausgaben.map((a) => (
					<AusgabeZeile key={a.id} a={a} toepfe={toepfe} aendere={(change) => aendere(a, change)} entferne={() => entferne(a)} />
				))}
			</div>
			<button type="button" className="btn sm quiet sa-abs-plus" onClick={dazu}>
				<Zeichen name="plus" /> {t`Weitere Ausgabe`}
			</button>
		</>
	);
}

/** What is in the pot at the end of the month, including the expenses just entered */
function TopfStand({ topf, neu }: { topf: TopfImMonat; neu: Ausgabe[] }) {
	const rest = topf.stand - sum(neu, (a) => zahl(a.betrag));
	const gebucht = topf.ausgaben.map((b) => `${b.text || t`Ausgabe`} ${eur(b.betrag)}`).join(', ');
	return (
		<li>
			<span>
				{topf.name}
				{gebucht && <small>{t`schon gebucht: ${gebucht}`}</small>}
			</span>
			<b className={rest < -0.5 ? 'neg' : undefined}>{neu.length > 0 ? t`bleibt ${eur(rest)}` : eur(rest)}</b>
		</li>
	);
}

function AusgabeZeile({ a, toepfe, aendere, entferne }: { a: Ausgabe; toepfe: TopfImMonat[]; aendere: (change: Partial<Ausgabe>) => void; entferne: () => void }) {
	const wofuer = useRef<HTMLInputElement>(null);
	/** Enter jumps to the next field instead of moving on a step */
	function insNaechste(ev: KeyboardEvent) {
		if (ev.key !== 'Enter') return;
		ev.preventDefault();
		wofuer.current!.focus();
	}
	return (
		<div className="sa-abs-zeile">
			<select className="input" aria-label={t`Topf`} value={a.topf} onChange={(ev) => aendere({ topf: ev.target.value })}>
				{toepfe.map((topf) => (
					<option key={topf.id} value={topf.id}>
						{topf.name}
					</option>
				))}
			</select>
			<ZahlFeld einheit="€" value={a.betrag} placeholder="0" aria-label={t`Betrag`} onKeyDown={insNaechste} onWert={(betrag) => aendere({ betrag })} />
			{/* data-f and data-abs arrange the row on the phone (finanzplan.css) */}
			<input
				className="input"
				data-f="text"
				ref={wofuer}
				value={a.text}
				placeholder={t`Wofür`}
				aria-label={t`Wofür`}
				autoComplete="off"
				onKeyDown={verlassenMitEnter}
				onChange={(ev) => aendere({ text: ev.target.value })}
			/>
			<button type="button" className="icon-btn sm" data-abs="weg" aria-label={t`Ausgabe entfernen`} onClick={entferne}>
				<Zeichen name="x" />
			</button>
		</div>
	);
}

function Summe({ label, className, children }: { label: string; className?: string; children: ReactNode }) {
	return (
		<li>
			<span>{label}</span>
			<b className={className}>{children}</b>
		</li>
	);
}
