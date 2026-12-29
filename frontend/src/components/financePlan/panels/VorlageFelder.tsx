import type { ReactNode } from 'react';
import { eur, nowIdx, ymToIdx } from '$lib/financePlan/format';
import type { Szenario } from '$lib/financePlan/model';
import { gehaelter, immoKredit, postenBetragAm, type AutoAngaben, type ImmoAngaben, type JobAngaben, type KindAngaben } from '$lib/financePlan/vorlagen';
import { Feld, Segmente } from '../Panel';
import { useUi } from '../ui';
import { MonatFeld } from './formular';
import { wohnkostenZurWahl, type Roh } from './vorlageAngaben';

/* The details for each life event */

export interface VorlageFormular<A> {
	sz: Szenario;
	/** what the form started with */
	muster: A;
	roh: Roh<A>;
	/** the last details without errors */
	gueltig: A | null;
	setze: (k: keyof A, text: string) => void;
}
interface Angabe<A> {
	f: VorlageFormular<A>;
	k: keyof A & string;
	label: string;
}

export const Gruppe = ({ children }: { children: ReactNode }) => <h3 className="sa-vl-gruppe">{children}</h3>;
const Hinweis = ({ children }: { children: ReactNode }) => (
	<span className="hint" style={{ marginTop: -8 }}>
		{children}
	</span>
);

function Zahl<A>({ f, k, label, einheit, hinweis }: Angabe<A> & { einheit: string; hinweis?: string }) {
	return (
		<Feld label={label} hinweis={hinweis}>
			<div className={einheit.length > 1 ? 'affix sa-weit' : 'affix'}>
				<input className="input" name={k} inputMode="decimal" value={f.roh[k]} onChange={(ev) => f.setze(k, ev.target.value)} />
				<i>{einheit}</i>
			</div>
		</Feld>
	);
}
function Text<A>({ f, k, label, placeholder }: Angabe<A> & { placeholder: string }) {
	return (
		<Feld label={label}>
			<input className="input" name={k} value={f.roh[k]} placeholder={placeholder} autoComplete="off" maxLength={30} onChange={(ev) => f.setze(k, ev.target.value)} />
		</Feld>
	);
}
const Monat = <A,>({ f, k, label, optional }: Angabe<A> & { optional?: boolean }) => <MonatFeld label={label} wert={f.roh[k] || null} onWahl={(ym) => f.setze(k, ym ?? '')} optional={optional} />;

/** A salary that is running in this month, with its amount at that time */
function Gehalt<A>({ f, k, label, wann, niemand }: Angabe<A> & { wann: keyof A; niemand?: string }) {
	const { personName } = useUi(), mi = ymToIdx(f.roh[wann]), inflation = +f.sz.grund.inflation || 0;
	return (
		<Feld label={label}>
			<select className="input" name={k} value={f.roh[k]} onChange={(ev) => f.setze(k, ev.target.value)}>
				{niemand && <option value="">{niemand}</option>}
				{gehaelter(f.sz, mi).map((p) => (
					<option key={p.id} value={p.id}>
						{`${p.name}${p.person ? ` (${personName(p.person)})` : ''}, ${eur(postenBetragAm(p, mi, inflation))}`}
					</option>
				))}
			</select>
		</Feld>
	);
}

