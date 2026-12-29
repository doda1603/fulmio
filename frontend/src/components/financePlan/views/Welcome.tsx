import { t } from '@lingui/core/macro';
import { Trans } from '@lingui/react/macro';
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

/* eslint-disable no-restricted-syntax -- `p1Name`, `z2Betrag` … are the keys of the fields */

/** What is in the fields, and who is planning? */
function lesen(roh: Record<string, string>) {
	const zwei = roh.zuZweit === '1';
	return {
		r: roh,
		a: einstiegAngaben(roh),
		zwei,
		pers: zwei ? ([1, 2] as const) : ([1] as const),
		name: (i: 1 | 2) => roh[`p${i}Name`]?.trim() || t`Person ${i}`,
	};
}

const useEingaben = () => lesen(useStand(einstieg).roh);

/** Builds on the latest state: the browser sometimes fills in several fields at once */
const setze = (k: string, v: string) => einstieg.update({ roh: { ...einstieg.state.roh, [k]: v }, fehler: '' });
const tippen = (k: string) => (e: ChangeEvent<HTMLInputElement>) => setze(k, e.currentTarget.value);
const haken = (k: string) => (e: ChangeEvent<HTMLInputElement>) => setze(k, e.currentTarget.checked ? '1' : '');
const monat = (k: string) => (ym: string | null) => setze(k, ym ?? '');

const SCHRITTE = [
	{ titel: t`Wer plant`, Inhalt: WerPlant },
	{ titel: t`Konten`, Inhalt: Konten },
	{ titel: t`Einnahmen`, Inhalt: Einnahmen },
	{ titel: t`Ausgaben`, Inhalt: Ausgaben },
	{ titel: t`Ziele und Ruhestand`, Inhalt: Ziele },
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
					<h1>{t`Wohin entwickelt sich euer Geld?`}</h1>
					<p className="lead">{t`In fünf kurzen Schritten entsteht ein Plan: wer plant, was ihr habt, was reinkommt und rausgeht und wofür ihr spart. Jede Frage lässt sich überspringen, alles danach ändern.`}</p>
					<div className="actions">
						<button className="btn primary" onClick={() => gehe(1)}>
							{t`Los geht’s`}
						</button>
						<button className="btn" onClick={tun.beispiel}>
							{t`Mit Beispieldaten ansehen`}
						</button>{' '}
						<button className="btn quiet" onClick={tun.importieren}>
							<Zeichen name="up" /> {t`Vorhandene daten.js übernehmen`}
						</button>
					</div>
				</section>
			) : (
				<section className="hero sa-ein" ref={karte} aria-labelledby="einTitel">
					<Rosette />
					<p className="sa-ein-schritt">
						{t`Schritt ${schritt} von ${SCHRITTE.length}`}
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
								{t`Zurück`}
							</button>{' '}
							<button type="submit" className="btn primary">
								{schritt < SCHRITTE.length ? t`Weiter` : t`Plan anlegen`}
							</button>
						</div>
					</form>
				</section>
			)}
			<p className="storage-hint">{t`Gespeichert wird automatisch und verschlüsselt in Fulmio.`}</p>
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
			<div className="segmented seg-full" role="group" aria-label={t`Wer plant`}>
				<button type="button" aria-pressed={!zwei} onClick={() => setze('zuZweit', '')}>
					{t`Ich allein`}
				</button>
				<button type="button" aria-pressed={zwei} onClick={() => setze('zuZweit', '1')}>
					{t`Wir zu zweit`}
				</button>
			</div>
			{pers.map((i) => {
				const geburt = r[`p${i}Geburt`] ?? '';
				const alter = alterAus(geburt, ni);
				return (
					<div key={i} className="sa-ein-zwei">
						<label className="field">
							<span>{zwei ? t`Person ${i}` : t`Name`}</span>
							<input className="input" value={r[`p${i}Name`] ?? ''} placeholder={i === 1 ? t`z. B. Anna` : t`z. B. Ben`} maxLength={40} autoComplete="off" onChange={tippen(`p${i}Name`)} />
						</label>{' '}
						<div className="field">
							<span className="field-label">
								{t`Geburtsmonat`}
								{alter !== null && (
									<>
										{' '}
										<small className="sa-ein-alter">{t`${alter} Jahre`}</small>
									</>
								)}
							</span>
							<MonatWahl wert={geburt || null} optional range={{ y0: ny - 80, y1: ny - 14 }} onWahl={monat(`p${i}Geburt`)} />
						</div>
					</div>
				);
			})}
			<p className="hint">{t`Mit dem Geburtsmonat rechnet der Plan bis zum Lebensende und mit dem Ruhestand. Ohne ihn rechnet er 30 Jahre.`}</p>
		</>
	);
}

