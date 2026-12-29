import { useEffect, useRef, type ChangeEvent, type SubmitEvent } from 'react';
import { AUSGABEN, alterAus, einstiegAngaben, einstiegVorschau, monatsAusgaben, monatsEinnahmen, notgroschenBetrag, vorschauSatz, zielFehler } from '$lib/financePlan/einstieg';
import { eur, nowIdx, yearOf } from '$lib/financePlan/format';
import { MonatWahl } from '../felder';
import { Rosette } from '../Rosette';
import type { FpUi } from '../ui';
import { useStand } from '../useStand';
import { Zeichen } from '../Zeichen';
import { imFokus } from '../zeiger';
import { einstieg } from './einstiegStand';

/** What is in the fields, and who is planning? */
function lesen(roh: Record<string, string>) {
	const zwei = roh.zuZweit === '1';
	return {
		r: roh,
		a: einstiegAngaben(roh),
		zwei,
		pers: zwei ? ([1, 2] as const) : ([1] as const),
		name: (i: 1 | 2) => roh[`p${i}Name`]?.trim() || (zwei ? `Person ${i}` : 'dich'),
	};
}

const useEingaben = () => lesen(useStand(einstieg).roh);

/** Builds on the latest state: the browser sometimes fills in several fields at once */
const setze = (k: string, v: string) => einstieg.update({ roh: { ...einstieg.state.roh, [k]: v }, fehler: '' });
const tippen = (k: string) => (e: ChangeEvent<HTMLInputElement>) => setze(k, e.currentTarget.value);
const haken = (k: string) => (e: ChangeEvent<HTMLInputElement>) => setze(k, e.currentTarget.checked ? '1' : '');
const monat = (k: string) => (ym: string | null) => setze(k, ym ?? '');

const SCHRITTE = [
	{ titel: 'Wer plant', Inhalt: WerPlant },
	{ titel: 'Konten', Inhalt: Konten },
	{ titel: 'Einnahmen', Inhalt: Einnahmen },
	{ titel: 'Ausgaben', Inhalt: Ausgaben },
	{ titel: 'Ziele und Ruhestand', Inhalt: Ziele },
];

/* No plan yet: getting started in five steps (who is planning, accounts, income, expenses, goals and
   retirement), from which $lib/financePlan/einstieg builds the plan. The inputs are in einstiegStand,
   and it is created via ui.tun.einstiegFertig(). Sample data and import stay on the first page. */
export function Welcome({ ui }: { ui: FpUi }) {
	const { tun } = ui;
	const { schritt, fehler } = useStand(einstieg);
	const karte = useRef<HTMLElement>(null);
	useEffect(() => () => einstieg.reset(), []);

	function gehe(n: number) {
		// If the focused field disappears while drawing, React then puts the page back in its old place
		// and would cut off the scrolling. So it loses focus right here.
		const feld = karte.current && imFokus(karte.current);
		if (feld instanceof HTMLElement && feld.matches('input, select')) feld.blur();
		einstieg.update({ schritt: n, fehler: '' });
		karte.current?.scrollIntoView({ block: 'start', behavior: 'smooth' });
	}
	function weiter(e: SubmitEvent) {
		e.preventDefault();
		if (schritt < SCHRITTE.length) return gehe(schritt + 1);
		const { roh } = einstieg.state;
		const f = zielFehler(roh, 1) ?? zielFehler(roh, 2);
		if (f) einstieg.update({ fehler: f });
		else tun.einstiegFertig(roh);
	}

	const { titel, Inhalt } = SCHRITTE[Math.max(0, schritt - 1)];
	return (
		<div className="welcome">
			{schritt === 0 ? (
				<section className="hero">
					<Rosette />
					<h1>Wohin entwickelt sich euer Geld?</h1>
					<p className="lead">In fünf kurzen Schritten entsteht ein Plan: wer plant, was ihr habt, was reinkommt und rausgeht und wofür ihr spart. Jede Frage lässt sich überspringen, alles danach ändern.</p>
					<div className="actions">
						<button className="btn primary" onClick={() => gehe(1)}>
							Los geht’s
						</button>
						<button className="btn" onClick={tun.beispiel}>
							Mit Beispieldaten ansehen
						</button>{' '}
						<button className="btn quiet" onClick={tun.importieren}>
							<Zeichen name="up" /> Vorhandene daten.js übernehmen
						</button>
					</div>
				</section>
			) : (
				<section className="hero sa-ein" ref={karte} aria-labelledby="einTitel">
					<Rosette />
					<p className="sa-ein-schritt">
						Schritt {schritt} von {SCHRITTE.length}
					</p>
					<ol className="sa-ein-leiste" aria-hidden="true">
						{SCHRITTE.map((s, i) => (
							<li key={s.titel} className={i + 1 < schritt ? 'fertig' : i + 1 === schritt ? 'jetzt' : ''} />
						))}
					</ol>
					<h2 id="einTitel">{titel}</h2>
					<form className="sa-ein-form" onSubmit={weiter} noValidate>
						<Inhalt />
						{fehler && (
							<p className="hint">
								<span className="status-gap">{fehler}</span>
							</p>
						)}
						<div className="actions">
							<button type="button" className="btn quiet" onClick={() => gehe(schritt - 1)}>
								Zurück
							</button>{' '}
							<button type="submit" className="btn primary">
								{schritt < SCHRITTE.length ? 'Weiter' : 'Plan anlegen'}
							</button>
						</div>
					</form>
				</section>
			)}
			<p className="storage-hint">Gespeichert wird automatisch und verschlüsselt in Fulmio.</p>
		</div>
	);
}

