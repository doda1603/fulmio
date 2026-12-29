import { t } from '@lingui/core/macro';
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
				<Text f={f} k="name" label={t`Name`} placeholder={t`Kind`} />
				<Monat f={f} k="geburt" label={t`Geburt im`} />
			</div>
			<Gruppe>{t`Elternzeit`}</Gruppe>
			<Gehalt f={f} k="person" label={t`Zuerst in Elternzeit`} wann="geburt" niemand={t`Niemand`} />
			<div className="pair">
				<Zahl f={f} k="monate" label={t`Monate`} einheit={t`Mon.`} />
				<Zahl f={f} k="elterngeld" label={t`Elterngeld im Monat`} einheit="€" />
			</div>
			<Gehalt f={f} k="partner" label={t`Danach in Elternzeit`} wann="geburt" niemand={t`Niemand`} />
			<div className="pair">
				<Zahl f={f} k="partnerMonate" label={t`Monate`} einheit={t`Mon.`} />
				<Zahl f={f} k="partnerElterngeld" label={t`Elterngeld im Monat`} einheit="€" />
			</div>
			<Hinweis>{t`Basiselterngeld: 65\u00a0% des Nettos, mindestens 300\u00a0€, höchstens 1.800\u00a0€ im Monat. Das Gehalt pausiert so lange.`}</Hinweis>
			<div className="pair">
				<Zahl f={f} k="teilzeit" label={t`Danach arbeiten zu`} einheit="%" />
				<Zahl f={f} k="teilzeitBis" label={t`bis das Kind so alt ist`} einheit={t`Jahre`} />
			</div>
			<Hinweis>{t`Gilt für die Person, die zuerst in Elternzeit geht; 100\u00a0% heißt wie vorher. Das Netto sinkt meist etwas weniger als die Stunden.`}</Hinweis>
			<Gruppe>{t`Geld fürs Kind`}</Gruppe>
			<div className="pair">
				<Zahl f={f} k="kindergeld" label={t`Kindergeld im Monat`} einheit="€" />
				{/* eslint-disable-next-line lingui/no-unlocalized-strings -- a key, not a text */}
				<Zahl f={f} k="bis" label={t`bis zum Alter`} einheit={t`Jahre`} />
			</div>
			<Hinweis>{t`259\u00a0€ seit 2026, für 2027 sind 267\u00a0€ geplant. Kindergeld gibt es bis 18, in Ausbildung bis 25; die laufenden Kosten enden mit demselben Alter.`}</Hinweis>
			<div className="pair">
				<Zahl f={f} k="erstausstattung" label={t`Erstausstattung, einmalig`} einheit="€" />
				<Zahl f={f} k="kita" label={t`Kita im Monat, ab 1 bis 6`} einheit="€" />
			</div>
			<Zahl
				f={f}
				k="kosten"
				label={t`Laufende Kosten im Monat`}
				einheit="€"
				hinweis={t`Kleidung, Essen, Hobbys, Taschengeld. Laut Statistischem Bundesamt geben Paare im Schnitt rund 760\u00a0€ im Monat für ein Kind aus, Wohnen eingerechnet. Steigt mit der Inflation. Kita ist in manchen Ländern kostenlos.`}
			/>
		</>
	);
}

export function ImmobilieFelder({ f }: { f: VorlageFormular<ImmoAngaben> }) {
	const kredit = f.gueltig && immoKredit(f.gueltig);
	return (
		<>
			<div className="pair">
				<Text f={f} k="name" label={t`Bezeichnung`} placeholder={t`Wohnung`} />
				<Monat f={f} k="kauf" label={t`Kauf im`} />
			</div>
			<div className="pair">
				<Zahl f={f} k="preis" label={t`Kaufpreis`} einheit="€" />
				<Zahl f={f} k="nebenkosten" label={t`Kaufnebenkosten`} einheit="%" />
			</div>
			<Hinweis>{t`Grunderwerbsteuer 3,5 bis 6,5\u00a0% je nach Land, Notar und Grundbuch rund 2\u00a0%, Makler bis 3,57\u00a0%.`}</Hinweis>
			<Zahl f={f} k="eigenkapital" label={t`Eigenkapital, das in den Kauf geht`} einheit="€" hinweis={t`Vorschlag: 20\u00a0% des Preises und die Nebenkosten. Wird im Kaufmonat als Zieletappe ausgegeben.`} />
			<Gruppe>{t`Kredit`}</Gruppe>
			<p className="hint" style={{ margin: 0 }}>
				{kredit !== null && (kredit > 0 ? t`Kreditsumme ${eur(kredit)}: Kaufpreis und Nebenkosten minus Eigenkapital.` : t`Das Eigenkapital reicht, es braucht keinen Kredit.`)}
			</p>
			<div className="pair">
				<Zahl f={f} k="zins" label={t`Sollzins`} einheit="%" />
				<Zahl f={f} k="tilgung" label={t`Tilgung am Anfang`} einheit="%" />
			</div>
			<Zahl f={f} k="bindung" label={t`Zinsbindung`} einheit={t`Jahre`} />
			<Gruppe>{t`Wohnen danach`}</Gruppe>
			<Feld label={t`Endet mit dem Einzug`}>
				<select className="input" name="miete" value={f.roh.miete} onChange={(ev) => f.setze('miete', ev.target.value)}>
					<option value="">{t`nichts`}</option>
					{wohnkostenZurWahl(f.sz, nowIdx()).map((p) => (
						<option key={p.id} value={p.id}>
							{`${p.name}, ${eur(p.betrag)}`}
						</option>
					))}
				</select>
			</Feld>
			<div className="pair">
				<Zahl f={f} k="wohnkosten" label={t`Hausgeld, Nebenkosten, Rücklage`} einheit="€" />
				<Zahl f={f} k="wert" label={t`Wertänderung pro Jahr`} einheit="%" />
			</div>
			<Hinweis>{t`Vorschlag für die Wohnkosten: 1,5\u00a0% des Preises im Jahr. Sie steigen mit der Inflation.`}</Hinweis>
		</>
	);
}

