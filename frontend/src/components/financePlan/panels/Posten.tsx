import { plural, t } from '@lingui/core/macro';
import { useRef, useState } from 'react';
import { eur, fmtInput, fmtSatz, idxToYm, nowIdx, parseNum, pctSatz, sum, uid, ymToIdx } from '$lib/financePlan/format';
import type { Aenderung } from '$lib/financePlan/gilt';
import { defaultRente, istTopf, RHYTHMEN, RUECKLAGENKONTO, type Art, type FinanzDaten, type PersonNr, type Posten, type Szenario } from '$lib/financePlan/model';
import { anzeigeName, gespeicherterName } from '$lib/financePlan/namen';
import { simulate } from '$lib/financePlan/simulate';
import type { PostenVorgabe } from '../aktionen';
import { useGiltAuchFuer } from '../GiltAuchFuer';
import { Feld, Haken, Panel, Segmente } from '../Panel';
import { useUi } from '../ui';
import { insFeld, MonatFeld, useAnfangsfokus, useFormular, Vorschau, ZahlFeld } from './formular';
import { mitZielen } from './meldung';

interface Eingabe {
	art: Art;
	name: string;
	betrag: string;
	rhythmus: number;
	start: string;
	ende: string | null;
	/** own rate; it is kept while "wie Inflation" applies */
	steigerung: string;
	wieInflation: boolean;
	/** category and account as shown, `lesen` turns them into the stored names */
	kategorie: string;
	konto: string;
	/** only for a new pot: already saved up */
	anfang: string;
	person: PersonNr;
	notiz: string;
	aktiv: boolean;
}

function anfangswerte(p: Posten | null, vorgabe: PostenVorgabe, startmonat: string): Eingabe {
	const topf = !!vorgabe.topf;
	const fest = topf ? { art: 'ausgabe' as const, konto: anzeigeName(RUECKLAGENKONTO) } : {};
	if (p) {
		const { art, name, rhythmus, start, ende, wieInflation, kategorie, konto = '', person = '', notiz, aktiv } = p;
		return { art, name, betrag: fmtInput(p.betrag), rhythmus: +rhythmus, start, ende, steigerung: fmtSatz(p.steigerung), wieInflation: !!wieInflation, kategorie: anzeigeName(kategorie), konto: anzeigeName(konto), anfang: '', person, notiz, aktiv, ...fest };
	}
	return {
		art: vorgabe.art ?? 'ausgabe',
		name: vorgabe.name ?? '',
		betrag: '',
		rhythmus: vorgabe.einmalig ? 0 : 1,
		start: vorgabe.start ?? (topf ? idxToYm(Math.max(nowIdx(), ymToIdx(startmonat))) : startmonat),
		ende: null,
		steigerung: fmtSatz(0),
		wieInflation: false,
		kategorie: '',
		konto: anzeigeName(vorgabe.konto ?? ''),
		anfang: '',
		person: vorgabe.person ?? '',
		notiz: '',
		aktiv: true,
		...fest,
	};
}

type FeldName = 'name' | 'betrag' | 'ende';
interface Gelesen {
	/** empty if the item can be saved like this */
	fehler: { feld: FeldName; text: string }[];
	item: Posten;
	/** opening balance of a new pot */
	anfang: number;
}

function lesen(e: Eingabe, id: string, inflation: number): Gelesen {
	const betrag = parseNum(e.betrag), einmalig = e.rhythmus === 0, ende = einmalig ? null : e.ende;
	const fehler: Gelesen['fehler'] = [];
	if (!e.name.trim()) fehler.push({ feld: 'name', text: t`Bitte gib eine Bezeichnung ein.` });
	if (betrag === null || betrag < 0) fehler.push({ feld: 'betrag', text: t`Bitte gib einen Betrag ein, zum Beispiel 1.250.` });
	if (ende && ymToIdx(ende) < ymToIdx(e.start)) fehler.push({ feld: 'ende', text: t`Das Ende liegt vor dem Beginn.` });
	return {
		fehler,
		item: {
			id,
			art: e.art,
			name: e.name.trim(),
			betrag: betrag ?? 0,
			rhythmus: e.rhythmus,
			start: e.start,
			ende,
			steigerung: einmalig ? 0 : e.wieInflation ? inflation : (parseNum(e.steigerung) ?? 0),
			wieInflation: !einmalig && e.wieInflation,
			kategorie: gespeicherterName(e.kategorie),
			konto: e.art === 'ausgabe' ? gespeicherterName(e.konto) : '',
			person: e.person,
			notiz: e.notiz.trim(),
			aktiv: e.aktiv,
		},
		anfang: parseNum(e.anfang) ?? 0,
	};
}

