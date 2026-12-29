import { t } from '@lingui/core/macro';
import { useRef, useState } from 'react';
import { clamp, eur, fmtInput, fmtSatz, idxToYm, monthLong, nowIdx, parseNum, sum, uid, ymToIdx } from '$lib/financePlan/format';
import type { Aenderung } from '$lib/financePlan/gilt';
import { kreditPlan } from '$lib/financePlan/kredit';
import { SCHWANKUNG_STANDARD, type Depot, type DepotPlan, type Szenario } from '$lib/financePlan/model';
import { laufendProMonat } from '$lib/financePlan/planung';
import type { Sim } from '$lib/financePlan/simulate';
import { useGiltAuchFuer } from '../GiltAuchFuer';
import { Feld, Haken, Panel } from '../Panel';
import { useUi } from '../ui';
import { insFeld, MonatFeld, useAnfangsfokus, useFormular, Vorschau, ZahlFeld } from './formular';
import { mitZielen } from './meldung';

interface Eingabe {
	start: string;
	rendite: string;
	schwankung: string;
	notgroschen: string;
	halten: boolean;
	/** first period, only when creating */
	anteil: string;
	von: string;
}

/** The first month in which something can still go into the investment account: now or the start of the plan */
export const naechsterMonat = (sz: Szenario): string => idxToYm(Math.max(nowIdx(), ymToIdx(sz.grund.startmonat)));

function anfangswerte(sz: Szenario): Eingabe {
	const d = sz.depot;
	return {
		start: d?.start ? fmtInput(d.start) : '',
		rendite: fmtSatz(d?.rendite),
		schwankung: fmtSatz(d?.schwankung),
		notgroschen: d?.notgroschen ? fmtInput(d.notgroschen) : '',
		halten: !!d?.halten,
		anteil: '25',
		von: naechsterMonat(sz),
	};
}

type Werte = Omit<Depot, 'plaene'> & { plan: DepotPlan | null };
type Gelesen = { fehler: { feld: 'rendite' | 'schwankung' | 'anteil'; text: string } } | { fehler: null; werte: Werte };

const cent = (text: string) => Math.round(Math.max(0, parseNum(text) ?? 0) * 100) / 100;

/** `planId`: ID of the first period when creating, null for an existing investment account */
function lesen(e: Eingabe, planId: string | null): Gelesen {
	const rendite = parseNum(e.rendite) ?? 0, schwankung = parseNum(e.schwankung), anteil = parseNum(e.anteil), notgroschen = cent(e.notgroschen);
	if (rendite < -50 || rendite > 50) return { fehler: { feld: 'rendite', text: t`Bitte eine Rendite zwischen −50 und 50 % eintragen.` } };
	if (schwankung !== null && (schwankung < 0 || schwankung > 60)) return { fehler: { feld: 'schwankung', text: t`Bitte eine Schwankung zwischen 0 und 60 % eintragen.` } };
	if (planId && (anteil === null || anteil < 0 || anteil > 100)) return { fehler: { feld: 'anteil', text: t`Bitte einen Anteil zwischen 0 und 100 % eintragen.` } };
	return {
		fehler: null,
		werte: {
			start: cent(e.start),
			rendite,
			// What stays empty is missing in the plan too (normDepot). For the fluctuation, the suggestion then applies
			...(notgroschen > 0 ? { notgroschen } : {}),
			...(e.halten ? { halten: true } : {}),
			...(schwankung !== null ? { schwankung } : {}),
			plan: planId && anteil ? { id: planId, von: e.von, bis: null, anteil } : null,
		},
	};
}
const speichern =
	({ start, rendite, plan, ...optional }: Werte, szId: string): Aenderung =>
	(d) => {
		const s = d.szenarien.find((x) => x.id === szId)!;
		s.depot = { start, rendite, plaene: [...(s.depot?.plaene ?? []), ...(plan ? [{ ...plan }] : [])], ...optional };
	};

/** Three to six months of the ongoing expenses including loan installments */
function notgroschenVorschlag(sz: Szenario, sim: Sim): string {
	const mi = clamp(nowIdx(), sim.start, sim.rows[sim.rows.length - 1].mi);
	const raten = sum((sz.kredite ?? []).filter((k) => k.aktiv), (k) => kreditPlan(k).monate.get(mi)?.rate ?? 0);
	const monatlich = raten + laufendProMonat(sz.posten.filter((p) => p.art === 'ausgabe'), mi, +sz.grund.inflation || 0, sim.rp);
	const rund = (x: number) => eur(Math.max(500, Math.round(x / 500) * 500));
	return monatlich >= 1 ? t`Üblich sind drei bis sechs Monatsausgaben, bei euch etwa ${rund(3 * monatlich)} bis ${rund(6 * monatlich)}.` : '';
}
function useNotgroschenVorschlag(): string {
	const ui = useUi();
	return notgroschenVorschlag(ui.S(), ui.App.sim!);
}

