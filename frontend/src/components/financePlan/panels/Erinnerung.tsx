import { plural, t } from '@lingui/core/macro';
import { useRef, useState } from 'react';
import { ERINNERUNG_MAX_TAG, erinnerungText, type Erinnerung as Einstellung } from '$lib/financePlan/abschluss';
import { clamp } from '$lib/financePlan/format';
import { errorText } from '$lib/react/errors';
import { useLoaded } from '$lib/react/useLoaded';
import type { Aktionen, Erinnerungspush } from '../aktionen';
import { Feld, Haken } from '../Panel';
import { useUi } from '../ui';

type Geraete = Awaited<ReturnType<Erinnerungspush['status']>>;
type Senden = Aktionen['anfrage'];

/** Which devices get push is only an extra: without an answer, it works without it */
const geraeteLesen = async (push: Erinnerungspush | undefined): Promise<Geraete | null> => (push ? push.status().catch(() => null) : null);

const PFAD = '/finance-plan/reminder';

async function laden(anfrage: Senden, push: Erinnerungspush | undefined): Promise<{ stand: Einstellung; geraete: Geraete | null }> {
	const [{ body: r }, geraete] = await Promise.all([anfrage<Partial<Einstellung>>(PFAD), geraeteLesen(push)]).catch((e: unknown) => {
		throw new Error(e instanceof TypeError ? t`Die Erinnerung lässt sich gerade nicht laden, es fehlt die Verbindung.` : t`Die Erinnerung lässt sich gerade nicht laden.`);
	});
	return { stand: { enabled: !!r.enabled, day: clamp(Number(r.day) || 1, 1, ERINNERUNG_MAX_TAG), at: r.at || '09:00' }, geraete };
}
const speichern = (anfrage: Senden, stand: Einstellung) => anfrage(PFAD, { method: 'PUT', body: JSON.stringify(stand) });

function geraeteText(g: Geraete | null): string {
	if (!g?.others) return g?.enabled ? t`Kommt auf dieses Gerät.` : '';
	return g.enabled
		? plural(g.others, { one: 'Kommt auf dieses und ein weiteres Gerät.', other: 'Kommt auf dieses und # weitere Geräte.' })
		: plural(g.others, { one: 'Kommt auf ein anderes Gerät, hier ist Push aus.', other: 'Kommt auf # andere Geräte, hier ist Push aus.' });
}

/**
 * Month-end reminder: switch, day and time, saved on the server, per account and not per plan. The push
 * goes to all of the account's devices where it is on; if it is on nowhere, the checkbox turns it on here.
 */
export function Erinnerung() {
	const { anfrage, push } = useUi().tun;
	const { data, error } = useLoaded('erinnerung', () => laden(anfrage, push));
	return <div className="sa-abs-erinnerung">{data ? <Schalter anfang={data.stand} anfangGeraete={data.geraete} /> : <p className="hint">{error ?? t`Erinnerung wird geladen …`}</p>}</div>;
}

function Schalter({ anfang, anfangGeraete }: { anfang: Einstellung; anfangGeraete: Geraete | null }) {
	const { anfrage, push } = useUi().tun;
	const [stand, setStand] = useState(anfang);
	const [geraete, setGeraete] = useState(anfangGeraete);
	const [hinweis, setHinweis] = useState('');
	/** Push is being turned on: via the checkbox or the button */
	const [wartet, setWartet] = useState<'haken' | 'knopf' | null>(null);
	/** One change after the other, or the older one might arrive last */
	const reihe = useRef<Promise<unknown>>(Promise.resolve());

	function setze(neu: Einstellung) {
		const vorher = stand;
		setStand(neu);
		setHinweis('');
		reihe.current = reihe.current
			.then(() => speichern(anfrage, neu))
			.catch((e: unknown) => {
				setStand((jetzt) => (jetzt === neu ? vorher : jetzt));
				setHinweis(e instanceof TypeError ? t`Ohne Verbindung lässt sich die Erinnerung nicht ändern.` : errorText(e, t`Die Erinnerung ließ sich nicht speichern.`));
			});
	}
	/** Asks for permission and registers this device */
	function pushEin(ueber: 'haken' | 'knopf', danach?: () => void) {
		if (!push) return;
		setWartet(ueber);
		push.enable()
			.then(async () => {
				const neu = await geraeteLesen(push);
				if (neu) setGeraete(neu);
				setHinweis('');
				danach?.();
			})
			.catch((e: unknown) => setHinweis(errorText(e, t`Push ließ sich nicht einschalten.`)))
			.then(() => setWartet(null));
	}
	function umschalten(enabled: boolean) {
		// Without a device with push, the reminder would arrive nowhere
		if (enabled && push && !geraete?.enabled && !geraete?.others) pushEin('haken', () => setze({ ...stand, enabled }));
		else setze({ ...stand, enabled });
	}
	return (
		<>
			<Haken
				an={stand.enabled || wartet === 'haken'}
				disabled={wartet === 'haken'}
				onAn={umschalten}
				hinweis={stand.enabled ? `${t`Push ${erinnerungText(stand)}.`} ${geraeteText(geraete)}`.trimEnd() : t`Als Push aufs Handy, ohne Zahlen aus dem Plan.`}
			>
				{t`Jeden Monat daran erinnern`}
			</Haken>
			{stand.enabled && (
				<div className="pair">
					<Feld label={t`Tag`}>
						<select className="input" value={stand.day} onChange={(ev) => setze({ ...stand, day: +ev.target.value })}>
							{Array.from({ length: ERINNERUNG_MAX_TAG }, (_, i) => (
								<option key={i} value={i + 1}>
									{t`am ${i + 1}.`}
								</option>
							))}
						</select>
					</Feld>
					<Feld label={t`Uhrzeit`}>
						{/* The browser reports a half-typed value as empty, so a controlled field would then jump back */}
						<input className="input" type="time" defaultValue={stand.at} step={300} onChange={(ev) => /^\d\d:\d\d$/.test(ev.target.value) && setze({ ...stand, at: ev.target.value })} />
					</Feld>
				</div>
			)}
			{stand.enabled && !!geraete?.others && !geraete.enabled && (
				<button type="button" className="btn sm quiet sa-abs-hier" disabled={wartet === 'knopf'} onClick={() => pushEin('knopf')}>
					{t`Auch auf diesem Gerät einschalten`}
				</button>
			)}
			<p className="hint" aria-live="polite">
				{hinweis && <span className="status-gap">{hinweis}</span>}
			</p>
		</>
	);
}
