import { plural, t } from '@lingui/core/macro';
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
	const zeilen = offen.map((e) => ({ e, ...zielBalken(e, stand), wann: e.t < ni ? t({ message: 'läuft', context: 'retirement has begun' }) : wannText(e.t, ni), band: bandEtappe(ui.App.band, e) }));
	const gibt = (art: string) => zeilen.some((z) => z.teile.some((x) => x.art === art));
	return { heutig, zeilen, vorbei, stand, alle: etappen.length, gut: etappen.filter((e) => e.ok).length, vorBeginn: ni < sim.start, puffer: gibt('puffer'), fehlt: gibt('fehlt') };
}

const fachText = (f: number) => t`${(f >= 9.95 ? NF0 : NF1).format(f)}-fach`;
const urteil = (e: EtappenErgebnis) => (e.ok ? t`${eur(e.puffer!)} Puffer` : t`es fehlen ${eur(e.luecke ?? -e.puffer!)}`);

/* Overview: goals by date, per row a bar from today's balance to the target. The target is in the same place
   everywhere: to its right is the buffer, to its left, hatched, what is missing. Bars and order are calculated by
   $lib/financePlan/etappenWeg. */
export function EtappenListe({ ui }: { ui: FpUi }) {
	const v = rechnen(ui);
	const alsText = (e: EtappenErgebnis) =>
		v.vorBeginn
			? t`Zu Beginn ${eur(v.stand)}, Prognose im Zielmonat ${eur(e.wert!)}, Ziel ${eur(e.ziel)}: ${urteil(e)}`
			: t`Heute ${eur(v.stand)}, Prognose im Zielmonat ${eur(e.wert!)}, Ziel ${eur(e.ziel)}: ${urteil(e)}`;
	const { alle } = v, offen = alle - v.gut;
	return (
		<section className="block">
			<div className="block-head">
				<h2>
					{t`Zieletappen`}
					<HeutigTag ui={ui} />
				</h2>
				{v.alle > 0 && <p>{offen === 0 ? t`Alle Etappen liegen auf Kurs.` : plural(offen, { one: `# von ${alle} braucht noch etwas mehr.`, other: `# von ${alle} brauchen noch etwas mehr.` })}</p>}
			</div>
			{!v.alle && (
				<p className="empty-note">
					{t`Leg fest, welchen Betrag du bis zu welchem Monat erreichen willst. Die Prognose zeigt dir dann, ob du auf Kurs bist.`}{' '}
					<button className="btn sm" style={{ marginLeft: '8px' }} onClick={() => ui.tun.etappePanel(null)}>
						<Zeichen name="plus" /> {t`Zieletappe anlegen`}
					</button>
				</p>
			)}
			{v.zeilen.length > 0 && (
				<>
					<div className="legend sa-zl-legende">
						<span>
							<i className="bar sa-zl-da" />
							{v.vorBeginn ? t`zu Beginn schon da` : t`heute schon da`}
						</span>
						<span>
							<i className="bar sa-zl-dazu" />
							{t`kommt laut Plan dazu`}
						</span>
						{v.puffer && (
							<span>
								<i className="bar sa-zl-puffer" />
								{t`Puffer`}
							</span>
						)}
						{v.fehlt && (
							<span>
								<i className="bar sa-zl-fehlt" />
								{t`fehlt`}
							</span>
						)}
					</div>
					<div className="sa-zl-kopf" aria-hidden="true">
						<span style={eigene({ '--ziel': `${ZIEL_BEI}%` })}>
							<b>{t`Ziel`}</b>
						</span>
					</div>
					<ol className="sa-zl" style={eigene({ '--ziel': `${ZIEL_BEI}%` })}>
						{v.zeilen.map((z) => (
							<li key={z.e.e.id}>
								<span className="sa-zl-wann">
									{monthShort(z.e.t)}
									<small>{z.wann}</small>
								</span>{' '}
								<span className="sa-zl-name">
									<b>{z.e.e.name}</b>
									<small>
										{z.e.e.entnahme ? t`Ziel ${eur(z.e.ziel)}, wird ausgegeben` : t`Ziel ${eur(z.e.ziel)}`}
										{v.heutig && !z.e.auto && <> ({t`eingetragen ${eur(z.e.e.betrag)}`})</>}
									</small>
								</span>{' '}
								<span className="sa-zl-spur" role="img" aria-label={alsText(z.e)} title={alsText(z.e)}>
									{z.teile.map((x) => (
										<i key={x.art} className={`sa-zl-${x.art}`} style={{ left: `${x.von}%`, width: `${x.bis - x.von}%` }}>
											{x.art === 'puffer' && z.fach !== null && fachText(z.fach)}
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
									{z.band && <small title={t`Mit schwankendem Depot (${ui.App.band!.schwankung} % im Jahr)`}>{z.band}</small>}
								</span>
							</li>
						))}
					</ol>
				</>
			)}
			{v.vorbei.length > 0 && <p className="faint sa-zl-vorbei">{t`Schon vorbei: ${v.vorbei.map((e) => `${e.e.name} (${monthShort(e.t)}, ${e.ok ? t`erreicht` : t`nicht erreicht`})`).join(', ')}`}</p>}
		</section>
	);
}
