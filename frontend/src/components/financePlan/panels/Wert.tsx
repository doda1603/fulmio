import { t } from '@lingui/core/macro';
import { useRef, useState } from 'react';
import { eur, fmtInput, fmtSatz, idxToYm, monthLong, nowIdx, uid, ymToIdx } from '$lib/financePlan/format';
import type { Aenderung } from '$lib/financePlan/gilt';
import { aktivesSzenario, type Vermoegenswert } from '$lib/financePlan/model';
import { verkaufVon, wertAm } from '$lib/financePlan/werte';
import { zahl } from '../felder';
import { useGiltAuchFuer } from '../GiltAuchFuer';
import { Feld, Haken, Panel } from '../Panel';
import { useUi } from '../ui';
import { insFeld, MonatFeld, useAnfangsfokus, useFormular, Vorschau, ZahlFeld } from './formular';
import { mitZielen } from './meldung';

interface Eingabe {
	name: string;
	wert: string;
	monat: string;
	steigerung: string;
	verkauf: string | null;
	kosten: string;
	notiz: string;
	aktiv: boolean;
}

function anfangswerte(w: Vermoegenswert | null, startmonat: string): Eingabe {
	if (!w) return { name: '', wert: '', monat: idxToYm(Math.max(nowIdx(), ymToIdx(startmonat))), steigerung: '', verkauf: null, kosten: '', notiz: '', aktiv: true };
	const { name, monat, verkauf = null, notiz, aktiv } = w;
	return { name, wert: fmtInput(w.wert), monat, steigerung: fmtSatz(w.steigerung), verkauf, kosten: w.kosten ? fmtSatz(w.kosten) : '', notiz, aktiv };
}

/** Without a sale, the sale month and costs are missing from the asset entirely */
const lesen = (e: Eingabe, id: string): Vermoegenswert => ({
	id,
	name: e.name.trim(),
	wert: Math.round(zahl(e.wert) * 100) / 100,
	monat: e.monat,
	steigerung: zahl(e.steigerung),
	...(e.verkauf ? { verkauf: e.verkauf, kosten: Math.max(0, zahl(e.kosten)) } : {}),
	notiz: e.notiz.trim(),
	aktiv: e.aktiv,
});

type FeldName = 'name' | 'wert' | 'steigerung' | 'verkauf' | 'kosten';
function pruefen(w: Vermoegenswert): { feld: FeldName; text: string } | null {
	if (!w.name) return { feld: 'name', text: t`Bitte gib eine Bezeichnung ein.` };
	if (!(w.wert > 0)) return { feld: 'wert', text: t`Bitte gib den Wert ein, zum Beispiel 350.000.` };
	if (w.steigerung < -50 || w.steigerung > 50) return { feld: 'steigerung', text: t`Bitte eine Wertänderung zwischen −50 und 50 % eintragen.` };
	if (w.verkauf && ymToIdx(w.verkauf) <= ymToIdx(w.monat)) return { feld: 'verkauf', text: t`Der Verkauf muss nach dem Monat zum Wert liegen.` };
	if (w.kosten && w.kosten > 50) return { feld: 'kosten', text: t`Bitte Verkaufskosten bis 50 % eintragen.` };
	return null;
}

const speichern =
	(w: Vermoegenswert): Aenderung =>
	(d) => {
		const s = aktivesSzenario(d), werte = (s.werte ??= []), i = werte.findIndex((x) => x.id === w.id);
		if (i >= 0) werte[i] = { ...w };
		else werte.push({ ...w });
	};

/** What the sale brings in, otherwise the value in ten years */
function vorschau(w: Vermoegenswert): string {
	const vk = verkaufVon(w);
	if (vk) {
		const wert = t`Im ${monthLong(vk.mi)} etwa ${eur(vk.brutto)} wert.`, erloes = eur(vk.erloes);
		return `${wert} ${vk.kosten >= 0.5 ? t`Nach ${eur(vk.kosten)} Kosten kommen ${erloes} aufs Sparkonto.` : t`Davon kommen ${erloes} aufs Sparkonto.`}`;
	}
	const in10 = ymToIdx(w.monat) + 120;
	return w.steigerung ? t`Im ${monthLong(in10)} etwa ${eur(wertAm(w, in10))} wert.` : '';
}