/** Number field with a unit after it */
function Zahl({ k, label, einheit, ph = '0', hint = '' }: { k: string; label: string; einheit: string; ph?: string; hint?: string }) {
	const { r } = useEingaben();
	return (
		<label className="field">
			<span>{label}</span>
			<div className={`affix${einheit.length > 1 ? ' sa-weit' : ''}`}>
				<input className="input" inputMode="decimal" value={r[k] ?? ''} placeholder={ph} onChange={tippen(k)} />
				<i>{einheit}</i>
			</div>
			{hint && <span className="hint">{hint}</span>}
		</label>
	);
}

function WerPlant() {
	const { r, zwei, pers } = useEingaben();
	const ni = nowIdx(), ny = yearOf(ni);
	return (
		<>
			<div className="segmented seg-full" role="group" aria-label="Wer plant">
				<button type="button" aria-pressed={!zwei} onClick={() => setze('zuZweit', '')}>
					Ich allein
				</button>
				<button type="button" aria-pressed={zwei} onClick={() => setze('zuZweit', '1')}>
					Wir zu zweit
				</button>
			</div>
			{pers.map((i) => {
				const geburt = r[`p${i}Geburt`] ?? '';
				const alter = alterAus(geburt, ni);
				return (
					<div key={i} className="sa-ein-zwei">
						<label className="field">
							<span>{zwei ? `Person ${i}` : 'Name'}</span>
							<input className="input" value={r[`p${i}Name`] ?? ''} placeholder={i === 1 ? 'z. B. Anna' : 'z. B. Ben'} maxLength={40} autoComplete="off" onChange={tippen(`p${i}Name`)} />
						</label>{' '}
						<div className="field">
							<span className="field-label">
								Geburtsmonat
								{alter !== null && (
									<>
										{' '}
										<small className="sa-ein-alter">{alter} Jahre</small>
									</>
								)}
							</span>
							<MonatWahl wert={geburt || null} optional range={{ y0: ny - 80, y1: ny - 14 }} onWahl={monat(`p${i}Geburt`)} />
						</div>
					</div>
				);
			})}
			<p className="hint">Mit dem Geburtsmonat rechnet der Plan bis zum Lebensende und mit dem Ruhestand. Ohne ihn rechnet er 30 Jahre.</p>
		</>
	);
}

function Konten() {
	const { r } = useEingaben();
	const depot = r.depot === '1';
	return (
		<>
			<div className="sa-ein-zwei">
				<Zahl k="spar" label="Was heute auf dem Sparkonto liegt" einheit="€" hint="Tagesgeld und alles, was ihr gespart habt, ohne Depot." /> <Zahl k="zins" label="Zins aufs Sparkonto" einheit="%" ph="2" />
			</div>{' '}
			<label className="check">
				<input type="checkbox" checked={depot} onChange={haken('depot')} />
				<span>
					Wir haben ein Depot oder wollen eins
					<small>Aktien, ETFs oder Fonds neben dem Sparkonto</small>
				</span>
			</label>{' '}
			{depot && (
				<>
					<div className="sa-ein-zwei">
						<Zahl k="depotStart" label="Stand des Depots heute" einheit="€" /> <Zahl k="depotRendite" label="Erwartete Rendite pro Jahr" einheit="%" ph="5" />
					</div>{' '}
					<Zahl k="depotAnteil" label="Anteil der Sparrate fürs Depot" einheit="%" ph="50" hint="Was jeden Monat übrig bleibt, geht zu diesem Anteil ins Depot, der Rest bleibt auf dem Sparkonto." />
				</>
			)}{' '}
			<p className="hint">
				Steuern auf Zinsen und Gewinne rechnet der Plan mit, mit 1.000&nbsp;€ Freibetrag je Person; abschalten geht später in den Grundlagen. Kredite und eine Immobilie trägst du danach in der Planung ein, dafür gibt es dort auch Vorlagen.
			</p>
		</>
	);
}

