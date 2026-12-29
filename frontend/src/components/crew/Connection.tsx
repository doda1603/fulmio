import { t } from '@lingui/core/macro';
import { useState } from 'react';
import { crewApi, problemOf } from '$lib/crew/api';
import type { CallPerson } from '$lib/crew/call';
import { LEVEL_WORDS, lossLabel, pingLabel, routeLabel, worst, type Level, type Quality } from '$lib/crew/quality';
import { checkRelay, type RelayResult } from '$lib/crew/relayCheck';
import { Icon } from '../ui/Icon';
import { SheetBody, SheetHeader } from '../ui/BottomSheet';
import { useCall, useCrew } from './context';
import { Face } from './Face';
import { Problem } from './parts';

/** Like on every phone: more bars are better. The number of them says it, the color only helps. */
export function Bars({ level, label }: { level: Level; label?: string }) {
	return (
		<span className="cw-bars" data-level={level} role={label ? 'img' : undefined} aria-label={label} aria-hidden={label ? undefined : true}>
			<i />
			<i />
			<i />
		</span>
	);
}

/** The weakest line of the conversation at a glance, a tap shows all of them. */
export function ConnectionButton() {
	const { open } = useCrew();
	const { people } = useCall();
	const quality = worst(people)?.quality ?? null;
	const level = quality?.level ?? 0;
	return (
		<button
			type="button"
			className="cw-signal"
			aria-label={quality ? t`Verbindung ${LEVEL_WORDS[level]}, Ping ${pingLabel(quality.ping)}` : t`Verbindung`}
			data-tip={t`Verbindung ansehen`}
			onClick={() => open({ kind: 'connection' })}
		>
			<Bars level={level} />
			{quality && <span className="cw-signal-ping">{pingLabel(quality.ping)}</span>}
		</button>
	);
}

const WIDTH = 300;
const HEIGHT = 44;

/** Begins with room for one minute and closes up to three. */
const MIN_SPAN = 30;

/** Ping over the last three minutes. The scale is never finer than 100 ms, otherwise a calm line would look wild. */
function PingChart({ history }: { history: readonly Quality[] }) {
	const pings = history.map((q) => q.ping ?? 0);
	if (pings.length < 3) return null;
	const top = Math.max(100, ...pings) * 1.1;
	const step = WIDTH / (Math.max(MIN_SPAN, pings.length) - 1);
	const x = (i: number) => WIDTH - (pings.length - 1 - i) * step;
	const y = (ping: number) => HEIGHT - 1 - (ping / top) * (HEIGHT - 2);
	const line = pings.map((ping, i) => `${i ? 'L' : 'M'}${x(i).toFixed(1)} ${y(ping).toFixed(1)}`).join('');
	return (
		<svg viewBox={`0 0 ${WIDTH} ${HEIGHT}`} className="cw-ping" preserveAspectRatio="none" role="img" aria-label={t`Ping der letzten Minuten, höchstens ${pingLabel(Math.max(...pings))}`}>
			<path d={`${line}L${WIDTH} ${HEIGHT}L${x(0).toFixed(1)} ${HEIGHT}Z`} className="cw-ping-area" />
			<path d={line} className="cw-ping-line" vectorEffect="non-scaling-stroke" />
		</svg>
	);
}

function Value({ name, children }: { name: string; children: string }) {
	return (
		<div>
			<dt className="cw-label font-normal">{name}</dt>
			<dd className="font-semibold tabular-nums">{children}</dd>
		</div>
	);
}

