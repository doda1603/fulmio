import { plural, t } from '@lingui/core/macro';
import { useActionState, useEffect, useId, useOptimistic, useRef, type MouseEvent, type ReactNode, type RefCallback } from 'react';
import { directsOf, writersOf } from '$lib/crew/directs';
import { filterLine } from '$lib/crew/filter';
import { badgeOf, HOME, isQuiet, leads, listed, serverInitials, serverNote, talkersIn } from '$lib/crew/servers';
import type { CrewView } from '$lib/crew/session';
import type { CrewChannel, CrewServer } from '$lib/crew/types';
import { usePushDevice } from '$lib/push/usePushDevice';
import { Entries } from '$lib/react/Entries';
import { useReducedMotion } from '$lib/react/reducedMotion';
import { useMediaQuery } from '$lib/react/useMediaQuery';
import { drawIn, fade } from '$lib/react/transitions';
import { revealDelta } from '$lib/ui/keyboardInset';
import { Icon } from '../ui/Icon';
import { PageLink } from '../ui/PageLink';
import { Beyond } from './Beyond';
import { useCall, useCrew } from './context';
import { Face, hueStyle } from './Face';
import { menuAt } from './Menu';
import { KeysEntry } from './Keys';
import { attempt, ChannelIcon, channelTitle, Dots, press, Problem, Switch } from './parts';
import { RequestCard, Sent } from './Requests';
import { Invitations } from './ServerSheets';
import { useLongPress } from './useLongPress';
import { CallBar } from './Voice';

/** Who talks in a voice channel, below its name */
function Talking({ channel, view }: { channel: CrewChannel; view: CrewView }) {
	const call = useCall();
	const speaking = new Set(call.channel === channel.id ? call.people.filter((p) => p.speaking).map((p) => p.id) : []);
	const people = view.voices[channel.id] ?? [];
	if (people.length === 0) return null;
	return (
		<ul className="mb-1 ml-8 space-y-0.5" aria-label={channel.kind === 'direct' ? t`Im Gespräch` : t`Im Gespräch in ${channel.name}`}>
			{people.map((person) => (
				<li key={person.id} className="cw-talker" data-speaking={speaking.has(person.id) || undefined}>
					<Face id={person.user_id} name={person.username} size={20} />
					<span className="min-w-0 truncate">{person.username}</span>
					{person.muted && <Icon name="microphone-slash" className="h-3.5 w-3.5" label={t`Stumm`} />}
					{person.camera && <Icon name="video-camera" className="h-3.5 w-3.5" label={t`Kamera an`} />}
					{person.screen && <Icon name="monitor-arrow-up" className="h-3.5 w-3.5" label={t`Teilt den Bildschirm`} />}
				</li>
			))}
		</ul>
	);
}

/** Room above and below an entry that is brought in sight */
const IN_SIGHT_PX = 36;

/** With a mouse a menu, with a finger a sheet after holding it. For elements that do something else when clicked. */
function useActions(onOpen: (at?: ReturnType<typeof menuAt>) => void) {
	const { pressed, handlers } = useLongPress(() => onOpen());
	return {
		pressed,
		handlers: {
			...handlers,
			onContextMenu(event: MouseEvent) {
				handlers.onContextMenu(event);
				const at = menuAt(event);
				if (!at) return;
				event.preventDefault();
				onOpen(at);
			}
		}
	};
}

/**
 * For `ref`: brings the entry in sight when it becomes the current one from elsewhere, by a key or a
 * search. Only its own list moves, `scrollIntoView` would also push the panes of a phone aside.
 */
function useInSight(current: boolean) {
	const node = useRef<HTMLButtonElement>(null);
	useEffect(() => {
		const list = current ? node.current!.closest('.cw-scroll, .cw-rail') : null;
		if (!list) return;
		const [item, frame] = [node.current!.getBoundingClientRect(), list.getBoundingClientRect()];
		list.scrollTop += revealDelta(item.top - IN_SIGHT_PX, item.bottom + IN_SIGHT_PX, frame.top, frame.bottom);
	}, [current]);
	return node;
}