/**
 * Pots are real pots of money: newly created ones go into all scenarios, and the name stays the same everywhere.
 * Everything else changes only the one shown.
 */
const speichern =
	({ item, anfang }: Gelesen, szId: string, neu: boolean): Aenderung =>
	(d) => {
		for (const s of d.szenarien) {
			const i = s.posten.findIndex((x) => x.id === item.id);
			if (s.id === szId) {
				if (i >= 0) s.posten[i] = { ...item };
				else s.posten.push({ ...item });
			} else if (istTopf(item)) {
				if (i < 0 && neu) s.posten.push({ ...item });
				else if (istTopf(s.posten[i])) s.posten[i].name = item.name;
			}
		}
		if (anfang > 0) d.ruecklagen.buchungen.push({ id: uid(), art: 'einzahlung', datum: `${item.start}-01`, betrag: Math.round(anfang * 100) / 100, von: '', nach: item.id, text: t`Anfangsbestand` });
	};

/**
 * How often and how much within the planning period. Only this item is calculated, without loans and the investment
 * account, but with retirement: a salary ends with the pension, and a separate amount in retirement replaces expenses.
 */
function vorschau(e: Eingabe, sz: Szenario, data: FinanzDaten, personName: (w: number) => string): string {
	const betrag = parseNum(e.betrag);
	if (betrag === null) return '';
	const posten: Posten = {
		id: 'x',
		art: e.art,
		name: 'x',
		betrag,
		rhythmus: e.rhythmus,
		start: e.start,
		ende: e.rhythmus === 0 ? null : e.ende,
		steigerung: parseNum(e.steigerung) ?? 0,
		wieInflation: e.wieInflation,
		kategorie: '',
		konto: '',
		person: e.person,
		notiz: '',
		aktiv: true,
	};
	const nur: Szenario = {
		...sz,
		posten: [posten],
		etappen: [],
		monate: {},
		kredite: [],
		werte: [],
		depot: undefined,
		steuer: undefined,
		grund: { ...sz.grund, startkapital: 0, pauschal: 0, rendite: 0 },
		rente: { ...(sz.rente ?? defaultRente()), netto: [0, 0] },
	};
	const faellig = simulate(nur, {}, [], data.rente, { personName }).horizon.flatMap((r) => r.items.filter((x) => x.id === 'x'));
	if (!faellig.length) return t`Fällt in den Planungszeitraum nicht an.`;
	const summe = eur(sum(faellig, (x) => x.betrag));
	return plural(faellig.length, { one: `Im Planungszeitraum einmal fällig, zusammen ${summe}.`, other: `Im Planungszeitraum #-mal fällig, zusammen ${summe}.` });
}
function useVorschau(e: Eingabe): string {
	const ui = useUi();
	return vorschau(e, ui.S(), ui.App.data!, ui.personName);
}

const titelVon = (e: Eingabe, topf: boolean, neu: boolean): string =>
	topf ? (neu ? t`Neuer Topf im Rücklagenkonto` : t`Topf bearbeiten`) : !neu ? t`Posten bearbeiten` : e.rhythmus === 0 ? t`Einmaliger Posten` : e.art === 'einnahme' ? t`Neue Einnahme` : t`Neue Ausgabe`;

