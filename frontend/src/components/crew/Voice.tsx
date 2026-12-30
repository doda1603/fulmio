import { plural, t } from '@lingui/core/macro';
import { listOf } from '$lib/i18n/format';
import { useEffect, useState } from 'react';
import { whoSpeaks } from '$lib/crew/away';
import type { CallPerson } from '$lib/crew/call';
import { callersOf } from '$lib/crew/directs';
import { canShare } from '$lib/crew/pictures';
import type { CrewView } from '$lib/crew/session';
import { LEVEL_WORDS, pingLabel, weakLinks } from '$lib/crew/quality';
import { showsPictures } from '$lib/crew/tiles';
import type { ChannelAgent, CrewChannel } from '$lib/crew/types';
import { Icon } from '../ui/Icon';
import { RunningTime } from '../ui/RunningTime';
import { Bars, ConnectionButton } from './Connection';
import { useAsked } from './AiConsent';
import { useCall, useCrew, useTalk } from './context';
import { AgentFace, Face, KiBadge, nameOf } from './Face';
import { channelTitle, Problem } from './parts';
import { Pictures } from './Pictures';

/** Before somebody joins: what the others get to know about the device */
const CALL_NOTE = t`Ton und Bild laufen verschlüsselt über Cloudflare, nie über den Server der App. Die anderen können deine IP-Adresse nicht sehen.`;

const LINKS = { connecting: t`verbindet…`, on: null, lost: t`kein Ton` } as const;

function Person({ person }: { person: CallPerson }) {
	const note = LINKS[person.link];
	return (
		<li className="cw-seat" data-speaking={person.speaking || undefined} data-link={person.link}>
			<Face id={person.user_id} name={person.username} size={56} />
			<span className="flex max-w-full items-center gap-1 text-sm font-semibold">
				{person.muted && <Icon name="microphone-slash" className="h-3.5 w-3.5" label={t`Stumm`} />}
				<span className="truncate">{person.me ? t`Du` : person.username}</span>
			</span>
			{person.quality && (
				<span className="cw-label flex items-center gap-1 font-normal tabular-nums">
					<Bars level={person.quality.level} label={t`Verbindung ${LEVEL_WORDS[person.quality.level]}`} />
					{pingLabel(person.quality.ping)}
				</span>
			)}
			{note && (
				<span className="cw-label" title={person.link === 'lost' ? t`Eines der beiden Geräte erreicht Cloudflare gerade nicht` : undefined}>
					{note}
				</span>
			)}
		</li>
	);
}

const PHASES = { off: '', listening: t`hört dir zu`, hearing: t`hört dir zu`, sending: t`schreibt mit…`, thinking: t`überlegt…` } as const;

/** An agent of the channel. A tap begins to talk to it, or interrupts it. */
function Agent({ view, channel, own }: { view: CrewView; channel: CrewChannel; own: ChannelAgent }) {
	const { talk } = useCrew();
	const asked = useAsked();
	const { agent: chosen, phase, speaking } = useTalk();
	const { muted, state } = useCall();
	const agent = view.agents.find((a) => a.id === own.agent_id);
	if (!agent) return null;
	const free = !agent.persona_locked;
	const name = (free && own.persona_name) || agent.persona_name || agent.name;
	const mine = chosen === agent.id;
	const speaks = speaking?.agent === agent.id;
	const busy = view.runs.some((r) => r.agent === agent.id && r.state !== 'failed');
	const doing = speaks ? t`spricht` : mine ? PHASES[phase] : busy ? t`überlegt…` : t`antippen und reden`;
	const action = speaks ? t`${name} unterbrechen` : mine ? t`Gespräch mit ${name} beenden` : t`Mit ${name} reden`;
	return (
		<li>
			<button
				type="button"
				className="cw-seat cw-seat-agent"
				data-speaking={speaks || undefined}
				data-hears={(mine && !speaks && (phase === 'listening' || phase === 'hearing') && phase) || undefined}
				aria-label={`${action}. ${doing}`}
				title={muted && !speaks ? t`Erst das Mikrofon einschalten` : action}
				disabled={state !== 'on' || (muted && !speaks)}
				onClick={() => {
					if (speaks || (mine && phase === 'thinking')) talk.interrupt();
					else if (mine) talk.end();
					else asked(() => void talk.start(channel.id, agent.id));
				}}
			>
				<AgentFace avatar={(free && own.persona_avatar) || agent.persona_avatar} size={56} />
				<span className="flex max-w-full items-center gap-1 text-sm font-semibold">
					<span className="truncate">{name}</span>
					<KiBadge />
				</span>
				<span className="cw-label">{doing}</span>
			</button>
		</li>
	);
}