const JOB_ARTEN = [
	{ v: 'gehalt', label: t`Neues Gehalt` },
	{ v: 'teilzeit', label: t`Teilzeit` },
	{ v: 'sabbatical', label: t`Sabbatical` },
];
export function JobFelder({ f }: { f: VorlageFormular<JobAngaben> }) {
	const { art } = f.roh;
	return (
		<>
			<Segmente label={t`Was sich ändert`} className="segmented seg-full seg-3" wahl={art} onWahl={(v) => f.setze('art', v)} optionen={JOB_ARTEN} />
			{/* eslint-disable-next-line lingui/no-unlocalized-strings -- a key, not a text */}
			<Gehalt f={f} k="person" label={t`Welches Gehalt`} wann="ab" />
			{/* eslint-disable-next-line lingui/no-unlocalized-strings -- a key, not a text */}
			<Monat f={f} k="ab" label={t`Ab`} />
			{art === 'gehalt' && (
				<div data-wenn>
					<Zahl f={f} k="betrag" label={t`Neues Netto im Monat`} einheit="€" hinweis={t`Vorschlag: 10\u00a0% mehr. Die jährliche Steigerung bleibt wie beim bisherigen Gehalt.`} />
				</div>
			)}
			{art === 'teilzeit' && (
				<div data-wenn>
					<div className="pair">
						<Zahl f={f} k="prozent" label={t`Arbeiten zu`} einheit="%" />
						{/* eslint-disable-next-line lingui/no-unlocalized-strings -- a key, not a text */}
						<Monat f={f} k="bis" label={t`Bis einschließlich`} optional />
					</div>
					<span className="hint">{t`Ohne Ende gilt die Teilzeit dauerhaft. Das Netto sinkt meist etwas weniger als die Stunden, bitte danach am Posten anpassen.`}</span>
				</div>
			)}
			{art === 'sabbatical' && (
				<div data-wenn>
					<Zahl f={f} k="monate" label={t`Monate ohne Gehalt`} einheit={t`Mon.`} hinweis={t`Danach geht es mit dem bisherigen Gehalt weiter.`} />
				</div>
			)}
		</>
	);
}

const BEZAHLT = [
	{ v: '', label: t`Bar bezahlt` },
	{ v: '1', label: t`Finanziert` },
];
export function AutoFelder({ f }: { f: VorlageFormular<AutoAngaben> }) {
	return (
		<>
			<div className="pair">
				<Text f={f} k="name" label={t`Bezeichnung`} placeholder={t({ message: 'Auto', context: 'car' })} />
				<Monat f={f} k="kauf" label={t`Kauf im`} />
			</div>
			<Zahl f={f} k="preis" label={t`Preis`} einheit="€" />
			<Segmente label={t`Bezahlung`} wahl={f.roh.finanziert} onWahl={(v) => f.setze('finanziert', v)} optionen={BEZAHLT} />
			{f.roh.finanziert && (
				<div data-wenn>
					<div className="pair">
						<Zahl f={f} k="anzahlung" label={t`Anzahlung`} einheit="€" />
						<Zahl f={f} k="zins" label={t`Zins`} einheit="%" />
					</div>
					<Zahl f={f} k="laufzeit" label={t({ message: 'Laufzeit', context: 'loan' })} einheit={t`Mon.`} />
				</div>
			)}
			<div className="pair">
				<Zahl f={f} k="erloes" label={t`Erlös für das alte Auto`} einheit="€" />
				<Zahl f={f} k="wertverlust" label={t`Wertverlust pro Jahr`} einheit="%" />
			</div>
			<Zahl
				f={f}
				k="laufend"
				label={t`Laufende Kosten im Monat`}
				einheit="€"
				hinweis={
					f.muster.laufend
						? t`Versicherung, Steuer, Sprit, Werkstatt. Steigt mit der Inflation.`
						: t`Im Plan stehen schon Kosten für Mobilität, deshalb 0. Kommt ein zweites Auto dazu, hier eintragen.`
				}
			/>
		</>
	);
}