function Channel({ channel, current, view }: { channel: CrewChannel; current: boolean; view: CrewView }) {
	const { show, open } = useCrew();
	const node = useInSight(current);
	const { pressed, handlers } = useActions((at) => open({ kind: 'channel-menu', channel }, at));
	const quiet = channel.notify === 'none';
	const unread = channel.unread > 0;
	// In a channel only those hear of it who have it open, and there it stands below the messages
	const writing = channel.kind === 'direct' && channel.id in view.typing;
	return (
		<li>
			<button
				type="button"
				className="cw-item"
				ref={node}
				aria-current={current ? 'page' : undefined}
				data-quiet={quiet || undefined}
				data-pressed={pressed || undefined}
				data-unread={(unread && !quiet) || undefined}
				{...handlers}
				onClick={() => show(channel.id)}
			>
				<ChannelIcon channel={channel} />
				<span className="min-w-0 flex-1 truncate">{channel.kind === 'direct' ? channelTitle(channel) : channel.name}</span>
				{writing && (
					<span className="flex" role="img" aria-label={view.typing[channel.id].some((p) => p.voice) ? t`nimmt gerade auf` : t`tippt gerade`}>
						<Dots />
					</span>
				)}
				{quiet && <Icon name="bell-slash" className="h-3.5 w-3.5" label={t`Stumm`} />}
				{channel.mentions > 0 ? (
					<span className="cw-count" data-hot="" aria-label={plural(channel.mentions, { one: '# Erwähnung', other: '# Erwähnungen' })}>{`@ ${channel.mentions}`}</span>
				) : (
					unread && <span className="cw-count" data-hot={(channel.kind === 'direct' && !quiet) || undefined} aria-label={t`${channel.unread} ungelesen`}>{channel.unread > 99 ? '99+' : channel.unread}</span>
				)}
			</button>
			{channel.kind !== 'text' && <Talking channel={channel} view={view} />}
		</li>
	);
}

interface StopProps {
	label: string;
	/** Below the name in its hint */
	note?: string;
	current: boolean;
	unread: boolean;
	hot: number;
	/** Muted altogether */
	quiet?: boolean;
	/** Somebody talks there */
	talking?: boolean;
	/** For its way in and out */
	place?: RefCallback<HTMLElement>;
	onClick: () => void;
	onActions?: (at?: ReturnType<typeof menuAt>) => void;
	children: ReactNode;
}

/** A square in the bar at the left. `hot` stands in its corner, the mark at the edge says that something is new. */
function Stop({ label, note = '', current, unread, hot, quiet, talking, place, onClick, onActions, children }: StopProps) {
	const node = useInSight(current);
	const { pressed, handlers } = useActions((at) => onActions?.(at));
	const news = [hot > 0 ? t`${hot} für dich` : '', note || (unread && hot === 0 ? t`Neues` : '')].filter(Boolean);
	return (
		<li className="cw-stop" ref={place} data-unread={unread || undefined} data-current={current || undefined} data-quiet={quiet || undefined} data-pressed={pressed || undefined}>
			<button
				type="button"
				ref={node}
				data-tip={label}
				data-tip-note={note || undefined}
				data-tip-side="beside"
				aria-label={[label, ...news].join(', ')}
				aria-current={current ? 'true' : undefined}
				{...(onActions ? handlers : {})}
				onClick={onClick}
			>
				{children}
			</button>
			{talking && (
				<span className="cw-talks" aria-hidden="true">
					<Icon name="speaker-high" className="h-3 w-3" />
				</span>
			)}
			{hot > 0 && (
				<span className="cw-count" data-hot="" aria-hidden="true">
					{hot > 99 ? '99+' : hot}
				</span>
			)}
		</li>
	);
}

/** So many people who have written stand in the bar with their face, on a low screen fewer: the servers belong there too */
const MOST_WRITERS = 4;
const MOST_WRITERS_LOW = 2;
/** Between two squares, as in crew.css */
const STOP_GAP_PX = 8;

/** Who has written directly, one click away from wherever somebody is. They come in when they write and go once they are read. */
function Writers({ writers }: { writers: CrewChannel[] }) {
	const { show, open } = useCrew();
	const still = useReducedMotion();
	return (
		<Entries items={writers} keyOf={(channel) => channel.id} transition={still ? fade(80) : drawIn(260, STOP_GAP_PX)}>
			{(channel, place) => (
				<Stop
					label={channelTitle(channel)}
					note={plural(channel.unread, { one: '# neue Nachricht', other: '# neue Nachrichten' })}
					current={false}
					unread
					hot={channel.unread}
					place={place}
					onClick={() => show(channel.id)}
					onActions={(at) => open({ kind: 'channel-menu', channel }, at)}
				>
					<Face id={channel.peer_id ?? ''} name={channel.name} size={44} />
				</Stop>
			)}
		</Entries>
	);
}