/** Small, next to another channel, camera and screen only show while they are on: to be switched off. */
function CallButtons({ small }: { small?: boolean }) {
	const { call } = useCrew();
	const { muted, state, camera, screen } = useCall();
	const shape = small ? 'cw-icon' : 'cw-call-btn';
	return (
		<>
			<button
				type="button"
				className={shape}
				data-off={muted || undefined}
				aria-pressed={muted}
				aria-label={t`Stumm schalten`}
				data-tip={muted ? t`Mikrofon einschalten` : t`Stumm schalten`}
				disabled={state !== 'on'}
				onClick={() => call.setMuted(!muted)}
			>
				<Icon name={muted ? 'microphone-slash' : 'microphone'} />
			</button>
			{(!small || camera !== 'off') && (
				<button
					type="button"
					className={shape}
					data-on={camera !== 'off' || undefined}
					aria-pressed={camera !== 'off'}
					aria-label={t`Kamera`}
					data-tip={camera === 'off' ? t`Kamera einschalten` : t`Kamera ausschalten`}
					disabled={state !== 'on'}
					onClick={() => (camera === 'off' ? void call.show('camera') : call.hide('camera'))}
				>
					<Icon name={camera === 'off' ? 'video-camera-slash' : 'video-camera'} />
				</button>
			)}
			{(small ? screen !== 'off' : canShare()) && (
				<button
					type="button"
					className={shape}
					data-on={screen !== 'off' || undefined}
					aria-pressed={screen !== 'off'}
					aria-label={t`Bildschirm teilen`}
					data-tip={screen === 'off' ? t`Bildschirm teilen` : t`Freigabe beenden`}
					disabled={state !== 'on'}
					onClick={() => (screen === 'off' ? void call.show('screen') : call.hide('screen'))}
				>
					<Icon name="monitor-arrow-up" />
				</button>
			)}
			<button type="button" className={shape} data-end="" aria-label={t`Gespräch verlassen`} data-tip={t`Gespräch verlassen`} onClick={() => call.leave()}>
				<Icon name="phone-disconnect" />
			</button>
		</>
	);
}

interface StageProps {
	view: CrewView;
	channel: CrewChannel;
	/** The pictures have the whole channel to themselves, its messages are away */
	big: boolean;
	onBig: (big: boolean) => void;
}