function Einnahmen() {
	const { zwei, pers, name } = useEingaben();
	return (
		<>
			<div className="sa-ein-zwei">
				{pers.map((i) => (
					<Zahl key={i} k={`p${i}Netto`} label={zwei ? `Netto-Gehalt ${name(i)}` : 'Dein Netto-Gehalt'} einheit="€" />
				))}
			</div>
			<div className="sa-ein-zwei">
				<Zahl k="steigerung" label="Steigt pro Jahr um" einheit="%" ph="2" /> <Zahl k="weitere" label="Weitere Einnahmen im Monat" einheit="€" hint="Kindergeld, Nebenjob, Miete" />
			</div>
			<p className="hint">Netto heißt: was im Monat auf dem Konto ankommt. Elternzeit, Teilzeit oder ein Jobwechsel kommen später über die Vorlagen dazu.</p>
		</>
	);
}

function Ausgaben() {
	const { a } = useEingaben();
	const ein = monatsEinnahmen(a), aus = monatsAusgaben(a);
	return (
		<>
			<div className="sa-ein-zwei">
				{AUSGABEN.map((x) => (
					<Zahl key={x.k} k={`a_${x.k}`} label={x.name} einheit="€" hint={x.hint} />
				))}
			</div>
			<p className="sa-ein-saldo">
				Im Monat kommen <b>{eur(ein)}</b> rein und gehen <b>{eur(aus)}</b> raus. Übrig bleiben <b className={ein - aus < 0 ? 'neg' : 'pos'}>{eur(ein - aus, { sign: true })}</b>.
			</p>
			<p className="hint">Grobe Werte reichen. Alles steigt im Plan mit der Inflation (2&nbsp;%), jeder Posten lässt sich danach anpassen oder aufteilen.</p>
		</>
	);
}

function Ziele() {
	const { r, a, zwei, pers, name } = useEingaben();
	const ni = nowIdx(), ny = yearOf(ni);
	const vorschau = einstiegVorschau(a, ni);
	return (
		<>
			<label className="check">
				<input type="checkbox" checked={r.notgroschen !== ''} onChange={haken('notgroschen')} />
				<span>
					Notgroschen von {eur(notgroschenBetrag(a))}
					<small>Drei Monatsausgaben für Unvorhergesehenes{r.depot === '1' ? ', bleibt auf dem Sparkonto, erst der Rest geht ins Depot' : ', als Zieletappe in einem Jahr'}</small>
				</span>
			</label>{' '}
			{([1, 2] as const).map((i) => (
				<fieldset key={i} className="sa-ein-ziel">
					<legend>
						{i === 1 ? 'Ein Ziel' : 'Noch ein Ziel'} <small>optional</small>
					</legend>
					<div className="sa-ein-drei">
						<label className="field">
							<span>Wofür</span>
							<input className="input" value={r[`z${i}Name`] ?? ''} placeholder={i === 1 ? 'z. B. Auto' : 'z. B. Weltreise'} maxLength={40} autoComplete="off" onChange={tippen(`z${i}Name`)} />
						</label>{' '}
						<Zahl k={`z${i}Betrag`} label="Betrag" einheit="€" />{' '}
						<div className="field">
							<span className="field-label">Bis</span>
							<MonatWahl wert={r[`z${i}Monat`] || null} optional range={{ y0: ny, y1: ny + 40 }} onWahl={monat(`z${i}Monat`)} />
						</div>
					</div>{' '}
					<label className="check">
						<input type="checkbox" checked={r[`z${i}Weg`] !== ''} onChange={haken(`z${i}Weg`)} />
						<span>
							Wird dann ausgegeben
							<small>Eine Anschaffung; ohne Haken ist es ein Polster, das bleibt</small>
						</span>
					</label>
				</fieldset>
			))}
			<h3 className="sa-vl-gruppe">Ruhestand</h3>
			{pers.map((i) => (
				<div key={i} className="sa-ein-zwei">
					<Zahl k={`p${i}Alter`} label={zwei ? `Rente ${name(i)} mit` : 'In Rente mit'} einheit="Jahren" ph="67" /> <Zahl k={`p${i}Rente`} label="Rente laut Renteninformation" einheit="€" />
				</div>
			))}
			<p className="hint">
				Die Renteninformation nennt die Rente mit der Regelaltersgrenze, davon gehen rund 11&nbsp;% für Kranken- und Pflegeversicherung ab. Wer früher geht, bekommt Abschläge, die rechnet der Plan.
				{!pers.some((i) => r[`p${i}Geburt`]) && ' Ohne Geburtsmonat (Schritt 1) rechnet der Plan ohne Ruhestand.'}
			</p>
			{vorschau && (
				<p className="sa-ein-saldo">
					Übrig im Monat <b className={vorschau.uebrig < 0 ? 'neg' : 'pos'}>{eur(vorschau.uebrig, { sign: true })}</b>. {vorschauSatz(vorschau, (x) => eur(x))}
				</p>
			)}
		</>
	);
}
