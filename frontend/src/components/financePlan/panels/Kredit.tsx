import { t } from '@lingui/core/macro';
import { useRef, useState, type RefObject } from 'react';
import { uid } from '$lib/financePlan/format';
import type { Aenderung } from '$lib/financePlan/gilt';
import { aktivesSzenario, type Kredit } from '$lib/financePlan/model';
import { anlageAus, sonderSatz, sonderVergleich } from '$lib/financePlan/sondertilgung';
import { MonatWahl } from '../felder';
import { useGiltAuchFuer } from '../GiltAuchFuer';
import { Feld, Haken, Panel } from '../Panel';
import { useUi } from '../ui';
import { insFeld, MonatFeld, useAnfangsfokus, useFormular, Vorschau, ZahlFeld } from './formular';
import { kreditAnfang, kreditAus, kreditFehler, kreditLesen, kreditVorschau, mitFolgen, mitSchluss, mitSchlussMonat, type KreditEingabe } from './kreditEingabe';
import { mitZielen } from './meldung';

const speichern =
	(k: Kredit): Aenderung =>
	(d) => {
		const s = aktivesSzenario(d), kredite = (s.kredite ??= []), i = kredite.findIndex((x) => x.id === k.id);
		if (i >= 0) kredite[i] = { ...k };
		else kredite.push({ ...k });
	};

/** Annuity loan ($lib/financePlan/kredit): amount, interest, installment or initial repayment, plus everything optional */
export function KreditPanel({ k }: { k: Kredit | null }) {
	const ui = useUi(), { tun } = ui, sz = ui.S(), neu = !k;
	const [id] = useState(() => k?.id ?? uid());
	const { werte: e, setze, fehler, setFehler } = useFormular(() => kreditAnfang(k, sz.grund.startmonat));
	const name = useRef<HTMLInputElement>(null), betrag = useRef<HTMLInputElement>(null), rate = useRef<HTMLInputElement>(null);
	const schluss = useRef<HTMLInputElement>(null), schlussMonat = useRef<HTMLDivElement>(null);
	const anschlussZins = useRef<HTMLInputElement>(null), anschlussRate = useRef<HTMLInputElement>(null);
	useAnfangsfokus(neu ? name : rate);

	const kredit = kreditLesen(e), falsch = kreditFehler(kredit, e);
	const gilt = useGiltAuchFuer(
		falsch ? null : speichern(kreditAus(kredit, id)),
		neu
			? null
			: (s) => {
					s.kredite = s.kredite?.filter((x) => x.id !== id);
				}
	);
	const vorschau = kreditVorschau(kredit, falsch?.text);
	// Extra repayment or investing: only with a loan that can be calculated
	const sonder = kredit.sonder > 0 && !falsch ? sonderVergleich(kredit, anlageAus(sz)) : null;
	const aendere = (change: Partial<KreditEingabe>) => setze(mitFolgen(e, change));

	function absenden() {
		if (falsch) {
			setFehler(falsch.text);
			insFeld({ name, betrag, rate, schluss, schlussMonat, anschlussZins, anschlussRate }[falsch.feld].current);
			return;
		}
		tun.panelZu();
		tun.commit(speichern(kreditAus(kredit, id)), { ziele: gilt.ziele, toast: mitZielen(neu ? t`Kredit „${kredit.name}“ angelegt` : t`Kredit „${kredit.name}“ gespeichert`, gilt.ziele, ui.szName), undoable: true });
	}
	function loeschen() {
		tun.panelZu();
		tun.loeschen('kredit', id);
	}
	return (
		<Panel titel={neu ? t`Neuer Kredit` : t`Kredit bearbeiten`} ok={neu ? t`Hinzufügen` : t`Speichern`} onAbsenden={absenden} onLoeschen={neu ? undefined : loeschen}>
			<p className="hint" style={{ fontSize: 13.5 }}>
				{t`Ein Annuitätendarlehen: jeden Monat dieselbe Rate, davon zuerst die Zinsen, der Rest tilgt. Für einen laufenden Kredit trägst du als Summe die Restschuld zu Beginn ein.`}
			</p>
			<Feld label={t`Bezeichnung`}>
				<input className="input" name="name" ref={name} value={e.name} placeholder={t`z. B. Wohnung, Auto`} autoComplete="off" onChange={(ev) => aendere({ name: ev.target.value })} />
			</Feld>
			<SummeUndRate e={e} aendere={aendere} betrag={betrag} rate={rate} />
			<div className="field">
				<span className="field-label">{t`Auszahlung bzw. Stand der Summe`}</span>
				<MonatWahl sim={ui.App.sim} wert={e.start} onWahl={(ym) => ym && aendere({ start: ym })} />
				<span className="hint">{t`Die erste Rate geht im Monat danach ab.`}</span>
			</div>
			<Haken an={e.aufsKonto} onAn={(aufsKonto) => aendere({ aufsKonto })} hinweis={t`Sonst geht das Geld direkt in den Kauf, etwa an den Verkäufer der Wohnung, und das Kapital ändert sich dabei nicht.`}>
				{t`Auszahlung kommt aufs Sparkonto`}
			</Haken>
			<div className="pair">
				<Feld label={t`Schlussrate`}>
					<ZahlFeld einheit="€" name="schluss" ref={schluss} value={e.schluss} placeholder={t`keine`} onWert={(text) => setze(mitSchluss(e, text))} />
				</Feld>
				<MonatFeld key={e.monatNr} label={t`Fällig im`} ref={schlussMonat} wert={e.schlussMonat} onWahl={(ym, vollstaendig) => setze(mitSchlussMonat(e, ym, vollstaendig))} optional />
			</div>
			<span className="hint" style={{ marginTop: -8 }}>
				{t`Optional, etwa beim Autokredit: kleine Raten, am Ende eine große Zahlung. Sie kommt aus dem Ersparten. Wollt ihr sie weiterfinanzieren, legt dafür einen zweiten Kredit an, der im selben Monat aufs Sparkonto ausgezahlt wird.`}
			</span>
			<div className="pair">
				<Feld label={t`Sondertilgung pro Jahr`}>
					<ZahlFeld einheit="€" name="sonder" value={e.sonder} placeholder="0" onWert={(text) => aendere({ sonder: text })} />
				</Feld>
				<MonatFeld label={t`Zinsbindung bis`} wert={e.zinsbindung} onWahl={(ym) => aendere({ zinsbindung: ym })} optional />
			</div>
			<span className="hint" style={{ marginTop: -8 }}>
				{t`Die Sondertilgung kommt aus dem Ersparten, jedes Jahr im Monat der Auszahlung.`}
			</span>
			{e.zinsbindung && <Anschluss e={e} aendere={aendere} zins={anschlussZins} rate={anschlussRate} />}
			<Feld label={t`Konto`} hinweis={t`Von welchem Konto die Rate abgeht, für die Ansicht „Überweisungen“.`}>
				<input className="input" name="konto" list="konten" value={e.konto} placeholder={t`z. B. Fixkostenkonto`} autoComplete="off" onChange={(ev) => aendere({ konto: ev.target.value })} />
			</Feld>
			<Feld label={t`Notiz`}>
				<textarea className="input" name="notiz" rows={2} value={e.notiz} onChange={(ev) => aendere({ notiz: ev.target.value })} />
			</Feld>
			<Haken an={e.aktiv} onAn={(aktiv) => aendere({ aktiv })} hinweis={t`Ausgeschaltete Kredite bleiben gespeichert, zählen aber nicht mit.`}>
				{t`In der Berechnung berücksichtigen`}
			</Haken>
			<Vorschau fehler={fehler || vorschau.warnung}>{vorschau.text}</Vorschau>
			<p className="hint sa-sonder" aria-live="polite" hidden={!sonder}>
				{sonder && sonderSatz(sonder, kredit)}
			</p>
			{gilt.feld}
		</Panel>
	);
}