/** Direct messages and all servers, always there: whatever is new somewhere shows here. */
function Servers({ view, place, onPlace }: { view: CrewView; place: string; onPlace: (place: string) => void }) {
	const { open } = useCrew();
	const list = useRef<HTMLUListElement>(null);
	const low = useMediaQuery('(height < 44rem)');
	const writers = writersOf(view.channels, low ? MOST_WRITERS_LOW : MOST_WRITERS);
	// Those with a face in the bar are not counted twice
	const home = badgeOf(view.channels.filter((c) => !writers.includes(c)), HOME);
	const asked = view.invitations.length + view.requests.length;
	return (
		<div className="cw-beyond-frame min-h-0 flex-1">
			<ul className="cw-rail" aria-label={t`Server`} ref={list}>
				<Stop label={t`Direktnachrichten`} note={asked > 0 ? plural(asked, { one: '# Anfrage', other: '# Anfragen' }) : ''} current={place === HOME} unread={home.unread} hot={home.hot + asked} onClick={() => onPlace(HOME)}>
					<span className="cw-server" data-plain="">
						<Icon name="chats-circle" className="h-6 w-6" />
					</span>
				</Stop>
				{view.status === 'ready' && <Writers writers={writers} />}
				<li className="cw-rail-line" aria-hidden="true" />
				{view.servers.map((server) => {
					const talkers = talkersIn(view.channels, view.voices, server.id);
					return (
						<Stop
							key={server.id}
							label={server.name}
							note={serverNote(view.channels, server.id, talkers)}
							current={place === server.id}
							quiet={isQuiet(view.channels, server.id)}
							talking={talkers.length > 0}
							{...badgeOf(view.channels, server.id)}
							onClick={() => onPlace(server.id)}
							onActions={(at) => open({ kind: 'server-menu', server }, at)}
						>
							<span className="cw-server" style={hueStyle(server.id)} aria-hidden="true">
								{serverInitials(server.name)}
							</span>
						</Stop>
					);
				})}
				<li className="cw-stop">
					<button type="button" data-tip={t`Server anlegen`} data-tip-side="beside" aria-label={t`Server anlegen`} onClick={() => open({ kind: 'create-server' })}>
						<span className="cw-server" data-new="">
							<Icon name="plus" className="h-5 w-5" />
						</span>
					</button>
				</li>
			</ul>
			<Beyond list={list} version={view.channels} short />
		</div>
	);
}

/** The part of a list that scrolls, with a word about what is new beyond its edges */
function Scroller({ view, children }: { view: CrewView; children: ReactNode }) {
	const list = useRef<HTMLDivElement>(null);
	return (
		<div className="cw-beyond-frame min-h-0 flex-1">
			<div className="cw-scroll px-2 pb-4" ref={list}>
				{children}
			</div>
			<Beyond list={list} version={view.channels} />
		</div>
	);
}

function Group({ title, channels, current, view }: { title: string; channels: readonly CrewChannel[]; current: string | null; view: CrewView }) {
	const id = useId();
	if (channels.length === 0) return null;
	return (
		<section className="pb-3" aria-labelledby={id}>
			<h2 className="cw-label px-2.5 pb-1 pt-2" id={id}>
				{title}
			</h2>
			<ul className="space-y-0.5">
				{channels.map((channel) => (
					<Channel key={channel.id} channel={channel} current={channel.id === current} view={view} />
				))}
			</ul>
		</section>
	);
}

const SEARCH_KEYS = typeof navigator !== 'undefined' && /Mac|iP/.test(navigator.platform) ? '⌘K' : t`Strg+K`;

const SearchButton = () => {
	const { open } = useCrew();
	return (
		<button type="button" className="cw-icon" aria-label={t`Suchen`} data-tip={t`Suchen (${SEARCH_KEYS})`} onClick={() => open({ kind: 'search' })}>
			<Icon name="magnifying-glass" />
		</button>
	);
};

