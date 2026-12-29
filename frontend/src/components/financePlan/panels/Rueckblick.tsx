import { t } from '@lingui/core/macro';
import { useLayoutEffect, useRef, useState } from 'react';
import { createPortal, flushSync } from 'react-dom';
import { clamp, monthLong, nowIdx } from '$lib/financePlan/format';
import { rueckblick, rueckblickJahre, rueckblickStandardJahr } from '$lib/financePlan/rueckblick';
import { inApp } from '$lib/native/shell';
import { useUi } from '../ui';
import { Rueckblick } from '../views/Rueckblick';
import { Zeichen } from '../Zeichen';
import { Kopf, NurMeldung, Rahmen, Schliessen } from './Rahmen';

/** Year in review from the scenario shown, with year selection and printing */
export function RueckblickPanel({ jahr }: { jahr?: number }) {
	const sim = useUi().App.sim!, jahre = rueckblickJahre(sim, nowIdx());
	if (!jahre) return <NurMeldung text={t`Der Plan beginnt im ${monthLong(sim.start)}. Einen Rückblick gibt es, sobald das erste Jahr läuft.`} />;
	return <Blaettern von={jahre.von} bis={jahre.bis} anfang={clamp(jahr ?? rueckblickStandardJahr(sim, nowIdx())!, jahre.von, jahre.bis)} />;
}

function useRueckblick(y: number) {
	const { App, personName } = useUi();
	return rueckblick(App.sim!, App.data!, App.rl, App.etappen, y, nowIdx(), { personName });
}

function Blaettern({ von, bis, anfang }: { von: number; bis: number; anfang: number }) {
	const ui = useUi();
	const [y, setY] = useState(anfang);
	const mitte = useRef<HTMLDivElement>(null);
	const { druck, drucken } = useDrucken();
	const rb = useRueckblick(y), szenario = ui.App.data!.szenarien.length > 1 ? ui.S().name : null;

	function blaettern(neu: number) {
		setY(neu);
		mitte.current!.scrollTop = 0;
	}
	const inhalt = rb ? <Rueckblick rb={rb} szenario={szenario} /> : <p className="hint">{t`Für dieses Jahr hat der Plan keine Monate.`}</p>;
	return (
		<Rahmen
			mitte={mitte}
			className="body sa-rb"
			kopf={
				<>
					<Kopf titel={t`Jahresrückblick ${y}`}>{szenario ? t`Szenario „${szenario}“` : t`Wie das Jahr lief und was kommt`}</Kopf>
					<div className="sa-rb-kopf">
						<div className="ue-month rl-jahr">
							<button type="button" className="icon-btn sm prev" aria-label={t({ message: 'Vorjahr', context: 'button' })} disabled={y <= von} onClick={() => blaettern(y - 1)}>
								<Zeichen name="chev" />
							</button>
							<b>{y}</b>
							<button type="button" className="icon-btn sm" aria-label={t`Folgejahr`} disabled={y >= bis} onClick={() => blaettern(y + 1)}>
								<Zeichen name="chev" />
							</button>
						</div>
						<Schliessen />
					</div>
				</>
			}
			fuss={
				<>
					{/* The apps cannot print a page */}
					{!inApp && (
						<button type="button" className="btn quiet" style={{ marginRight: 'auto' }} onClick={() => drucken(mitte.current!)}>
							{t`Drucken`}
						</button>
					)}
					<button type="button" className="btn primary" onClick={ui.tun.panelZu}>
						{t`Schließen`}
					</button>
				</>
			}
		>
			{inhalt}
			{druck &&
				createPortal(
					<div className="sa-druck">
						<h1>{t`Jahresrückblick ${y}`}</h1>
						{szenario && <p className="sa-druck-sz">{t`Szenario „${szenario}“`}</p>}
						{inhalt}
					</div>,
					druck
				)}
		</Rahmen>
	);
}

/**
 * Print version: it sits next to everything else in the shadow root (`druck`) while printing. With `sa-druckt` on the
 * host, the stylesheet hides the rest when printing, including the open panel.
 */
function useDrucken(): { druck: ShadowRoot | null; drucken: (im: Element) => void } {
	const [druck, setDruck] = useState<ShadowRoot | null>(null);
	useLayoutEffect(() => {
		if (!druck) return;
		const fertig = () => setDruck(null);
		druck.host.classList.add('sa-druckt');
		window.addEventListener('afterprint', fertig);
		return () => {
			druck.host.classList.remove('sa-druckt');
			window.removeEventListener('afterprint', fertig);
		};
	}, [druck]);
	return {
		druck,
		drucken(im) {
			// The browser prints what is there at this moment
			flushSync(() => setDruck(im.getRootNode() as ShadowRoot));
			window.print();
		},
	};
}