/** While this device is in the conversation. */
function Here({ view, channel, big, onBig }: StageProps) {
	const { call, open } = useCrew();
	const current = useCall();
	const talk = useTalk();
	const pictures = showsPictures(current.people);
	const weak = weakLinks(current.people);
	const others = current.people.length - 1;

	// The others only send their pictures to where somebody looks at them
	useEffect(() => {
		const look = () => call.watch(document.visibilityState === 'visible');
		look();
		document.addEventListener('visibilitychange', look);
		return () => {
			document.removeEventListener('visibilitychange', look);
			call.watch(false);
		};
	}, [call]);

	return (
		<section className="cw-stage" data-show={pictures || undefined} data-big={(pictures && big) || undefined} aria-label={t`Gespräch`}>
			<div className="cw-stage-body">
				{pictures && <Pictures people={current.people} />}
				{(!pictures || view.channelAgents.length > 0) && (
					<ul className="cw-seats">
						{!pictures && current.people.map((person) => <Person key={person.id} person={person} />)}
						{view.channelAgents.map((own) => (
							<Agent key={own.agent_id} view={view} channel={channel} own={own} />
						))}
					</ul>
				)}
				{!pictures && view.channelAgents.length > 0 && talk.phase === 'off' && (
					<p className="cw-note max-w-md text-center">{t`Tipp einen Agenten an und sprich. Nur das wird von einer KI mitgeschrieben und steht danach als Text im Kanal.`}</p>
				)}
			</div>
			<Problem text={talk.problem} />
			{current.state === 'starting' && (
				<p className="cw-note" role="status">
					{t`Verbindung wird aufgebaut…`}
				</p>
			)}
			{current.micLost && (
				<p className="cw-problem" role="alert">
					{t`Dein Mikrofon ist gerade unterbrochen, die anderen hören dich nicht.`}
				</p>
			)}
			{weak.length > 0 && (
				<p className="cw-note flex items-center gap-1.5" role="status">
					<Icon name="warning" className="h-4 w-4 shrink-0" />
					{weak.length === others && others > 1 ? t`Dein Netz ist gerade schwach, es kann stocken.` : t`Die Verbindung zu ${listOf(weak.map((p) => p.username))} ist gerade schlecht.`}
				</p>
			)}
			{current.screen === 'on' && (
				<p className="cw-sharing" role="status">
					<Icon name="monitor-arrow-up" className="h-4 w-4" />
					{t`Du teilst deinen Bildschirm`}
				</p>
			)}
			{current.state === 'on' && current.people.length === 1 && (
				<p className="cw-note" role="status">
					{channel.kind === 'direct' ? t`Warte auf ${nameOf(channel.name)}…` : t`Gerade bist du allein hier.`}
				</p>
			)}
			<div className="cw-stage-bar">
				<ConnectionButton />
				<CallButtons />
				<button type="button" className="cw-call-btn" data-extra="" aria-label={t`Ton und Bild einstellen`} data-tip={t`Ton und Bild einstellen`} onClick={() => open({ kind: 'media' })}>
					<Icon name="sliders-horizontal" />
				</button>
				{pictures && (
					<button
						type="button"
						className="cw-call-btn relative"
						aria-pressed={big}
						aria-label={t`Chat ausblenden`}
						data-tip={big ? t`Chat einblenden` : t`Chat ausblenden`}
						onClick={() => onBig(!big)}
					>
						<Icon name={big ? 'arrows-in' : 'arrows-out'} />
						{big && channel.unread > 0 && (
							<span className="cw-count absolute -right-1 -top-1" data-hot="" aria-label={t`${channel.unread} ungelesen`}>
								{channel.unread > 99 ? '99+' : channel.unread}
							</span>
						)}
					</button>
				)}
			</div>
		</section>
	);
}