function ServerList({ server, view, current }: { server: CrewServer; view: CrewView; current: string | null }) {
	const { open } = useCrew();
	const here = listed(view.channels, server.id);
	return (
		<>
			<div className="cw-list-head">
				<h1 className="min-w-0 flex-1">
					<button type="button" className="cw-server-name" onClick={() => open({ kind: 'server', server })}>
						<span className="truncate">{server.name}</span>
						<Icon name="caret-down" className="h-4 w-4" label={t`Mehr zum Server`} />
					</button>
				</h1>
				<SearchButton />
				{leads(server.role) && (
					<button type="button" className="cw-icon" aria-label={t`Kanal anlegen`} data-tip={t`Kanal anlegen`} onClick={() => open({ kind: 'create', server })}>
						<Icon name="plus" />
					</button>
				)}
			</div>
			<Scroller key={server.id} view={view}>
				<Group title={t`Kanäle`} channels={here.filter((c) => c.kind === 'text')} current={current} view={view} />
				<Group title={t`Sprachkanäle`} channels={here.filter((c) => c.kind === 'voice')} current={current} view={view} />
				{here.length === 0 && <p className="cw-note px-2.5 pt-3">{leads(server.role) ? t`Noch kein Kanal. Leg den ersten an.` : t`Hier gibt es noch keinen Kanal für dich.`}</p>}
				{leads(server.role) && server.member_count === 1 && (
					<div className="px-2.5 pt-2">
						<p className="cw-note">{t`Noch bist du hier allein.`}</p>
						<button type="button" className="cw-btn mt-3 w-full" data-kind="main" onClick={() => open({ kind: 'server-invite', server })}>
							<Icon name="user-plus" className="h-4 w-4" />
							{t`Leute einladen`}
						</button>
					</div>
				)}
			</Scroller>
		</>
	);
}

/** One switch for both directions: whoever does not show it does not see it either. */
function TypingSwitch({ on }: { on: boolean }) {
	const { session } = useCrew();
	const [shown, show] = useOptimistic(on);
	const [problem, save] = useActionState((_: string | null, next: boolean) => {
		show(next);
		return attempt(() => session.run((api) => api.setTyping(next)));
	}, null);
	return (
		<>
			<div className="cw-item cw-item-still mt-2">
				<Icon name="keyboard" className="h-4 w-4" />
				<span className="min-w-0 flex-1 text-left">
					<span className="block">{t`Zeigen, dass ich tippe`}</span>
					<span className="cw-label block font-normal">{t`Auch, dass ich aufnehme. Gilt in beide Richtungen`}</span>
				</span>
				<Switch on={shown} label={t`Zeigen, dass ich tippe`} onChange={(next) => press(() => save(next))} />
			</div>
			<Problem text={problem} />
		</>
	);
}

function HomeList({ view, current }: { view: CrewView; current: string | null }) {
	const { open } = useCrew();
	const directs = directsOf(view.channels, view.voices, current);
	return (
		<>
			<div className="cw-list-head">
				<h1 className="cw-server-name min-w-0 flex-1 truncate">{t`Nachrichten`}</h1>
				<SearchButton />
				<button type="button" className="cw-icon" aria-label={t`Direktnachricht schreiben`} data-tip={t`Direktnachricht schreiben`} onClick={() => open({ kind: 'new-direct' })}>
					<Icon name="plus" />
				</button>
			</div>
			<Scroller view={view}>
				<Invitations invitations={view.invitations} />
				{view.requests.map((request) => (
					<RequestCard key={request.id} request={request} />
				))}
				<Group title={t`Direktnachrichten`} channels={directs} current={current} view={view} />
				<Sent requests={view.sentRequests} />
				{view.status === 'ready' && directs.length + view.sentRequests.length === 0 && <p className="cw-note px-2.5 pt-3">{t`Noch keine Unterhaltung zu zweit. Mit dem Plus schreibst du jemandem.`}</p>}
				{view.status === 'ready' && view.servers.length === 0 && (
					<div className="px-2.5 pt-4">
						<p className="cw-note">{t`Du bist auf keinem Server. Leg einen für deine Leute an, oder öffne einen Einladungslink.`}</p>
						<button type="button" className="cw-btn mt-3 w-full" data-kind="main" onClick={() => open({ kind: 'create-server' })}>
							{t`Server anlegen`}
						</button>
					</div>
				)}
				{view.reports > 0 && (
					<button type="button" className="cw-item mt-2" onClick={() => open({ kind: 'my-reports' })}>
						<Icon name="flag" className="h-4 w-4" />
						<span className="min-w-0 flex-1 truncate">{t`Deine Meldungen`}</span>
						{view.reportNews > 0 && (
							<span className="cw-count" data-hot="">
								{t`${view.reportNews} neu`}
							</span>
						)}
					</button>
				)}
				{view.blocked.length > 0 && (
					<button type="button" className="cw-item mt-2" onClick={() => open({ kind: 'blocked' })}>
						<Icon name="prohibit" className="h-4 w-4" />
						<span className="min-w-0 flex-1 truncate">{t`Blockierte Personen`}</span>
						<span className="cw-count">{view.blocked.length}</span>
					</button>
				)}
				{view.status === 'ready' && (
					<button type="button" className="cw-item mt-2" onClick={() => open({ kind: 'filter' })}>
						<Icon name="eye-slash" className="h-4 w-4" />
						<span className="min-w-0 flex-1 text-left">
							<span className="block">{t`Filter`}</span>
							<span className="cw-label block font-normal">{filterLine(view.filter)}</span>
						</span>
					</button>
				)}
				{view.status === 'ready' && <TypingSwitch on={view.showsTyping} />}
				<KeysEntry />
			</Scroller>
		</>
	);
}