export function KindFelder({ f }: { f: VorlageFormular<KindAngaben> }) {
	return (
		<>
			<div className="pair">
				<Text f={f} k="name" label="Name" placeholder="Kind" />
				<Monat f={f} k="geburt" label="Geburt im" />
			</div>
			<Gruppe>Elternzeit</Gruppe>
			<Gehalt f={f} k="person" label="Zuerst in Elternzeit" wann="geburt" niemand="Niemand" />
			<div className="pair">
				<Zahl f={f} k="monate" label="Monate" einheit="Mon." />
				<Zahl f={f} k="elterngeld" label="Elterngeld im Monat" einheit="€" />
			</div>
			<Gehalt f={f} k="partner" label="Danach in Elternzeit" wann="geburt" niemand="Niemand" />
			<div className="pair">
				<Zahl f={f} k="partnerMonate" label="Monate" einheit="Mon." />
				<Zahl f={f} k="partnerElterngeld" label="Elterngeld im Monat" einheit="€" />
			</div>
			<Hinweis>Basiselterngeld: 65&nbsp;% des Nettos, mindestens 300&nbsp;€, höchstens 1.800&nbsp;€ im Monat. Das Gehalt pausiert so lange.</Hinweis>
			<div className="pair">
				<Zahl f={f} k="teilzeit" label="Danach arbeiten zu" einheit="%" />
				<Zahl f={f} k="teilzeitBis" label="bis das Kind so alt ist" einheit="Jahre" />
			</div>
			<Hinweis>Gilt für die Person, die zuerst in Elternzeit geht; 100&nbsp;% heißt wie vorher. Das Netto sinkt meist etwas weniger als die Stunden.</Hinweis>
			<Gruppe>Geld fürs Kind</Gruppe>
			<div className="pair">
				<Zahl f={f} k="kindergeld" label="Kindergeld im Monat" einheit="€" />
				<Zahl f={f} k="bis" label="bis zum Alter" einheit="Jahre" />
			</div>
			<Hinweis>259&nbsp;€ seit 2026, für 2027 sind 267&nbsp;€ geplant. Kindergeld gibt es bis 18, in Ausbildung bis 25; die laufenden Kosten enden mit demselben Alter.</Hinweis>
			<div className="pair">
				<Zahl f={f} k="erstausstattung" label="Erstausstattung, einmalig" einheit="€" />
				<Zahl f={f} k="kita" label="Kita im Monat, ab 1 bis 6" einheit="€" />
			</div>
			<Zahl
				f={f}
				k="kosten"
				label="Laufende Kosten im Monat"
				einheit="€"
				hinweis="Kleidung, Essen, Hobbys, Taschengeld. Laut Statistischem Bundesamt geben Paare im Schnitt rund 760&nbsp;€ im Monat für ein Kind aus, Wohnen eingerechnet. Steigt mit der Inflation. Kita ist in manchen Ländern kostenlos."
			/>
		</>
	);
}

export function ImmobilieFelder({ f }: { f: VorlageFormular<ImmoAngaben> }) {
	const kredit = f.gueltig && immoKredit(f.gueltig);
	return (
		<>
			<div className="pair">
				<Text f={f} k="name" label="Bezeichnung" placeholder="Wohnung" />
				<Monat f={f} k="kauf" label="Kauf im" />
			</div>
			<div className="pair">
				<Zahl f={f} k="preis" label="Kaufpreis" einheit="€" />
				<Zahl f={f} k="nebenkosten" label="Kaufnebenkosten" einheit="%" />
			</div>
			<Hinweis>Grunderwerbsteuer 3,5 bis 6,5&nbsp;% je nach Land, Notar und Grundbuch rund 2&nbsp;%, Makler bis 3,57&nbsp;%.</Hinweis>
			<Zahl f={f} k="eigenkapital" label="Eigenkapital, das in den Kauf geht" einheit="€" hinweis="Vorschlag: 20&nbsp;% des Preises und die Nebenkosten. Wird im Kaufmonat als Zieletappe ausgegeben." />
			<Gruppe>Kredit</Gruppe>
			<p className="hint" style={{ margin: 0 }}>
				{kredit !== null && (kredit > 0 ? `Kreditsumme ${eur(kredit)}: Kaufpreis und Nebenkosten minus Eigenkapital.` : 'Das Eigenkapital reicht, es braucht keinen Kredit.')}
			</p>
			<div className="pair">
				<Zahl f={f} k="zins" label="Sollzins" einheit="%" />
				<Zahl f={f} k="tilgung" label="Tilgung am Anfang" einheit="%" />
			</div>
			<Zahl f={f} k="bindung" label="Zinsbindung" einheit="Jahre" />
			<Gruppe>Wohnen danach</Gruppe>
			<Feld label="Endet mit dem Einzug">
				<select className="input" name="miete" value={f.roh.miete} onChange={(ev) => f.setze('miete', ev.target.value)}>
					<option value="">nichts</option>
					{wohnkostenZurWahl(f.sz, nowIdx()).map((p) => (
						<option key={p.id} value={p.id}>
							{`${p.name}, ${eur(p.betrag)}`}
						</option>
					))}
				</select>
			</Feld>
			<div className="pair">
				<Zahl f={f} k="wohnkosten" label="Hausgeld, Nebenkosten, Rücklage" einheit="€" />
				<Zahl f={f} k="wert" label="Wertänderung pro Jahr" einheit="%" />
			</div>
			<Hinweis>Vorschlag für die Wohnkosten: 1,5&nbsp;% des Preises im Jahr. Sie steigen mit der Inflation.</Hinweis>
		</>
	);
}

