import { t } from '@lingui/core/macro';
import { eur, monthLong } from '$lib/financePlan/format';
import { useErstmals } from '../diagramm';
import { AbstandDiagramm, useAbstand, type Paarung } from '../diagramme/Abstand';
import { BrueckeDiagramm } from '../diagramme/Bruecke';
import { szColor, type FpUi, type VergleichAnsicht } from '../ui';
import { mitFinger, reduziert } from '../zeiger';
import { Zeichen } from '../Zeichen';
import { HeutigTag } from './HeutigTag';
import { eigene } from './stile';

/* Overview with "Szenarien vergleichen": the scenario shown (A) against a chosen one (B). Balance at the end,
   a sentence, key figures side by side, the gap over time and where it comes from. Calculation in
   $lib/financePlan/vergleich. No CSS of its own: finanzplan.css. */
export function Vergleich({ ui, v }: { ui: FpUi; v: VergleichAnsicht }) {
	const andere = ui.App.data!.szenarien.filter((s) => s.id !== v.szA.id);
	return (
		<section className="block sa-cmp" aria-labelledby="saCmpKopf">
			<div className="block-head">
				<h2 id="saCmpKopf">
					{t`Im Vergleich`}
					<HeutigTag ui={ui} />
				</h2>
				<div className="sa-cmp-wahl" role="group" aria-label={t`„${v.szA.name}“ vergleichen mit`}>
					<span className="sa-cmp-a">
						<span className="sdot" style={{ background: szColor(v.szA) }} />
						{v.szA.name}
					</span>
					<button className="icon-btn sm" type="button" onClick={ui.tun.vergleichTauschen} title={t`Seiten tauschen: „${v.szB.name}“ zeigen und mit „${v.szA.name}“ vergleichen`} aria-label={t`Seiten tauschen`}>
						<Zeichen name="swap" />
					</button>
					<span className="sa-cmp-gegen">{t`gegen`}</span>
					{andere.map((s) => (
						<button key={s.id} className="pill" type="button" onClick={() => ui.tun.vergleichMit(s.id)} aria-pressed={s.id === v.szB.id}>
							<span className="sdot" style={{ background: szColor(s) }} />
							{s.name}
						</button>
					))}
				</div>
			</div>
			{v.leer ? (
				<p className="empty-note">
					{t`„${v.szA.name}“ und „${v.szB.name}“ haben keinen gemeinsamen Monat. Vergleichen lassen sich nur Szenarien, deren Zeiträume sich überschneiden.`}
				</p>
			) : (
				<Duell ui={ui} v={v} />
			)}
		</section>
	);
}