interface SidebarProps {
	view: CrewView;
	/** Server whose channels are listed, or HOME */
	place: string;
	onPlace: (place: string) => void;
	managing: boolean;
	/** Settings stand in place of the chat, no channel is open to the eye */
	away: boolean;
	onManage: () => void;
}

export function Sidebar({ view, place, onPlace, managing, away, onManage }: SidebarProps) {
	const { me, open } = useCrew();
	const { way } = usePushDevice();
	const pushOff = way === 'off' || way === 'blocked' || way === 'install';
	const current = away ? null : view.openId;
	const server = view.servers.find((s) => s.id === place);
	return (
		<nav className="cw-pane cw-side" aria-label={t`Server und Kanäle`}>
			<div className="flex min-h-0 flex-1">
				<div className="cw-spine">
					{/* On one line with the names of the server and the channel next to it */}
					<PageLink href="/" className="cw-home">
						<Icon name="caret-left" />
						Fulmio
					</PageLink>
					<Servers view={view} place={place} onPlace={onPlace} />
				</div>
				<div className="flex min-w-0 flex-1 flex-col">{server ? <ServerList server={server} view={view} current={current} /> : <HomeList view={view} current={current} />}</div>
			</div>
			<CallBar view={view} />
			<div className="cw-me">
				<Face id={me.id} name={me.name} size={32} />
				<span className="min-w-0 flex-1 truncate pl-1 text-sm font-semibold">{me.name}</span>
				{pushOff && (
					<button type="button" className="cw-icon" aria-label={t`Meldungen sind auf diesem Gerät aus`} data-tip={t`Meldungen sind hier aus`} onClick={() => open({ kind: 'push' })}>
						<Icon name="bell-slash" />
					</button>
				)}
				{view.images && (
					<button type="button" className="cw-icon" aria-label={t`Mein Speicher`} data-tip={t`Mein Speicher`} onClick={() => open({ kind: 'storage' })}>
						<Icon name="hard-drives" />
					</button>
				)}
				{view.me && !view.me.superadmin && view.agentsPerUser > 0 && (
					<button type="button" className="cw-icon" aria-label={t`Deine Agenten`} data-tip={t`Deine Agenten`} onClick={() => open({ kind: 'own-agents' })}>
						<Icon name="robot" />
					</button>
				)}
				{view.me?.superadmin && (
					<button
						type="button"
						className="cw-icon relative"
						aria-label={view.openReports > 0 ? plural(view.openReports, { one: 'Verwaltung, eine offene Meldung', other: 'Verwaltung, # offene Meldungen' }) : t`Verwaltung`}
						data-tip={view.openReports > 0 ? t`Offene Meldungen` : t`Meldungen, Agenten, Modelle, Limits und Kosten`}
						aria-pressed={managing}
						onClick={onManage}
					>
						<Icon name="gear-six" />
						{view.openReports > 0 && (
							<span className="cw-count absolute -right-0.5 top-0" data-hot="" aria-hidden="true">
								{view.openReports}
							</span>
						)}
					</button>
				)}
			</div>
		</nav>
	);
}