function Konten() {
	const { r } = useEingaben();
	const depot = r.depot === '1';
	return (
		<>
			<div className="sa-ein-zwei">
				<Zahl k="spar" label={t`Was heute auf dem Sparkonto liegt`} einheit="€" hint={t`Tagesgeld und alles, was ihr gespart habt, ohne Depot.`} /> <Zahl k="zins" label={t`Zins aufs Sparkonto`} einheit="%" ph="2" />
			</div>{' '}
			<label className="check">
				<input type="checkbox" checked={depot} onChange={haken('depot')} />
				<span>
					{t`Wir haben ein Depot oder wollen eins`}
					<small>{t`Aktien, ETFs oder Fonds neben dem Sparkonto`}</small>
				</span>
			</label>{' '}
			{depot && (
				<>
					<div className="sa-ein-zwei">
						<Zahl k="depotStart" label={t`Stand des Depots heute`} einheit="€" /> <Zahl k="depotRendite" label={t`Erwartete Rendite pro Jahr`} einheit="%" ph="5" />
					</div>{' '}
					<Zahl k="depotAnteil" label={t`Anteil der Sparrate fürs Depot`} einheit="%" ph="50" hint={t`Was jeden Monat übrig bleibt, geht zu diesem Anteil ins Depot, der Rest bleibt auf dem Sparkonto.`} />
				</>
			)}{' '}
			<p className="hint">
				{t`Steuern auf Zinsen und Gewinne rechnet der Plan mit, mit 1.000\u00a0€ Freibetrag je Person; abschalten geht später in den Grundlagen. Kredite und eine Immobilie trägst du danach in der Planung ein, dafür gibt es dort auch Vorlagen.`}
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
					<Zahl key={i} k={`p${i}Netto`} label={zwei ? t`Netto-Gehalt ${name(i)}` : t`Dein Netto-Gehalt`} einheit="€" />
				))}
			</div>
			<div className="sa-ein-zwei">
				<Zahl k="steigerung" label={t`Steigt pro Jahr um`} einheit="%" ph="2" /> <Zahl k="weitere" label={t`Weitere Einnahmen im Monat`} einheit="€" hint={t`Kindergeld, Nebenjob, Miete`} />
			</div>
			<p className="hint">{t`Netto heißt: was im Monat auf dem Konto ankommt. Elternzeit, Teilzeit oder ein Jobwechsel kommen später über die Vorlagen dazu.`}</p>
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
				<Trans>
					Im Monat kommen <b>{eur(ein)}</b> rein und gehen <b>{eur(aus)}</b> raus. Übrig bleiben <b className={ein - aus < 0 ? 'neg' : 'pos'}>{eur(ein - aus, { sign: true })}</b>.
				</Trans>
			</p>
			<p className="hint">{t`Grobe Werte reichen. Alles steigt im Plan mit der Inflation (2\u00a0%), jeder Posten lässt sich danach anpassen oder aufteilen.`}</p>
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
					{t`Notgroschen von ${eur(notgroschenBetrag(a))}`}
					<small>{r.depot === '1' ? t`Drei Monatsausgaben für Unvorhergesehenes, bleibt auf dem Sparkonto, erst der Rest geht ins Depot` : t`Drei Monatsausgaben für Unvorhergesehenes, als Zieletappe in einem Jahr`}</small>
				</span>
			</label>{' '}
			{([1, 2] as const).map((i) => (
				<fieldset key={i} className="sa-ein-ziel">
					<legend>
						{i === 1 ? t`Ein Ziel` : t`Noch ein Ziel`} <small>{t`optional`}</small>
					</legend>
					<div className="sa-ein-drei">
						<label className="field">
							<span>{t`Wofür`}</span>
							<input className="input" value={r[`z${i}Name`] ?? ''} placeholder={i === 1 ? t`z. B. Auto` : t`z. B. Weltreise`} maxLength={40} autoComplete="off" onChange={tippen(`z${i}Name`)} />
						</label>{' '}
						<Zahl k={`z${i}Betrag`} label={t`Betrag`} einheit="€" />{' '}
						<div className="field">
							<span className="field-label">{t({ message: 'Bis', context: 'goal' })}</span>
							<MonatWahl wert={r[`z${i}Monat`] || null} optional range={{ y0: ny, y1: ny + 40 }} onWahl={monat(`z${i}Monat`)} />
						</div>
					</div>{' '}
					<label className="check">
						<input type="checkbox" checked={r[`z${i}Weg`] !== ''} onChange={haken(`z${i}Weg`)} />
						<span>
							{t`Wird dann ausgegeben`}
							<small>{t`Eine Anschaffung; ohne Haken ist es ein Polster, das bleibt`}</small>
						</span>
					</label>
				</fieldset>
			))}
			<h3 className="sa-vl-gruppe">{t`Ruhestand`}</h3>
			{pers.map((i) => (
				<div key={i} className="sa-ein-zwei">
					<Zahl k={`p${i}Alter`} label={zwei ? t`Rente ${name(i)} mit` : t`In Rente mit`} einheit={t`Jahren`} ph="67" /> <Zahl k={`p${i}Rente`} label={t`Rente laut Renteninformation`} einheit="€" />
				</div>
			))}
			<p className="hint">
				{t`Die Renteninformation nennt die Rente mit der Regelaltersgrenze, davon gehen rund 11\u00a0% für Kranken- und Pflegeversicherung ab. Wer früher geht, bekommt Abschläge, die rechnet der Plan.`}
				{!pers.some((i) => r[`p${i}Geburt`]) && ` ${t`Ohne Geburtsmonat (Schritt 1) rechnet der Plan ohne Ruhestand.`}`}
			</p>
			{vorschau && (
				<p className="sa-ein-saldo">
					<Trans>
						Übrig im Monat <b className={vorschau.uebrig < 0 ? 'neg' : 'pos'}>{eur(vorschau.uebrig, { sign: true })}</b>.
					</Trans>{' '}
					{vorschauSatz(vorschau, (x) => eur(x))}
				</p>
			)}
		</>
	);
}