/** Property, car: value from a given month with a change in value per year, optionally a sale ($lib/financePlan/werte) */
export function WertPanel({ w }: { w: Vermoegenswert | null }) {
	const ui = useUi(), { tun } = ui, neu = !w;
	const [id] = useState(() => w?.id ?? uid());
	const { werte: e, setze, fehler, setFehler } = useFormular(() => anfangswerte(w, ui.S().grund.startmonat));
	const name = useRef<HTMLInputElement>(null), wert = useRef<HTMLInputElement>(null), steigerung = useRef<HTMLInputElement>(null);
	const verkauf = useRef<HTMLDivElement>(null), kosten = useRef<HTMLInputElement>(null);
	useAnfangsfokus(neu ? name : wert);

	const x = lesen(e, id), falsch = pruefen(x);
	const gilt = useGiltAuchFuer(
		falsch ? null : speichern(x),
		neu
			? null
			: (s) => {
					s.werte = s.werte?.filter((y) => y.id !== id);
				}
	);

	function absenden() {
		if (falsch) {
			setFehler(falsch.text);
			insFeld({ name, wert, steigerung, verkauf, kosten }[falsch.feld].current);
			return;
		}
		tun.panelZu();
		tun.commit(speichern(x), { ziele: gilt.ziele, toast: mitZielen(neu ? t`Vermögenswert „${x.name}“ angelegt` : t`Vermögenswert „${x.name}“ gespeichert`, gilt.ziele, ui.szName), undoable: true });
	}
	function loeschen() {
		tun.panelZu();
		tun.loeschen('wert', id);
	}
	return (
		<Panel titel={neu ? t`Neuer Vermögenswert` : t`Vermögenswert bearbeiten`} ok={neu ? t`Hinzufügen` : t`Speichern`} onAbsenden={absenden} onLoeschen={neu ? undefined : loeschen}>
			<p className="hint" style={{ fontSize: 13.5 }}>
				{t`Eine Wohnung, ein Haus oder ein Auto. Der Wert zählt im Überblick zum Gesamtvermögen, am Geldfluss ändert er nichts, bis er verkauft wird. Was ihr dafür bezahlt, tragt ihr wie bisher als Zieletappe oder Kredit ein.`}
			</p>
			<Feld label={t`Bezeichnung`}>
				<input className="input" name="name" ref={name} value={e.name} placeholder={t`z. B. Wohnung, Auto`} autoComplete="off" onChange={(ev) => setze({ name: ev.target.value })} />
			</Feld>
			<div className="pair">
				<Feld label={t`Wert`}>
					<ZahlFeld einheit="€" name="wert" ref={wert} value={e.wert} placeholder="0" onWert={(text) => setze({ wert: text })} />
				</Feld>
				<MonatFeld label={t`im`} wert={e.monat} onWahl={(ym) => ym && setze({ monat: ym })} />
			</div>
			<span className="hint" style={{ marginTop: -8 }}>
				{t`Kaufpreis im Monat des Kaufs oder der Wert heute.`}
			</span>
			<Feld label={t`Wertänderung pro Jahr`} hinweis={t`Eine Immobilie gewinnt oft 1 bis 3 % im Jahr, ein Auto verliert 10 bis 20 %, dann mit Minus eintragen.`}>
				<ZahlFeld einheit="%" name="steigerung" ref={steigerung} value={e.steigerung} placeholder="0" onWert={(text) => setze({ steigerung: text })} />
			</Feld>
			<div className="pair">
				<MonatFeld label={t`Verkauf im`} ref={verkauf} wert={e.verkauf} onWahl={(ym) => setze({ verkauf: ym })} optional />
				<Feld label={t`Verkaufskosten`}>
					<ZahlFeld einheit="%" name="kosten" ref={kosten} value={e.kosten} placeholder="0" onWert={(text) => setze({ kosten: text })} />
				</Feld>
			</div>
			<span className="hint" style={{ marginTop: -8 }}>
				{t`Optional. Der Wert in diesem Monat abzüglich der Kosten (Makler, Notar) kommt aufs Sparkonto und zählt ab dann im Plan. Ein Kredit darauf läuft weiter: Tragt dort eine Schlussrate im Verkaufsmonat ein.`}
			</span>
			<Feld label={t`Notiz`}>
				<textarea className="input" name="notiz" rows={2} value={e.notiz} onChange={(ev) => setze({ notiz: ev.target.value })} />
			</Feld>
			<Haken an={e.aktiv} onAn={(aktiv) => setze({ aktiv })} hinweis={t`Ausgeschaltete Werte bleiben gespeichert, zählen aber nicht mit.`}>
				{t`In der Berechnung berücksichtigen`}
			</Haken>
			<Vorschau fehler={fehler}>{falsch ? '' : vorschau(x)}</Vorschau>
			{gilt.feld}
		</Panel>
	);
}