interface TeilProps {
	e: KreditEingabe;
	aendere: (change: Partial<KreditEingabe>) => void;
}
type Feldzeiger = RefObject<HTMLInputElement | null>;

function SummeUndRate({ e, aendere, betrag, rate }: TeilProps & { betrag: Feldzeiger; rate: Feldzeiger }) {
	return (
		<>
			<div className="pair">
				<Feld label={t({ message: 'Summe', context: 'loan' })}>
					<ZahlFeld einheit="€" name="betrag" ref={betrag} value={e.betrag} placeholder="0" onWert={(text) => aendere({ betrag: text })} />
				</Feld>
				<Feld label={t`Sollzins pro Jahr`}>
					<ZahlFeld einheit="%" name="zins" value={e.zins} placeholder="0" onWert={(text) => aendere({ zins: text })} />
				</Feld>
			</div>
			<div className="pair">
				<Feld label={t`Rate pro Monat`}>
					<ZahlFeld einheit="€" name="rate" ref={rate} value={e.rate} placeholder="0" onWert={(text) => aendere({ rate: text })} />
				</Feld>
				<Feld label={t`Anfängliche Tilgung`}>
					<ZahlFeld einheit="%" name="tilgung" value={e.tilgung} placeholder={t`z. B. 2`} onWert={(text) => aendere({ tilgung: text })} />
				</Feld>
			</div>
			<span className="hint" style={{ marginTop: -8 }}>
				{t`Rate oder Tilgung eintragen, das andere rechnet sich aus.`}
			</span>
		</>
	);
}

/** Follow-up financing, only once there is a fixed-interest period */
function Anschluss({ e, aendere, zins, rate }: TeilProps & { zins: Feldzeiger; rate: Feldzeiger }) {
	return (
		<div className="sa-anschluss">
			<div className="pair">
				<Feld label={t`Zins danach`}>
					<ZahlFeld einheit="%" name="anschlussZins" ref={zins} value={e.anschlussZins} placeholder={t`offen`} onWert={(text) => aendere({ anschlussZins: text })} />
				</Feld>
				<Feld label={t`Rate danach`}>
					<ZahlFeld einheit="€" name="anschlussRate" ref={rate} value={e.anschlussRate} placeholder={t`wie bisher`} onWert={(text) => aendere({ anschlussRate: text })} />
				</Feld>
			</div>
			<span className="hint">
				{t`Anschlussfinanzierung: ab dem Monat nach der Zinsbindung gilt dieser Zins auf die Restschuld, mit der neuen Rate oder der bisherigen. Ohne Zins rechnet der Plan mit dem bisherigen weiter.`}
			</span>
		</div>
	);
}