/** The conversation at the top of a voice channel, its messages stand below. */
export function VoiceStage(props: StageProps) {
	const { view, channel } = props;
	const { call, me, open } = useCrew();
	const current = useCall();
	const here = current.channel === channel.id;
	const people = view.voices[channel.id] ?? [];
	const present = people.map((p) => p.username).join(', ');
	const others = current.channel && !here ? view.channels.find((c) => c.id === current.channel) : undefined;

	if (here) return <Here {...props} />;

	if (channel.kind === 'direct') {
		const calling = people.every((p) => p.user_id !== me.id);
		return (
			<section className="cw-stage" aria-label={t`Anruf`}>
				<p className="font-semibold" role="status">
					{calling ? t`${nameOf(channel.name)} ruft an` : t`Du telefonierst gerade auf einem anderen Gerät`}
				</p>
				<button type="button" className="cw-btn" data-kind="main" onClick={() => void call.join(channel.id)}>
					<Icon name="phone" className="h-5 w-5" />
					{calling ? t`Annehmen` : t`Hier weiterreden`}
				</button>
				<p className="cw-note max-w-md text-center">{others ? t`Das Gespräch in ${others.name} endet dann für dich.` : CALL_NOTE}</p>
			</section>
		);
	}

	return (
		<section className="cw-stage" aria-label={t`Gespräch`}>
			{people.length > 0 ? (
				<div className="flex max-w-full items-center gap-3">
					<span className="flex shrink-0 -space-x-2" aria-hidden="true">
						{people.slice(0, 5).map((p) => (
							<span key={p.id} className="cw-stacked">
								<Face id={p.user_id} name={p.username} size={36} />
							</span>
						))}
					</span>
					<p className="min-w-0 font-semibold [overflow-wrap:anywhere]">{plural(people.length, { one: `${present} ist gerade hier`, other: `${present} sind gerade hier` })}</p>
				</div>
			) : (
				<p className="font-semibold">{t`Gerade redet hier niemand`}</p>
			)}
			<button type="button" className="cw-btn" data-kind="main" onClick={() => void call.join(channel.id)}>
				<Icon name="microphone" className="h-5 w-5" />
				{people.length > 0 ? t`Mitreden` : t`Gespräch beginnen`}
			</button>
			<button type="button" className="cw-link text-sm" onClick={() => open({ kind: 'media' })}>
				{t`Ton und Bild einstellen`}
			</button>
			<p className="cw-note max-w-md text-center">{others ? t`Das Gespräch in ${others.name} endet dann für dich.` : CALL_NOTE}</p>
		</section>
	);
}

/** Somebody calls while another channel is open. */
export function Ringing({ view }: { view: CrewView }) {
	const { call, me, show } = useCrew();
	const [unwanted, setUnwanted] = useState<string | null>(null);
	const caller = callersOf(view.channels, view.voices, me.id).find((c) => c.call !== unwanted && c.channel.notify !== 'none' && (c.channel.id !== view.openId));
	if (!caller) return null;
	const { channel } = caller;
	return (
		<div className="cw-callbar" role="alert">
			<Face id={channel.peer_id ?? ''} name={channel.name} size={28} />
			<span className="min-w-0 flex-1 truncate pl-1.5 text-sm font-semibold">{t`${nameOf(channel.name)} ruft an`}</span>
			<button
				type="button"
				className="cw-btn"
				data-kind="main"
				onClick={() => {
					void call.join(channel.id);
					show(channel.id);
				}}
			>
				{t`Annehmen`}
			</button>
			<button type="button" className="cw-icon" aria-label={t`Nicht jetzt`} data-tip={t`Nicht jetzt`} onClick={() => setUnwanted(caller.call)}>
				<Icon name="x" />
			</button>
		</div>
	);
}

/** Stays in reach while somebody looks at other channels during a conversation. */
export function CallBar({ view, touchOnly }: { view: CrewView; touchOnly?: boolean }) {
	const { show } = useCrew();
	const { channel: id, people, micLost } = useCall();
	const channel = view.channels.find((c) => c.id === id);
	if (!channel) return null;
	// On large screens the open channel shows the same next to it
	const twice = touchOnly || view.openId === id;
	const since = view.since[channel.id];
	return (
		<div className="cw-callbar" data-touch={twice || undefined}>
			<button type="button" className="min-w-0 flex-1 text-left" onClick={() => show(channel.id)}>
				<span className="flex items-center gap-1.5 text-sm font-semibold">
					<Icon name="speaker-high" className="h-4 w-4" />
					<span className="truncate">{channelTitle(channel)}</span>
					{since !== undefined && <RunningTime since={since} className="cw-lasts" />}
				</span>
				<span className="cw-label block truncate font-normal">
					{micLost ? t`Mikrofon unterbrochen` : whoSpeaks(people)}
				</span>
			</button>
			<CallButtons small />
		</div>
	);
}
