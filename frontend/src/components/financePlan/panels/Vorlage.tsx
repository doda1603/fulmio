import { useRef, useState, type ComponentType } from 'react';
import { eur, nowIdx } from '$lib/financePlan/format';
import { aktivesSzenario, MAX_SZENARIEN } from '$lib/financePlan/model';
import { istFehler, vorlageWirkung, VORLAGEN, wirkungSatz, type Teil, type VorlageArt, type VorlageOderFehler } from '$lib/financePlan/vorlagen';
import { useGiltAuchFuer } from '../GiltAuchFuer';
import { Feld } from '../Panel';
import { useUi } from '../ui';
import { auchIn } from './meldung';
import { Kopf, Rahmen, Schliessen } from './Rahmen';
import { AUTO, IMMOBILIE, JOB, KIND, mitAngabe, mitWiedereinstieg, vorlageAnfang, type Vorlagenart } from './vorlageAngaben';
import { AutoFelder, Gruppe, ImmobilieFelder, JobFelder, KindFelder, type VorlageFormular } from './VorlageFelder';

/**
 * Templates for life events ($lib/financePlan/vorlagen): first the choice, then a few details with suggested
 * amounts, what gets created, what that changes in the capital, and where it should go.
 */
export function VorlagePanel({ art: vorgabe }: { art?: VorlageArt }) {
	const [art, setArt] = useState(vorgabe);
	const rahmen = { titel: VORLAGEN.find((x) => x.art === art)?.titel ?? '', andere: () => setArt(undefined) };
	switch (art) {
		case 'kind':
			return <Formular art={KIND} Felder={KindFelder} {...rahmen} />;
		case 'immobilie':
			return <Formular art={IMMOBILIE} Felder={ImmobilieFelder} {...rahmen} />;
		case 'job':
			return <Formular art={JOB} Felder={JobFelder} {...rahmen} />;
		case 'auto':
			return <Formular art={AUTO} Felder={AutoFelder} {...rahmen} />;
		default:
			return <Auswahl onWahl={setArt} />;
	}
}

function Auswahl({ onWahl }: { onWahl: (art: VorlageArt) => void }) {
	const { tun } = useUi();
	return (
		<Rahmen
			kopf={
				<>
					<Kopf titel="Lebensereignis eintragen">Vorlage wählen</Kopf>
					<Schliessen />
				</>
			}
			fuss={
				<button type="button" className="btn quiet" onClick={tun.panelZu}>
					Abbrechen
				</button>
			}
		>
			<p className="hint" style={{ fontSize: 13.5 }}>
				Eine Vorlage fragt nur das Wichtigste ab, schlägt Beträge vor und legt dann gewöhnliche Posten, Kredite, Zieletappen und Vermögenswerte an. Danach lässt sich alles wie gewohnt ändern.
			</p>
			<div className="sa-vl-wahl">
				{VORLAGEN.map((x) => (
					<button key={x.art} type="button" className="sa-vl-karte" onClick={() => onWahl(x.art)}>
						<b>{x.titel}</b>
						<span>{x.text}</span>
					</button>
				))}
			</div>
		</Rahmen>
	);
}

function useWirkung(v: VorlageOderFehler): string {
	const ui = useUi();
	return istFehler(v) ? '' : wirkungSatz(vorlageWirkung(ui.S(), v, ui.App.data!, { personName: ui.personName }));
}

