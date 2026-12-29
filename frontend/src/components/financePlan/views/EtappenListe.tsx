import { nachDatum, wannText, ZIEL_BEI, zielBalken } from '$lib/financePlan/etappenWeg';
import { eur, monthShort, NF0, NF1, nowIdx } from '$lib/financePlan/format';
import type { EtappenErgebnis } from '$lib/financePlan/simulate';
import { abHeute, standVor } from '$lib/financePlan/zeitraum';
import type { FpUi } from '../ui';
import { Zeichen } from '../Zeichen';
import { bandEtappe } from './bandText';
import { HeutigTag } from './HeutigTag';
import { eigene } from './stile';

function rechnen(ui: FpUi) {
	const { sim, etappen, heutig } = ui.anzeige()!, ni = nowIdx();
	const { offen, vorbei } = nachDatum(etappen, ni);
	const stand = standVor(sim, abHeute(sim, ni)).saldo;
	const zeilen = offen.map((e) => ({ e, ...zielBalken(e, stand), wann: wannText(e.t, ni), band: bandEtappe(ui.App.band, e) }));
	const gibt = (art: string) => zeilen.some((z) => z.teile.some((t) => t.art === art));
	return { heutig, zeilen, vorbei, stand, alle: etappen.length, gut: etappen.filter((e) => e.ok).length, vorBeginn: ni < sim.start, puffer: gibt('puffer'), fehlt: gibt('fehlt') };
}

const fachText = (f: number) => `${(f >= 9.95 ? NF0 : NF1).format(f)}-fach`;
const urteil = (e: EtappenErgebnis) => (e.ok ? `${eur(e.puffer!)} Puffer` : `es fehlen ${eur(e.luecke ?? -e.puffer!)}`);

/* Overview: goals by date, per row a bar from today's balance to the target. The target is in the same place
   everywhere: to its right is the buffer, to its left, hatched, what is missing. Bars and order are calculated by
   $lib/financePlan/etappenWeg. */
export function EtappenListe({ ui }: { ui: FpUi }) {
	const v = rechnen(ui);
	const alsText = (e: EtappenErgebnis) => `${v.vorBeginn ? 'Zu Beginn' : 'Heute'} ${eur(v.stand)}, Prognose im Zielmonat ${eur(e.wert!)}, Ziel ${eur(e.ziel)}: ${urteil(e)}`;
	return (
		<section className="block">
			<div className="block-head">
				<h2>
					Zieletappen
					<HeutigTag ui={ui} />
				</h2>
				{v.alle > 0 && <p>{v.gut === v.alle ? 'Alle Etappen liegen auf Kurs.' : `${v.alle - v.gut} von ${v.alle} ${v.alle - v.gut === 1 ? 'braucht' : 'brauchen'} noch etwas mehr.`}</p>}
			</div>
			{!v.alle && (
				<p className="empty-note">
					Leg fest, welchen Betrag du bis zu welchem Monat erreichen willst. Die Prognose zeigt dir dann, ob du auf Kurs bist.{' '}
					<button className="btn sm" style={{ marginLeft: '8px' }} onClick={() => ui.tun.etappePanel(null)}>
						<Zeichen name="plus" /> Zieletappe anlegen
					</button>
				</p>
			)}
			{v.zeilen.length > 0 && (
				<>
					<div className="legend sa-zl-legende">
						<span>
							<i className="bar sa-zl-da" />
							{v.vorBeginn ? 'zu Beginn schon da' : 'heute schon da'}
						</span>
						<span>
							<i className="bar sa-zl-dazu" />
							kommt laut Plan dazu
						</span>
						{v.puffer && (
							<span>
								<i className="bar sa-zl-puffer" />
								Puffer
							</span>
						)}
						{v.fehlt && (
							<span>
								<i className="bar sa-zl-fehlt" />
								fehlt
							</span>
						)}
					</div>
					<div className="sa-zl-kopf" aria-hidden="true">
						<span style={eigene({ '--ziel': `${ZIEL_BEI}%` })}>
							<b>Ziel</b>
						</span>
					</div>
					<ol className="sa-zl" style={eigene({ '--ziel': `${ZIEL_BEI}%` })}>
						{v.zeilen.map((z) => (
							<li key={z.e.e.id}>
								<span className="sa-zl-wann">
									{monthShort(z.e.t)}
									<small>{z.wann === 'vorbei' ? 'läuft' : z.wann}</small>
								</span>{' '}
								<span className="sa-zl-name">
									<b>{z.e.e.name}</b>
									<small>
										Ziel {eur(z.e.ziel)}
										{z.e.e.entnahme ? ', wird ausgegeben' : ''}
										{v.heutig && !z.e.auto && ` (eingetragen ${eur(z.e.e.betrag)})`}
									</small>
								</span>{' '}
								<span className="sa-zl-spur" role="img" aria-label={alsText(z.e)} title={alsText(z.e)}>
									{z.teile.map((t) => (
										<i key={t.art} className={`sa-zl-${t.art}`} style={{ left: `${t.von}%`, width: `${t.bis - t.von}%` }}>
											{t.art === 'puffer' && z.fach !== null && fachText(z.fach)}
										</i>
									))}
									<i className="sa-zl-linie" />
									{z.mehr && <i className="sa-zl-weiter" />}
								</span>{' '}
								<span className="sa-zl-stand">
									<b className={z.e.ok ? 'status-ok' : 'status-gap'}>
										<Zeichen name={z.e.ok ? 'ok' : 'warn'} />
										{urteil(z.e)}
									</b>
									{z.band && <small title={`Mit schwankendem Depot (${ui.App.band?.schwankung} % im Jahr)`}>{z.band}</small>}
								</span>
							</li>
						))}
					</ol>
				</>
			)}
			{v.vorbei.length > 0 && <p className="faint sa-zl-vorbei">Schon vorbei: {v.vorbei.map((e) => `${e.e.name} (${monthShort(e.t)}, ${e.ok ? 'erreicht' : 'nicht erreicht'})`).join(', ')}</p>}
		</section>
	);
}