/** Investment account next to the savings account, created together with the first period. Further ones have their own panel (DepotPlan) */
export function DepotPanel() {
	const ui = useUi(), { tun } = ui, sz = ui.S();
	const [planId] = useState(() => (sz.depot ? null : uid()));
	const neu = planId !== null;
	const { werte: e, setze, fehler, setFehler } = useFormular(() => anfangswerte(sz));
	const start = useRef<HTMLInputElement>(null), rendite = useRef<HTMLInputElement>(null), schwankung = useRef<HTMLInputElement>(null), anteil = useRef<HTMLInputElement>(null);
	useAnfangsfokus(start);

	const x = lesen(e, planId), aendern = x.fehler ? null : speichern(x.werte, sz.id);
	const gilt = useGiltAuchFuer(
		aendern,
		neu
			? null
			: (s) => {
					delete s.depot;
				}
	);
	const vorschlag = useNotgroschenVorschlag();

	function absenden() {
		if (x.fehler || !aendern) {
			setFehler(x.fehler?.text ?? '');
			insFeld(x.fehler && { rendite, schwankung, anteil }[x.fehler.feld].current);
			return;
		}
		const { ziele } = gilt;
		tun.panelZu();
		tun.commit(aendern, { ziele, toast: mitZielen(neu ? t`Depot angelegt` : t`Depot gespeichert`, ziele, ui.szName), undoable: true });
	}
	async function entfernen() {
		tun.panelZu();
		const ok = await tun.bestaetigen({
			titel: t`Depot entfernen?`,
			text: t`Startstand, Rendite und Zeiträume gehen in diesem Szenario weg, ebenso die Depot-Beträge unter „Monat für Monat“. Eingetragene Ist-Stände des Depots bleiben.`,
			ok: t`Entfernen`,
			gefahr: true,
		});
		if (!ok) return;
		tun.commit(
			(d) => {
				const s = d.szenarien.find((y) => y.id === sz.id)!;
				delete s.depot;
				for (const m of Object.values(s.monate)) delete m.depot;
			},
			{ toast: t`Depot entfernt.`, undoable: true }
		);
	}
	return (
		<Panel
			titel={neu ? t`Depot anlegen` : t`Depot bearbeiten`}
			onAbsenden={absenden}
			fuss={
				<>
					{!neu && (
						<button type="button" className="btn quiet" style={{ marginRight: 'auto', color: 'var(--gap)' }} onClick={() => void entfernen()}>
							{t`Depot entfernen`}
						</button>
					)}
					<button type="button" className="btn quiet" onClick={tun.panelZu}>
						{t`Abbrechen`}
					</button>
					<button type="submit" className="btn primary">
						{neu ? t`Anlegen` : t`Speichern`}
					</button>
				</>
			}
		>
			<p className="hint" style={{ fontSize: 13.5 }}>
				{t`Das Sparkonto bleibt euer Tagesgeld. Jeden Monat geht ein Anteil der Sparrate ins Depot, die Sparrate ist das, was laut „Überweisungen“ aufs Sparkonto geht. Reicht das Sparkonto einmal nicht, kommt der Rest aus dem Depot.`}
			</p>
			<Feld label={t`Stand zu Beginn im ${monthLong(ymToIdx(sz.grund.startmonat))}`}>
				<ZahlFeld einheit="€" name="start" ref={start} value={e.start} placeholder="0" onWert={(text) => setze({ start: text })} />
			</Feld>
			<Feld
				label={t`Erwartete Rendite`}
				hinweis={t`Pro Jahr, vor Steuern und ohne Abzug der Inflation, die rechnet der Plan selbst. Bei einer Mischung gewichtet ihr nach Anteil: 80 % ETF mit 6 % und 20 % Gold mit 3 % ergibt 5,4 %. Im Ruhestand gilt fürs Depot die Rendite aus dem Reiter Ruhestand, wenn dort eine steht.`}
			>
				<ZahlFeld einheit="%" name="rendite" ref={rendite} value={e.rendite} placeholder={t`z. B. 5`} onWert={(text) => setze({ rendite: text })} />
			</Feld>
			<Feld
				label={t`Schwankung pro Jahr`}
				hinweis={t`Für die Bandbreite: wie stark das Depot von Jahr zu Jahr schwankt. Ein Welt-Aktien-ETF etwa ${SCHWANKUNG_STANDARD} %, mit Anleihen gemischt weniger. Leer: ${SCHWANKUNG_STANDARD} %, 0: keine Bandbreite.`}
			>
				<ZahlFeld einheit="%" name="schwankung" ref={schwankung} value={e.schwankung} placeholder={String(SCHWANKUNG_STANDARD)} onWert={(text) => setze({ schwankung: text })} />
			</Feld>
			<Feld
				label={t`Notgroschen auf dem Sparkonto`}
				hinweis={`${t`Optional. So viel baut ihr zuerst auf dem Sparkonto auf, erst was darüber liegt, geht laut Anteil ins Depot. In heutigem Geld, steigt mit der Inflation. Ein eigener Betrag unter „Monat für Monat“ geht trotzdem ins Depot.`}${vorschlag && ` ${vorschlag}`}`}
			>
				<ZahlFeld einheit="€" name="notgroschen" value={e.notgroschen} placeholder="0" onWert={(text) => setze({ notgroschen: text })} />
			</Feld>
			<Haken
				an={e.halten}
				onAn={(halten) => setze({ halten })}
				hinweis={t`Fehlt in einem Monat Geld, wird zuerst aus dem Depot verkauft. Das Sparkonto sinkt erst, wenn das Depot leer ist, und bleibt im Ruhestand als Polster liegen. Ohne Haken geht Fehlendes erst vom Sparkonto ab.`}
			>
				{t`Sparkonto nicht antasten`}
			</Haken>
			{neu && (
				<>
					<div className="sep" />
					<div className="pair">
						<Feld label={t`Anteil der Sparrate`}>
							<ZahlFeld einheit="%" name="anteil" ref={anteil} value={e.anteil} onWert={(text) => setze({ anteil: text })} />
						</Feld>
						<MonatFeld label={t`ab`} wert={e.von} onWahl={(ym) => ym && setze({ von: ym })} />
					</div>
					<span className="hint" style={{ marginTop: -8 }}>
						{t`Weitere Zeiträume legst du danach unter „Depot“ an, einzelne Monate änderst du unter „Monat für Monat“.`}
					</span>
				</>
			)}
			<Vorschau fehler={fehler} />
			{gilt.feld}
		</Panel>
	);
}