const JOB_ARTEN = [
	{ v: 'gehalt', label: 'Neues Gehalt' },
	{ v: 'teilzeit', label: 'Teilzeit' },
	{ v: 'sabbatical', label: 'Sabbatical' },
];
export function JobFelder({ f }: { f: VorlageFormular<JobAngaben> }) {
	const { art } = f.roh;
	return (
		<>
			<Segmente label="Was sich ändert" className="segmented seg-full seg-3" wahl={art} onWahl={(v) => f.setze('art', v)} optionen={JOB_ARTEN} />
			<Gehalt f={f} k="person" label="Welches Gehalt" wann="ab" />
			<Monat f={f} k="ab" label="Ab" />
			{art === 'gehalt' && (
				<div data-wenn>
					<Zahl f={f} k="betrag" label="Neues Netto im Monat" einheit="€" hinweis="Vorschlag: 10&nbsp;% mehr. Die jährliche Steigerung bleibt wie beim bisherigen Gehalt." />
				</div>
			)}
			{art === 'teilzeit' && (
				<div data-wenn>
					<div className="pair">
						<Zahl f={f} k="prozent" label="Arbeiten zu" einheit="%" />
						<Monat f={f} k="bis" label="Bis einschließlich" optional />
					</div>
					<span className="hint">Ohne Ende gilt die Teilzeit dauerhaft. Das Netto sinkt meist etwas weniger als die Stunden, bitte danach am Posten anpassen.</span>
				</div>
			)}
			{art === 'sabbatical' && (
				<div data-wenn>
					<Zahl f={f} k="monate" label="Monate ohne Gehalt" einheit="Mon." hinweis="Danach geht es mit dem bisherigen Gehalt weiter." />
				</div>
			)}
		</>
	);
}

const BEZAHLT = [
	{ v: '', label: 'Bar bezahlt' },
	{ v: '1', label: 'Finanziert' },
];
export function AutoFelder({ f }: { f: VorlageFormular<AutoAngaben> }) {
	return (
		<>
			<div className="pair">
				<Text f={f} k="name" label="Bezeichnung" placeholder="Auto" />
				<Monat f={f} k="kauf" label="Kauf im" />
			</div>
			<Zahl f={f} k="preis" label="Preis" einheit="€" />
			<Segmente label="Bezahlung" wahl={f.roh.finanziert} onWahl={(v) => f.setze('finanziert', v)} optionen={BEZAHLT} />
			{f.roh.finanziert && (
				<div data-wenn>
					<div className="pair">
						<Zahl f={f} k="anzahlung" label="Anzahlung" einheit="€" />
						<Zahl f={f} k="zins" label="Zins" einheit="%" />
					</div>
					<Zahl f={f} k="laufzeit" label="Laufzeit" einheit="Mon." />
				</div>
			)}
			<div className="pair">
				<Zahl f={f} k="erloes" label="Erlös für das alte Auto" einheit="€" />
				<Zahl f={f} k="wertverlust" label="Wertverlust pro Jahr" einheit="%" />
			</div>
			<Zahl
				f={f}
				k="laufend"
				label="Laufende Kosten im Monat"
				einheit="€"
				hinweis={
					f.muster.laufend
						? 'Versicherung, Steuer, Sprit, Werkstatt. Steigt mit der Inflation.'
						: 'Im Plan stehen schon Kosten für Mobilität, deshalb 0. Kommt ein zweites Auto dazu, hier eintragen.'
				}
			/>
		</>
	);
}