function Formular<A extends object>({ art, titel, Felder, andere }: { art: Vorlagenart<A>; titel: string; Felder: ComponentType<{ f: VorlageFormular<A> }>; andere: () => void }) {
	const ui = useUi(), { tun, personName } = ui, sz = ui.S(), neuGeht = ui.App.data!.szenarien.length < MAX_SZENARIEN;
	const [muster] = useState(() => art.vorschlag(sz, nowIdx()));
	const [{ roh, ergebnis: v, gueltig }, setStand] = useState(() => vorlageAnfang(art, sz, muster, personName));
	const [ziel, setZiel] = useState<'neu' | 'hier'>(neuGeht ? 'neu' : 'hier');
	/** own name for the new scenario, null: the suggestion */
	const [name, setName] = useState<string | null>(null);
	const fehlerZeile = useRef<HTMLParagraphElement>(null);
	const wirkung = useWirkung(v), falsch = istFehler(v);
	const gilt = useGiltAuchFuer(falsch || ziel === 'neu' ? null : (d) => v.anwenden(aktivesSzenario(d)), null);

	function absenden() {
		if (falsch) {
			fehlerZeile.current!.scrollIntoView({ block: 'nearest' });
			return;
		}
		tun.panelZu();
		if (ziel === 'hier') {
			tun.imSzenario(v.anwenden, { ziele: gilt.ziele, toast: `${titel} eingetragen${auchIn(gilt.ziele, ui.szName)}.`, undoable: true });
			return;
		}
		const neu = (name?.trim() || v.name).slice(0, 40);
		tun.zeige({ view: 'ueberblick', compare: true });
		tun.szenarioAnlegen(
			neu,
			() => {
				const kopie = structuredClone(sz);
				v.anwenden(kopie);
				return kopie;
			},
			{ ziele: [], toast: `Szenario „${neu}“ angelegt, im Vergleich mit „${sz.name}“.`, undoable: true }
		);
		window.scrollTo(0, 0);
	}
	const f: VorlageFormular<A> = { sz, muster, roh, gueltig: gueltig && gueltig.a, setze: (k, text) => setStand((alt) => mitAngabe(art, sz, muster, alt, k, text, personName)) };
	return (
		<Rahmen
			onAbsenden={absenden}
			kopf={
				<>
					<Kopf titel={titel}>
						<button type="button" className="sa-link" onClick={andere}>
							Andere Vorlage
						</button>
					</Kopf>
					<Schliessen />
				</>
			}
			fuss={
				<>
					<button type="button" className="btn quiet" onClick={tun.panelZu}>
						Abbrechen
					</button>
					<button type="submit" className="btn primary">
						Anlegen
					</button>
				</>
			}
		>
			<Felder f={f} />
			<Gruppe>Das wird angelegt</Gruppe>
			<ul className="sa-vl-teile">{!falsch && v.teile.map((t, i) => <TeilZeile key={i} t={t} />)}</ul>
			{gueltig && mitWiedereinstieg(gueltig.v) && (
				<p className="hint" style={{ margin: 0 }}>
					Läuft ein Gehalt nach einer Pause oder Teilzeit weiter, steigt es danach jährlich ab dem Wiedereinstieg.
				</p>
			)}
			<p className="sa-abs-satz" aria-live="polite">
				{wirkung}
			</p>
			<p className="hint" aria-live="polite" ref={fehlerZeile}>
				{falsch && <span className="status-gap">{v.fehler}</span>}
			</p>
			<Gruppe>Wohin</Gruppe>
			<div className="segmented seg-full" role="group" aria-label="Wohin">
				<button type="button" aria-pressed={ziel === 'neu'} disabled={!neuGeht} onClick={() => setZiel('neu')}>
					Neues Szenario
				</button>
				<button type="button" aria-pressed={ziel === 'hier'} onClick={() => setZiel('hier')}>
					In „{sz.name}“
				</button>
			</div>
			{ziel === 'neu' ? (
				<div data-wenn>
					<Feld label="Name des Szenarios">
						<input className="input" name="szName" value={name ?? gueltig?.v.name ?? ''} maxLength={40} autoComplete="off" onChange={(ev) => setName(ev.target.value)} />
					</Feld>
					<span className="hint">Eine Kopie von „{sz.name}“ mit dem Ereignis. Im Überblick lassen sich beide vergleichen.</span>
				</div>
			) : (
				gilt.feld && <div data-wenn>{gilt.feld}</div>
			)}
			{!neuGeht && <span className="hint">Es gibt schon {MAX_SZENARIEN} Szenarien, mehr gehen nicht.</span>}
		</Rahmen>
	);
}

const WAS = { neu: 'neu', endet: 'endet', aendert: 'ändert' };
function TeilZeile({ t }: { t: Teil }) {
	return (
		<li className={t.was}>
			<span>
				<i>{WAS[t.was]}</i>
				{t.text}
				<small>{t.wann}</small>
			</span>
			{t.betrag !== undefined && <b>{eur(t.betrag)}</b>}
		</li>
	);
}