function Duell({ ui, v }: { ui: FpUi; v: Paarung }) {
	const was = v.mass === 'gesamt' ? t`Gesamtvermögen Ende ${monthLong(v.bis)}` : t`Kapital Ende ${monthLong(v.bis)}`;
	const { szA, szB } = v;
	/** who is ahead at the end */
	const vorn = Math.abs(v.ende.d) < 1 ? null : v.ende.d > 0 ? szB : szA;
	const besser = (
		<>
			<Zeichen name="ok" className="sa-cmp-ok" />
			<span className="visually-hidden">{t`besser:`} </span>
		</>
	);
	return (
		<>
			<div className="sa-cmp-duell" role="group" aria-label={was}>
				<div className="sa-cmp-seite" style={eigene({ '--sz': szColor(szA) })}>
					<p className="stat-label">{szA.name}</p>
					<p className={`stat-value ${v.ende.a < 0 ? 'neg' : ''}`}>{eur(v.ende.a)}</p>
					<p className="stat-sub">{was}</p>
				</div>
				<div className="sa-cmp-mitte">
					{!vorn ? (
						<b>{t`gleichauf`}</b>
					) : (
						<>
							<span className="sa-cmp-pfeil" style={{ color: szColor(vorn) }} aria-hidden="true">
								{vorn === szB ? '→' : '←'}
							</span>
							<b>{eur(Math.abs(v.ende.d))}</b>
							<small>{t`mehr in „${vorn.name}“`}</small>
						</>
					)}
				</div>
				<div className="sa-cmp-seite" style={eigene({ '--sz': szColor(szB) })}>
					<p className="stat-label">{szB.name}</p>
					<p className={`stat-value ${v.ende.b < 0 ? 'neg' : ''}`}>{eur(v.ende.b)}</p>
					<p className="stat-sub">{was}</p>
				</div>
			</div>
			<p className="sa-cmp-satz">{v.satz}</p>
			{v.gesamtMoeglich && v.mass === 'kapital' && (
				<p className="sa-cmp-hinweis">
					{t`Mit Kredit oder Immobilie sagt das Gesamtvermögen mehr als das Kapital allein.`}{' '}
					<button className="sa-link" type="button" onClick={() => ui.tun.zeige({ schulden: true })}>
						{t`Gesamtvermögen vergleichen`}
					</button>
				</p>
			)}

			<div className="table-wrap">
				<table className="data sa-cmp-tab">
					<thead>
						<tr>
							<th scope="col">
								<span className="visually-hidden">{t`Kennzahl`}</span>
							</th>
							<th scope="col">
								<span className="sdot" style={{ background: szColor(szA) }} />
								{szA.name}
							</th>
							<th scope="col">
								<span className="sdot" style={{ background: szColor(szB) }} />
								{szB.name}
							</th>
							<th scope="col" title={t`Was „${szB.name}“ gegenüber „${szA.name}“ anders hat`}>
								{t`Unterschied`}
							</th>
						</tr>
					</thead>
					<tbody>
						{v.kennzahlen.map((k) => (
							<tr key={k.key}>
								<th scope="row" title={k.titel}>
									{k.label}
								</th>
								<td className={k.vorn === 'a' ? 'sa-cmp-vorn' : ''}>
									{k.vorn === 'a' && besser}
									{k.a.text}
									{k.a.sub && <small>{k.a.sub}</small>}
								</td>
								<td className={k.vorn === 'b' ? 'sa-cmp-vorn' : ''}>
									{k.vorn === 'b' && besser}
									{k.b.text}
									{k.b.sub && <small>{k.b.sub}</small>}
								</td>
								<td className={`sa-cmp-d ${k.vorn === 'b' ? 'besser' : k.vorn === 'a' ? 'schlechter' : ''}`}>{k.diff}</td>
							</tr>
						))}
					</tbody>
				</table>
			</div>
			<p className="faint sa-cmp-fuss">
				{t`Stand Ende ${monthLong(v.bis)}, wie im Zeitraum oben gewählt. Das Häkchen zeigt, welches Szenario besser dasteht; „Unterschied“ ist, was „${szB.name}“ mehr oder weniger hat.`}
			</p>

			<Verlauf key={szB.id} ui={ui} v={v} />
		</>
	);
}

/** Gap over time and the bridge for it: it shows the month at the pointer, otherwise the pinned one. With a new
    partner, both start over */
function Verlauf({ ui, v }: { ui: FpUi; v: Paarung }) {
	const abstand = useAbstand(ui, v);
	const auf = useErstmals(`vergleich:${v.szB.id}`) && !reduziert();
	const A = v.szA.name, B = v.szB.name;
	return (
		<div className="grid-2 sa-cmp-paar">
			<div className="sa-cmp-teil">
				<h3>{t`Abstand über die Zeit`}</h3>
				<p className="sa-br-satz">
					{t`Über der Linie hat „${B}“ mehr, darunter „${A}“.`}{' '}
					{mitFinger() ? t`Tippe auf einen Monat, um zu sehen, woher der Abstand dann kommt.` : t`Fahr auf einen Monat, um zu sehen, woher der Abstand dann kommt.`}
				</p>
				<AbstandDiagramm
					ui={ui}
					v={v}
					abstand={abstand}
					auf={auf}
					label={t`Abstand von „${B}“ zu „${A}“ je Monat. Mit den Pfeiltasten durch die Monate gehen, Enter hält den Monat für die Aufstellung daneben fest.`}
				/>
			</div>
			<BrueckeDiagramm ui={ui} v={v} mi={abstand.punkt?.mi ?? ui.brueckenMonat(v)} auf={auf} />
		</div>
	);
}