/** An item of the planning or, with `vorgabe.topf`, a pot in the reserve account: an expense with a fixed account */
export function PostenPanel({ p, vorgabe }: { p: Posten | null; vorgabe: PostenVorgabe }) {
	const ui = useUi(), { App, tun } = ui;
	const sz = ui.S(), anzahl = App.data!.szenarien.length, inflation = +sz.grund.inflation || 0;
	const neu = !p, topf = !!vorgabe.topf;
	const [id] = useState(() => p?.id ?? uid());
	const { werte: e, setze, fehler, setFehler } = useFormular(() => anfangswerte(p, vorgabe, sz.grund.startmonat));
	const name = useRef<HTMLInputElement>(null), betrag = useRef<HTMLInputElement>(null), ende = useRef<HTMLDivElement>(null);
	useAnfangsfokus(neu && !vorgabe.name ? name : betrag);

	const neuerTopf = topf && neu; // goes into all scenarios by itself
	const x = lesen(e, id, inflation), aendern = x.fehler.length ? null : speichern(x, sz.id, neu);
	const gilt = useGiltAuchFuer(
		neuerTopf ? null : aendern,
		neu
			? null
			: (s) => {
					s.posten = s.posten.filter((y) => y.id !== id);
				}
	);
	const vorschauText = useVorschau(e);
	const wiederholt = e.rhythmus !== 0;

	function absenden() {
		if (!aendern) {
			setFehler(x.fehler.map((f) => f.text).join(' '));
			insFeld({ name, betrag, ende }[x.fehler[0].feld].current);
			return;
		}
		const ziele = neuerTopf ? [] : gilt.ziele, n = x.item.name;
		const was =
			neu && istTopf(x.item) && anzahl > 1
				? t`Topf „${n}“ in allen ${anzahl} Szenarien angelegt`
				: topf
					? neu
						? t`Topf „${n}“ angelegt`
						: t`Topf „${n}“ gespeichert`
					: neu
						? t`„${n}“ hinzugefügt`
						: t`„${n}“ gespeichert`;
		tun.panelZu();
		tun.commit(aendern, { ziele, toast: mitZielen(was, ziele, ui.szName), undoable: true });
	}
	function loeschen() {
		tun.panelZu();
		tun.loeschen('posten', id);
	}
	return (
		<Panel titel={titelVon(e, topf, neu)} ok={neu ? t`Hinzufügen` : t`Speichern`} onAbsenden={absenden} onLoeschen={neu ? undefined : loeschen}>
			{topf ? (
				<p className="hint" style={{ fontSize: 13.5 }}>
					{t`Die Sparrate geht per Dauerauftrag aufs Rücklagenkonto und zählt in der Planung als Ausgabe. Was ihr später aus dem Topf bezahlt, tragt ihr unter „Rücklagen“ ein.`}
					{anzahl > 1 &&
						` ${
							neu
								? t`Der neue Topf kommt in alle Szenarien. Sparrate und Zeitraum könnt ihr danach je Szenario anders einstellen.`
								: t`Der Name gilt in allen Szenarien. Ob Sparrate und Zeitraum auch in anderen gelten, wählst du unten.`
						}`}
				</p>
			) : (
				<Segmente
					label={t`Art`}
					wahl={e.art}
					onWahl={(art) => setze({ art })}
					optionen={[
						{ v: 'einnahme', label: t`Einnahme` },
						{ v: 'ausgabe', label: t`Ausgabe` },
					]}
				/>
			)}
			<Feld label={topf ? t`Name des Topfs` : t`Bezeichnung`}>
				<input
					className="input"
					name="name"
					ref={name}
					value={e.name}
					placeholder={topf ? t`z. B. Urlaub, Geschenke, Auto-Reparaturen` : e.art === 'einnahme' ? t`z. B. Gehalt` : t`z. B. Miete`}
					autoComplete="off"
					onChange={(ev) => setze({ name: ev.target.value })}
				/>
			</Feld>
			<div className="pair">
				<Feld label={topf ? t`Sparrate` : t`Betrag`}>
					<ZahlFeld einheit="€" name="betrag" ref={betrag} value={e.betrag} placeholder="0" onWert={(text) => setze({ betrag: text })} />
				</Feld>
				<Feld label={t`Rhythmus`}>
					<select className="input" name="rhythmus" value={e.rhythmus} onChange={(ev) => setze({ rhythmus: +ev.target.value })}>
						{RHYTHMEN.map((r) => (
							<option key={r.v} value={r.v}>
								{r.label}
							</option>
						))}
					</select>
				</Feld>
			</div>
			<div className="pair">
				<MonatFeld label={wiederholt ? t`Ab` : t({ message: 'Im Monat', context: 'one-off item' })} wert={e.start} onWahl={(ym) => ym && setze({ start: ym })} />
				{wiederholt && <MonatFeld label={t`Bis einschließlich`} ref={ende} wert={e.ende} onWahl={(ym) => setze({ ende: ym })} optional />}
			</div>
			{wiederholt && <Steigerung e={e} setze={setze} inflation={inflation} />}
			<Feld label={t`Kategorie`}>
				<input className="input" name="kategorie" list="kategorien" value={e.kategorie} placeholder={t`z. B. Wohnen`} autoComplete="off" onChange={(ev) => setze({ kategorie: ev.target.value })} />
			</Feld>
			{neuerTopf && (
				<Feld label={t`Schon angespart`} hinweis={t`Falls für diesen Zweck schon Geld auf dem Rücklagenkonto liegt. Wird als Einzahlung zum Start gebucht.`}>
					<ZahlFeld einheit="€" breite={180} name="anfang" value={e.anfang} placeholder="0" onWert={(text) => setze({ anfang: text })} />
				</Feld>
			)}
			{!topf && e.art === 'ausgabe' && (
				<Feld
					label={t`Konto`}
					hinweis={t`Von welchem Konto der Betrag abgeht. Daraus entsteht die Ansicht „Überweisungen“. Ausgaben vom „Sparkonto“ werden aus dem Ersparten bezahlt. Mit „Rücklagenkonto“ wird der Posten ein Topf unter „Rücklagen“.`}
				>
					<input className="input" name="konto" list="konten" value={e.konto} placeholder={t`z. B. Fixkostenkonto`} autoComplete="off" onChange={(ev) => setze({ konto: ev.target.value })} />
				</Feld>
			)}
			<Feld label={t`Gehört zu`} hinweis={t`Bei Einnahmen: wessen Gehalt. Bei Ausgaben nur, wenn eine Person sie allein zahlt, etwa ihr persönliches Geld. Gemeinsame Ausgaben werden nach Gehalt aufgeteilt.`}>
				<select className="input" name="person" value={e.person} onChange={(ev) => setze({ person: ev.target.value as PersonNr })}>
					{(['', '1', '2'] as const).map((w) => (
						<option key={w} value={w}>
							{w ? ui.personName(w) : t`Gemeinsam`}
						</option>
					))}
				</select>
			</Feld>
			<Feld label={t`Notiz`}>
				<textarea className="input" name="notiz" rows={2} value={e.notiz} onChange={(ev) => setze({ notiz: ev.target.value })} />
			</Feld>
			<Haken an={e.aktiv} onAn={(aktiv) => setze({ aktiv })} hinweis={t`Ausgeschaltete Posten bleiben gespeichert, zählen aber nicht mit. Praktisch zum Durchspielen.`}>
				{t`In der Berechnung berücksichtigen`}
			</Haken>
			<Vorschau fehler={fehler}>{vorschauText}</Vorschau>
			{!neuerTopf && gilt.feld}
		</Panel>
	);
}

/** Fixed rate or "wie Inflation": then the disabled field shows inflation, and the own rate returns on unchecking */
function Steigerung({ e, setze, inflation }: { e: Eingabe; setze: (change: Partial<Eingabe>) => void; inflation: number }) {
	return (
		<div className="field">
			<span className="field-label">{t`Steigerung pro Jahr`}</span>
			<div className="stg-row">
				<ZahlFeld
					einheit="%"
					breite={180}
					name="steigerung"
					value={e.wieInflation ? fmtSatz(inflation) : e.steigerung}
					placeholder="0"
					aria-label={t`Steigerung pro Jahr`}
					disabled={e.wieInflation}
					onWert={(text) => setze({ steigerung: text })}
				/>
				<Haken an={e.wieInflation} onAn={(wieInflation) => setze({ wieInflation })}>
					{t`wie Inflation`}
				</Haken>
			</div>
			<span className="hint">
				{t`Etwa eine Gehaltserhöhung oder Mietsteigerung. Der Betrag steigt jeweils nach zwölf Monaten. „Wie Inflation“ nimmt die Inflation aus den Grundlagen (${pctSatz(inflation)}) und ändert sich mit ihr.`}
			</span>
		</div>
	);
}