function Line({ person }: { person: CallPerson }) {
	const { quality, history } = person;
	return (
		<li className="cw-line-card">
			<div className="flex items-center gap-2.5">
				<Face id={person.user_id} name={person.username} size={32} />
				<span className="min-w-0 flex-1">
					<span className="block truncate font-semibold">{person.username}</span>
					<span className="cw-label block font-normal">
						{quality ? `${LEVEL_WORDS[quality.level]}, ${routeLabel(quality)}` : person.link === 'on' ? t`wird gemessen…` : person.link === 'lost' ? t`keine Verbindung` : t`verbindet…`}
					</span>
				</span>
				<Bars level={quality?.level ?? 0} />
			</div>
			{quality && (
				<>
					<PingChart history={history} />
					<dl className="grid grid-cols-4 gap-2 text-sm">
						<Value name={t`Ping`}>{pingLabel(quality.ping)}</Value>
						<Value name={t`Puffer`}>{pingLabel(quality.buffer)}</Value>
						<Value name={t`Verlust rein`}>{lossLabel(quality.lossIn)}</Value>
						<Value name={t`Verlust raus`}>{lossLabel(quality.lossOut)}</Value>
					</dl>
				</>
			)}
		</li>
	);
}

const RELAY_WORDS = {
	missing: t`Auf diesem Server ist Cloudflare nicht eingerichtet. Ohne geht kein Gespräch.`,
	blocked: t`Cloudflare ist aus diesem Netz nicht zu erreichen. Hier geht deshalb kein Gespräch.`
};

function relayText(result: RelayResult): string {
	if (result.state !== 'works') return RELAY_WORDS[result.state];
	const works = t`Funktioniert, ${pingLabel(result.ping)} bis Cloudflare.`;
	return result.by === 'UDP' ? works : `${works} ${t`Dein Netz sperrt den schnellen Weg (UDP), deshalb geht es über ${result.by}.`}`;
}

export function ConnectionSheet() {
	const { open } = useCrew();
	const { people } = useCall();
	const [checking, setChecking] = useState(false);
	const [result, setResult] = useState<RelayResult | null>(null);
	const [problem, setProblem] = useState<string | null>(null);
	const others = people.filter((p) => !p.me);

	async function check() {
		setChecking(true);
		setProblem(null);
		await crewApi
			.ice()
			.then((servers) => checkRelay(servers))
			.then(setResult, (error) => setProblem(problemOf(error)));
		setChecking(false);
	}

	return (
		<>
			<SheetHeader title={t`Verbindung`} description={t`Gemessen alle zwei Sekunden, nur auf diesem Gerät`} />
			<SheetBody>
				<div className="space-y-3">
					{others.length === 0 && <p className="cw-note">{t`Sobald jemand dazukommt, steht hier, wie gut die Verbindung ist.`}</p>}
					{others.length > 0 && (
						<ul className="space-y-3">
							{others.map((person) => (
								<Line key={person.id} person={person} />
							))}
						</ul>
					)}
					{others.length > 0 && <p className="cw-note">{t`Ping ist der Weg hin und zurück. Im Puffer wartet der Ton kurz, damit er nicht stockt. Ab etwa 300 ms Ping fällt man sich ins Wort.`}</p>}
					<button type="button" className="cw-btn w-full" data-kind="plain" onClick={() => open({ kind: 'media' })}>
						<Icon name="sliders-horizontal" className="h-4 w-4" />
						{t`Ton und Bild einstellen`}
					</button>
					<section className="border-t pt-3" style={{ borderColor: 'var(--cw-line)' }}>
						<h3 className="font-semibold">{t`Weg über Cloudflare`}</h3>
						<p className="cw-note mt-0.5">{t`Ton und Bild laufen immer darüber, verschlüsselt von Gerät zu Gerät. So sieht niemand im Gespräch die IP-Adresse der anderen.`}</p>
						{result && (
							<p className="mt-2 flex gap-2 text-sm font-semibold" role="status">
								<Icon name={result.state === 'works' ? 'check-circle' : 'warning'} className="mt-0.5 h-4 w-4 shrink-0" />
								{relayText(result)}
							</p>
						)}
						<Problem text={problem} />
						<button type="button" className="cw-btn mt-3 w-full" data-kind="plain" disabled={checking} onClick={() => void check()}>
							<Icon name="arrows-clockwise" className={`h-4 w-4 ${checking ? 'animate-spin' : ''}`} />
							{checking ? t`Wird geprüft…` : result ? t`Noch einmal prüfen` : t`Jetzt prüfen`}
						</button>
					</section>
				</div>
			</SheetBody>
		</>
	);
}
