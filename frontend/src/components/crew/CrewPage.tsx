import { plural, t } from '@lingui/core/macro';
import { useActionState, useEffect, useEffectEvent, useLayoutEffect, useRef, useState, useSyncExternalStore } from 'react';
import { currentUser } from '$lib/authService';
import { crewHost } from '$lib/crew/host';
import type { CrewView } from '$lib/crew/session';
import { directsOf } from '$lib/crew/directs';
import { expiresAt } from '$lib/crew/keep';
import { agentsAt } from '$lib/crew/notes';
import { badgeOf, entrance, HOME, lastIn, lastServer, listed, neighbour, partingText, placeOf, rememberChannel } from '$lib/crew/servers';
import { placeFrom, tabOf, YOU } from '$lib/crew/tabs';
import { showsPictures } from '$lib/crew/tiles';
import type { CrewChannel, CrewMessage, CrewReply, CrewServer } from '$lib/crew/types';
import { holdUpdate } from '$lib/pwa/appUpdate';
import { useReducedMotion } from '$lib/react/reducedMotion';
import { slide, usePresence } from '$lib/react/transitions';
import { useBackClose } from '$lib/react/useBackClose';
import { useMediaQuery } from '$lib/react/useMediaQuery';
import { useStore } from '$lib/react/useStore';
import { coversPictures } from '$lib/crew/filter';
import { useStoredChoice } from '$lib/react/useStoredChoice';
import { resolvedDark } from '$lib/stores/theme';
import { keyboardInset } from '$lib/ui/keyboardInset';
import { toast } from '$lib/ui/toast';
import { Icon } from '../ui/Icon';
import { RunningTime } from '../ui/RunningTime';
import { ChannelActions, MessageActions, PersonActions, ServerActions } from './ActionMenus';
import { Admin, adminTab } from './Admin';
import { AddAgent, AgentSetup, Jobs } from './AgentSheets';
import { ChannelDetails, Confirm, CreateChannel, Notify, PushSheet } from './ChannelSheets';
import { Composer, writeInto } from './Composer';
import { FinishAi, type Returned } from './ConnectAi';
import { ConnectionSheet } from './Connection';
import { DirectDetails, NewDirect } from './DirectSheets';
import { CrewContext, useCall, useCrew, type CrewActions, type ConsentSheet, type Sheet, type StoredSheet } from './context';
import './crew.css';
import { Face } from './Face';
import { FileSheet, GoesOn } from './Files';
import { KeysSheet, SafetyNumber } from './Keys';
import { ChannelMedia, MediaSheet, ServerMedia } from './Media';
import { CrewMenu, menuAt, useLast, type MenuPoint } from './Menu';
import { LogSkeleton, MessageList } from './MessageList';
import { Memory, Skills } from './NoteSheets';
import { LargeImage, Search } from './OtherSheets';
import { OwnAgents } from './OwnAgents';
import { attempt, ChannelIcon, channelTitle, CrewSheet, press, Problem } from './parts';
import { People } from './People';
import { PushOffer } from './PushOffer';
import { NowPlaying } from './Recordings';
import { AiConsent, AiOffer, useAiOffer } from './AiConsent';
import { FilterSheet, ServerFilter } from './Filter';
import { MyReports, ReportSheet } from './Reports';
import { BlockedPeople } from './Requests';
import { AcceptInvite, AddPeople, CreateServer, ServerInvite, ServerMembers, ServerMemberSheet, ServerMenu, ServerNotify } from './ServerSheets';
import { isShut, KeysOffer, SecrecyLine, secrecyNote, ShutPanel, useKeysOffer, useSecrecy } from './Secrecy';
import { ServerAiPage, serverAiTab } from './ServerAi';
import { Sidebar } from './Sidebar';
import { ChannelFiles, LeftBehind, MyStorage, StoredActions } from './Storage';
import { Tips } from './Tips';
import { CallBar, Ringing, VoiceStage } from './Voice';
import { YouSheet } from './You';

const LAST_CHANNEL = 'crew_last_channel';

function lastChannel(): string | null {
	try {
		return localStorage.getItem(LAST_CHANNEL);
	} catch {
		return null;
	}
}

/** Actions that open at the mouse, when they were asked for with one */
const MENUS: readonly Sheet['kind'][] = ['message', 'person', 'channel-menu', 'server-menu'];

/** Whether the keys already belong to a field */
function isWriting(): boolean {
	const node = document.activeElement;
	return node instanceof HTMLInputElement || node instanceof HTMLTextAreaElement || node instanceof HTMLSelectElement;
}

/** Browser bar and the edge behind the page when somebody pulls beyond it */
function usePageColor(dark: boolean) {
	useLayoutEffect(() => {
		const html = document.documentElement;
		const meta = document.querySelector<HTMLMetaElement>('meta[name="theme-color"]');
		const before = { color: html.style.backgroundColor, overscroll: html.style.overscrollBehavior, overflow: html.style.overflow, meta: meta?.content };
		const color = dark ? '#0e1115' : '#eceff3';
		html.style.backgroundColor = color;
		// Shows below the page for a moment before the keyboard is there, see .cw-lift
		html.style.setProperty('--chrome-page-bg', color);
		html.style.overscrollBehavior = 'none';
		// Nothing to scroll behind it, otherwise iOS moves the page when the keyboard opens
		html.style.overflow = 'hidden';
		if (meta) meta.content = color;
		window.scrollTo(0, 0);
		return () => {
			html.style.backgroundColor = before.color;
			html.style.overscrollBehavior = before.overscroll;
			html.style.overflow = before.overflow;
			html.style.removeProperty('--chrome-page-bg');
			if (meta && before.meta !== undefined) meta.content = before.meta;
		};
	}, [dark]);
}

interface Props {
	/** Channel in the address */
	channelId: string | null;
	inviteCode: string | null;
	/** A push message about an invitation leads here */
	toInvitations: boolean;
	/** … or about what came of a report */
	toReports: boolean;
	/** Page of the settings the superadmin has open */
	managing: string | null;
	/** Server whose owner has its AI settings open, and which page of them */
	aiServer: string | null;
	aiTab: string | null;
	/** Comes back from OpenRouter */
	returned: Returned | null;
	onShow: (query: string) => void;
}

export function CrewPage({ channelId, inviteCode, toInvitations, toReports, managing, aiServer, aiTab, returned, onShow }: Props) {
	const user = useStore(currentUser);
	const [crew] = useState(crewHost.take);
	const { session, call, talk, wish, tape, player, keyring, sealer } = crew;
	const view = useSyncExternalStore(session.subscribe, session.getView);
	const [sheet, setSheet] = useState<Sheet | null>(toReports ? { kind: 'my-reports' } : null);
	/** Where the menu stands, without one the actions come in a sheet */
	const [at, setAt] = useState<MenuPoint | null>(null);
	const [over, setOver] = useState<StoredSheet | ConsentSheet | null>(null);
	/** What the next message answers or changes. Only counts in the channel it was chosen in. */
	const [target, setTarget] = useState<{ channel: string | null; reply?: CrewReply; editing?: CrewMessage } | null>(null);
	const [inviteDone, setInviteDone] = useState(false);
	const [returnDone, setReturnDone] = useState(false);
	/** Server chosen at the left. Holds until another channel opens, from then on it is that of the channel. */
	const [picked, setPicked] = useState<{ place: string; from: string | null } | null>(toInvitations ? { place: HOME, from: null } : toReports ? { place: YOU, from: null } : aiServer ? { place: aiServer, from: null } : null);
	// eslint-disable-next-line lingui/no-unlocalized-strings -- stored like this on the devices
	const [people, setPeople] = useStoredChoice('crew_people', ['offen', 'zu']);
	/** With less room the people lie over the chat, and only until somebody has seen enough (crew.css) */
	const roomy = useMediaQuery('(width >= 64rem)');
	const [peeking, setPeeking] = useState(false);
	const panes = useRef<HTMLDivElement>(null);
	const chat = useRef<HTMLDivElement>(null);
	const shade = useRef<HTMLDivElement>(null);
	/** The pane a phone shows */
	const [facing, setFacing] = useState<'channels' | 'chat' | 'people'>('chat');
	usePageColor(useStore(resolvedDark));

	// A conversation goes on when the page is gone
	useEffect(() => {
		crewHost.enter(crew);
		return crewHost.leave;
	}, [crew]);

	// A message somebody is writing or that waits for a connection would be lost
	const recording = useSyncExternalStore(tape.subscribe, () => tape.getView().state !== 'idle');
	const holds = view.pending.length > 0 || recording;
	useEffect(() => (holds ? holdUpdate() : undefined), [holds]);

	const callProblem = useSyncExternalStore(call.subscribe, () => call.getView().problem);
	useEffect(() => {
		if (!callProblem) return;
		toast.error(callProblem, 7000);
		call.forgetProblem();
	}, [callProblem, call]);

	/** Phones: brings a pane onto the screen. On large screens all of them are there. */
	function pane(which: 'channels' | 'chat' | 'people', smooth = true) {
		const node = panes.current;
		if (!node) return;
		const left = which === 'channels' ? 0 : which === 'people' ? node.scrollWidth : (chat.current?.offsetLeft ?? 0);
		node.scrollTo({ left, behavior: smooth ? 'smooth' : 'auto' });
	}

	/** Phones: follows the finger from pane to pane. */
	function onPan() {
		const node = panes.current;
		if (!swiped || !node || !chat.current) return;
		const middle = chat.current.offsetLeft;
		const off = node.scrollLeft - middle;
		const way = off < 0 ? middle : node.scrollWidth - node.clientWidth - middle;
		// Panes end on fractions of a pixel
		const away = way > 0 && Math.abs(off) > 1 ? Math.min(1, Math.abs(off) / (way - 1)) : 0;
		if (shade.current) shade.current.style.opacity = String(away);
		const next = away < 0.5 ? 'chat' : off < 0 ? 'channels' : 'people';
		if (next === facing) return;
		setFacing(next);
		// The keyboard belongs to the chat, next to it it only covers the lists
		if (next !== 'chat' && document.activeElement instanceof HTMLElement && chat.current.contains(document.activeElement)) document.activeElement.blur();
	}

	useEffect(() => {
		if (!peeking) return;
		const onKey = (event: KeyboardEvent) => {
			// A sheet that lies above closes first
			if (event.key === 'Escape' && !document.querySelector('[role="dialog"]')) setPeeking(false);
		};
		document.addEventListener('keydown', onKey);
		return () => document.removeEventListener('keydown', onKey);
	}, [peeking]);

	function show(id: string) {
		setTarget(null);
		setPeeking(false);
		void session.open(id);
		onShow(`?c=${id}`);
		pane('chat');
	}

	async function goTo(id: string, messageId: number) {
		setOver(null);
		setSheet(null);
		show(id);
		await session.open(id);
		if (!(await session.jumpTo(messageId))) toast.error(t`Die Nachricht ist nicht mehr da.`, 4500);
	}

	/** The open channel is put away: it must not come back by itself with the next start */
	function shut() {
		try {
			localStorage.removeItem(LAST_CHANNEL);
		} catch {}
		session.close();
		onShow('');
		pane('channels');
	}

	/** A page of settings stands in place of the chat */
	const settings = managing !== null || aiServer !== null;
	// The address decides at the beginning and when a push message opens another channel
	const wanted = channelId ?? (inviteCode || toInvitations || settings || returned ? null : lastChannel());
	const follow = useEffectEvent((id: string) => {
		// It came from show(), the chat is on its way in already and must not jump
		if (view.openId === id) return;
		void session.open(id);
		pane('chat', false);
	});
	useEffect(() => {
		if (wanted) follow(wanted);
	}, [wanted]);

	const { openId } = view;
	const swiped = useMediaQuery('(width < 48rem)');
	useBackClose(swiped && facing !== 'channels' && !!openId && !settings, () => pane(facing === 'people' ? 'chat' : 'channels'));
	const channel = view.channels.find((c) => c.id === openId);
	const home = channel && placeOf(channel);
	useEffect(() => {
		// One that does not exist (any more) would come up again with every start
		if (!openId || !home) return;
		try {
			localStorage.setItem(LAST_CHANNEL, openId);
		} catch {}
		rememberChannel(home, openId);
	}, [openId, home]);

	const place = placeFrom({ picked: picked?.from === openId ? picked.place : undefined, home, servers: view.servers, tabs: swiped });
	/** Where the tab for servers goes back to */
	const [visited, setVisited] = useState(lastServer);
	if (tabOf(place) === 'servers' && place !== visited) setVisited(place);

	/** With the list next to the chat the channel changes too, on a phone somebody first looks what there is. */
	function enter(to: string) {
		setPicked({ place: to, from: openId });
		const channel = matchMedia('(width >= 48rem)').matches && to !== place ? entrance(view.channels, to, lastIn(to)) : null;
		if (channel && channel !== openId) show(channel);
	}

	const actions: CrewActions = {
		session,
		call,
		talk,
		wish,
		tape,
		player,
		keyring,
		sealer,
		me: { id: user?.id ?? '', name: user?.username ?? '' },
		blocked: new Map(view.blocked.map((p) => [p.user_id, p.username])),
		filter: view.filter,
		agreed: view.aiAgreed,
		covered: new Set(view.channels.filter((c) => coversPictures(view.filter, c)).map((c) => c.id)),
		show,
		open: (next, point) => {
			if (next.kind === 'stored' || next.kind === 'ai-consent') return setOver(next);
			setAt((MENUS.includes(next.kind) && point) || null);
			setSheet(next);
		},
		goTo,
		writeTo: async (username) => {
			const { id } = await session.run((api) => api.openDirect(username));
			if (id) show(id);
			else setSheet({ kind: 'new-direct', name: username });
		},
		showAi: (serverId) => {
			setSheet(null);
			setPicked({ place: serverId, from: openId });
			onShow(`?ki=${serverId}`);
			pane('chat');
		},
		reply: (reply) => setTarget({ channel: openId, reply }),
		edit: (editing) => setTarget({ channel: openId, editing }),
		mention: (name) => {
			pane('chat');
			writeInto(`@${name}`);
		},
		complain: (problem) => void toast.error(problem, 4500)
	};

	function manage() {
		setSheet(null);
		onShow(`?verwaltung=${view.openReports > 0 ? 'meldungen' : 'agenten'}`);
		pane('chat');
	}

	const page = view.me?.superadmin ? adminTab(managing) : null;
	const ai = view.servers.find((s) => s.id === aiServer && s.role === 'owner');
	const inSettings = !!page || !!ai;
	// Before anything is painted the chat is on screen, not the channels for a moment. The same after turning the phone:
	// side by side while it is held sideways, upright again they would begin at the channels.
	const turned = useEffectEvent(() => {
		if (!swiped) return;
		if (openId || settings || wanted) pane('chat', false);
		// Nothing has moved yet that would say which pane is on screen
		onPan();
	});
	useLayoutEffect(() => turned(), [swiped]);

	// Through the channels with Alt and the arrows, with Shift only to where something is new, with ⌘ or Ctrl through the servers. Letters go into the message.
	const onKey = useEffectEvent((event: KeyboardEvent) => {
		if (event.defaultPrevented || event.isComposing || document.querySelector('[role="dialog"], [role="menu"]')) return;
		const command = event.metaKey || event.ctrlKey;
		if (command && !event.altKey && !event.shiftKey && event.key.toLowerCase() === 'k') {
			event.preventDefault();
			setSheet({ kind: 'search' });
		} else if (event.altKey && command && (event.key === 'ArrowUp' || event.key === 'ArrowDown')) {
			event.preventDefault();
			const places = [HOME, ...view.servers.map((s) => s.id)];
			enter(places[(places.indexOf(place) + (event.key === 'ArrowUp' ? -1 : 1) + places.length) % places.length]);
		} else if (event.altKey && !command && (event.key === 'ArrowUp' || event.key === 'ArrowDown')) {
			event.preventDefault();
			const list = place === HOME ? directsOf(view.channels, view.voices, openId) : listed(view.channels, place);
			const next = neighbour(list, openId, event.key === 'ArrowUp' ? -1 : 1, event.shiftKey);
			if (next) show(next);
		} else if (!command && !event.altKey && event.key.length === 1 && event.key !== ' ' && !isWriting()) {
			chat.current?.querySelector<HTMLTextAreaElement>('.cw-field textarea')?.focus({ preventScroll: true });
		}
	});
	useEffect(() => {
		const listen = (event: KeyboardEvent) => onKey(event);
		document.addEventListener('keydown', listen);
		return () => document.removeEventListener('keydown', listen);
	}, []);

	const elsewhere = [HOME, ...view.servers.map((s) => s.id)].reduce((sum, id) => sum + badgeOf(view.channels.filter((c) => c.id !== openId), id).hot, view.invitations.length + view.requests.length);
	const current = target?.channel === openId ? target : null;
	const peopleShown = roomy ? people === 'offen' : peeking;
	/** Between two people nobody needs a list of who is there. What it leads to stands behind the name. */
	const pair = channel?.kind === 'direct' && !inSettings;
	return (
		<CrewContext value={actions}>
			<div className="cw-root" ref={keyboardInset} inert={(!!sheet && !at) || !!over || (!!inviteCode && !inviteDone) || (!!returned && !returnDone)}>
				<div className="cw-panes" ref={panes} onScroll={onPan} data-people={(peopleShown && !!openId && !inSettings && !pair) || undefined} data-pair={pair || undefined}>
					<Sidebar
						view={view}
						place={place}
						lastServer={visited}
						tabs={swiped}
						onPlace={enter}
						managing={!!page}
						away={inSettings}
						onManage={manage}
					/>
					<main className="cw-pane cw-chat" ref={chat}>
						{!inSettings && <Ringing view={view} />}
						<NowPlaying />
						{page ? (
							<Admin tab={page} waiting={view.openReports} back={<BackToChannels news={elsewhere} onClick={() => pane('channels')} />} onTab={(next) => onShow(`?verwaltung=${next}`)} />
						) : ai ? (
							<ServerAiPage key={ai.id} server={ai} tab={serverAiTab(aiTab)} back={<BackToChannels news={elsewhere} onClick={() => pane('channels')} />} onTab={(next) => onShow(`?ki=${ai.id}&bereich=${next}`)} />
						) : (
							<Chat
								view={view}
								channel={channel}
								reply={current?.reply ?? null}
								editing={current?.editing ?? null}
								marked={sheet?.kind === 'message' ? sheet.message.id : (current?.reply?.id ?? current?.editing?.id ?? null)}
								elsewhere={elsewhere}
								onDone={() => setTarget(null)}
								onChannels={() => pane('channels')}
								onPeople={() => {
									if (matchMedia('(width < 48rem)').matches) pane('people');
									// eslint-disable-next-line lingui/no-unlocalized-strings -- see above
		else if (roomy) setPeople(people === 'offen' ? 'zu' : 'offen');
									else setPeeking(!peeking);
								}}
								peopleShown={peopleShown}
							/>
						)}
						<div className="cw-shade" aria-hidden="true" ref={shade} />
						{swiped && facing !== 'chat' && <button type="button" className="cw-return" aria-label={t`Zurück zum Chat`} onClick={() => pane('chat')} />}
					</main>
					{peeking && !inSettings && !pair && <button type="button" className="cw-scrim" aria-label={t`Mitglieder schließen`} onClick={() => setPeeking(false)} />}
					{!pair && <People view={view} channel={channel} />}
				</div>
			</div>
			{/* Escape reaches both, only the upper one may close */}
			<Sheets view={view} sheet={sheet} at={at} onClose={() => !over && setSheet(null)} onShut={shut} onManage={manage} />
			<CrewSheet open={!!over} size={over?.kind === 'stored' && !over.file.name ? 'lg' : 'md'} onClose={() => setOver(null)}>
				{over?.kind === 'stored' && <Stored key={over.file.id} view={view} sheet={over} onClose={() => setOver(null)} />}
				{over?.kind === 'ai-consent' && <AiConsent sheet={over} onClose={() => setOver(null)} />}
			</CrewSheet>
			<CrewSheet open={!!inviteCode && !inviteDone} onClose={() => setInviteDone(true)}>
				{inviteCode && (
					<AcceptInvite
						code={inviteCode}
						onDone={(id) => {
							setInviteDone(true);
							if (id) show(id);
							else onShow('');
						}}
					/>
				)}
			</CrewSheet>
			<CrewSheet open={!!returned && !returnDone} onClose={() => setReturnDone(true)}>
				{returned && (
					<FinishAi
						{...returned}
						onDone={(id) => {
							setReturnDone(true);
							if (id) actions.showAi(id);
							else onShow('');
						}}
					/>
				)}
			</CrewSheet>
			<Tips />
		</CrewContext>
	);
}

/** Only on phones, where the list of channels is a pane of its own */
function BackToChannels({ news, pair = false, onClick }: { news: number; pair?: boolean; onClick: () => void }) {
	const label = pair ? (news > 0 ? t`Chats, ${news} für dich` : t`Chats`) : news > 0 ? t`Kanäle, ${news} für dich` : t`Kanäle`;
	return (
		<button type="button" className="cw-icon cw-only-touch" aria-label={label} onClick={onClick}>
			<Icon name="caret-left" />
			{news > 0 && (
				<span className="cw-count" data-hot="" aria-hidden="true">
					{news > 99 ? '99+' : news}
				</span>
			)}
		</button>
	);
}

interface ChatProps {
	view: CrewView;
	channel: CrewChannel | undefined;
	reply: CrewReply | null;
	editing: CrewMessage | null;
	/** The message that is meant right now, it stands out */
	marked: number | null;
	/** What waits for this account in other channels */
	elsewhere: number;
	onDone: () => void;
	onChannels: () => void;
	onPeople: () => void;
	peopleShown: boolean;
}

function Chat({ view, channel, reply, editing, marked, elsewhere, onDone, onChannels, onPeople, peopleShown }: ChatProps) {
	const { session, call, me, blocked, agreed, open, edit, show, complain } = useCrew();
	const noAi = useAiOffer(view.channelAgents.length);
	const { openId, log } = view;
	const lonely = view.servers.length === 0 && view.channels.length === 0;
	const { channel: talking, people } = useCall();
	/** Whether the pictures have the messages' place too, once somebody has chosen it in this channel */
	const [size, setSize] = useState<{ channel: string; big: boolean } | null>(null);
	// On a phone turned on its side there is no room for both
	const flat = useMediaQuery('(height < 30rem)');
	const [wrote, setWrote] = useState(false);
	const big = talking === openId && showsPictures(people) && (size?.channel === openId ? size.big : flat);
	const direct = channel?.kind === 'direct';
	const secrecy = useSecrecy(channel);
	const offersKeys = useKeysOffer(secrecy);
	/** Nobody is left to read it */
	const left = direct && !channel.peer_id;
	const shutOut = direct && !!channel.peer_id && blocked.has(channel.peer_id);
	const writes = !!channel && !left && !shutOut;
	const since = openId ? view.since[openId] : undefined;
	/** How long the conversation here has been going on, next to the name */
	const lasts = since !== undefined && (
		<span className="cw-lasts" data-tip={t`So lange läuft das Gespräch schon`}>
			<Icon name="phone" className="h-3.5 w-3.5" label={t`Im Gespräch`} />
			<RunningTime since={since} />
		</span>
	);
	const inCall = talking === openId || (!!openId && (view.voices[openId]?.length ?? 0) > 0);

	const back = <BackToChannels news={elsewhere} pair={direct} onClick={onChannels} />;
	/** Agents here, and whether they get to read what this account writes */
	const reading = view.channelAgents.map((own) => view.agents.find((a) => a.id === own.agent_id)?.name).filter(Boolean);

	const names = reading.join(', ');
	const readers = agreed ? plural(reading.length, { one: `${names} liest mit`, other: `${names} lesen mit` }) : plural(reading.length, { one: `${names} ist dabei`, other: `${names} sind dabei` });

	if (!openId || !channel) {
		const lost = !!openId && view.status === 'ready';
		return (
			<>
				<div className="cw-head pl-1">{back}</div>
				<div className="grid flex-1 place-items-center p-8 text-center">
					<div className="max-w-xs">
						{view.status === 'failed' ? (
							<>
								<Problem text={view.problem} />
								<button type="button" className="cw-btn mt-4" data-kind="plain" onClick={() => void session.retryStart()}>
									{t`Nochmal versuchen`}
								</button>
							</>
						) : view.status === 'loading' ? (
							<p className="cw-note" role="status">
								{t`Crew wird geladen…`}
							</p>
						) : (
							<>
								<p className="text-lg font-bold">{lost ? t`Diesen Kanal gibt es für dich nicht (mehr)` : lonely ? t`Hier ist noch Platz` : t`Wähl einen Kanal`}</p>
								<p className="cw-note mt-1">
									{lonely ? t`Leg einen Server an und lade ein, wen du dabeihaben willst.` : t`Chats und Server stehen links, am Handy wischst du dorthin.`}
								</p>
								{lonely && (
									<button type="button" className="cw-btn mt-4" data-kind="main" onClick={() => open({ kind: 'create-server' })}>
										{t`Server anlegen`}
									</button>
								)}
							</>
						)}
					</div>
				</div>
			</>
		);
	}

	function editLast() {
		const own = log?.blocks.flatMap((b) => b.messages).findLast((m) => m.author_id === me.id && m.author_kind === 'user' && m.body);
		if (own) edit(own);
	}

	return (
		<div className="flex min-h-0 flex-1 flex-col">
			<header className="cw-head cw-chat-head">
				{back}
				{direct ? (
					<button type="button" className="cw-title flex items-center gap-2.5" onClick={() => open({ kind: 'details', channel })}>
						{channel.peer_id && <Face id={channel.peer_id} name={channel.name} size={38} />}
						<span className="min-w-0">
							<span className="flex items-center gap-1.5 font-bold">
								<span className="truncate">{channelTitle(channel)}</span>
								{channel.notify === 'none' && <Icon name="bell-slash" className="h-3.5 w-3.5 shrink-0" label={t`Stumm`} />}
								{lasts}
							</span>
							<SecrecyLine state={secrecy} />
						</span>
					</button>
				) : (
					<button type="button" className="cw-title" onClick={() => open({ kind: 'details', channel })}>
						<span className="flex items-center gap-1.5 font-bold">
							<ChannelIcon channel={channel} />
							<span className="truncate">{channel.name}</span>
							{lasts}
						</span>
						{reading.length > 0 ? (
							<span className="cw-label flex items-center gap-1 font-normal">
								<Icon name="robot" className="h-3.5 w-3.5" />
								<span className="truncate">{[readers, channel.topic].filter(Boolean).join(' · ')}</span>
							</span>
						) : (
							<span className="cw-label block truncate font-normal">{[channel.server_name, channel.topic].filter(Boolean).join(' · ')}</span>
						)}
					</button>
				)}
				{writes && direct && !inCall && (
					<button type="button" className="cw-icon" aria-label={t`${channelTitle(channel)} anrufen`} data-tip={t`Anrufen`} onClick={() => void call.join(channel.id)}>
						<Icon name="phone" />
					</button>
				)}
				{writes && !direct && (
					<button type="button" className="cw-icon" aria-label={t`Benachrichtigungen`} data-tip={t`Benachrichtigungen`} onClick={() => open({ kind: 'notify', channel })}>
						<Icon name={channel.notify === 'none' ? 'bell-slash' : 'bell'} />
					</button>
				)}
				{direct ? (
					<button type="button" className="cw-icon" aria-label={t`Mehr`} data-tip={t`Mehr`} onClick={(event) => open({ kind: 'channel-menu', channel }, menuAt(event))}>
						<Icon name="dots-three" />
					</button>
				) : (
					<button type="button" className="cw-icon" aria-label={t`Mitglieder`} data-tip={peopleShown ? t`Mitglieder ausblenden` : t`Mitglieder zeigen`} aria-pressed={peopleShown} onClick={onPeople}>
						<Icon name="users-three" />
					</button>
				)}
			</header>
			<Connection view={view} />
			{talking && talking !== openId && <CallBar view={view} touchOnly />}
			{(channel.kind === 'voice' || (writes && direct && inCall)) && <VoiceStage view={view} channel={channel} big={big} onBig={(on) => setSize({ channel: channel.id, big: on })} />}
			{big ? null : log ? (
				// Not the bare id: the field below stands next to it and has that one
				<MessageList key={`log-${openId}`} view={view} readOnly={!writes} marked={marked} note={secrecyNote(channel, secrecy)} />
			) : view.logProblem ? (
				<div className="grid flex-1 place-items-center p-8">
					<Problem text={view.logProblem} />
				</div>
			) : (
				<LogSkeleton pair={direct} />
			)}
			{!big && writes && !isShut(secrecy) && (noAi ? <AiOffer onGone={noAi} /> : offersKeys ? <KeysOffer {...offersKeys} /> : <PushOffer wrote={wrote} />)}
			{big ? null : writes && isShut(secrecy) ? (
				<ShutPanel channel={channel} state={secrecy} />
			) : writes ? (
				<Composer
					key={editing ? `edit-${editing.id}` : openId}
					channelId={openId}
					channelName={channelTitle(channel)}
					members={view.members}
					agents={direct ? [] : agentsAt(view.agents, channel.server_id, view.serverAi)}
					channelAgents={view.channelAgents}
					runs={view.runs}
					canAttach={view.images}
					takes={view.takes[openId]}
					reply={reply}
					editing={editing}
					onSent={() => setWrote(true)}
					onDone={onDone}
					onEditLast={editLast}
				/>
			) : (
				<div className="flex flex-wrap items-center gap-3 border-t px-4 pt-3" style={{ borderColor: 'var(--cw-line)', paddingBottom: 'calc(0.75rem + env(safe-area-inset-bottom))' }}>
					<p className="cw-note min-w-[12rem] flex-1">
						{left
							? t`Dieses Konto gibt es nicht mehr. Der Verlauf bleibt dir erhalten.`
							: t`Du hast ${channelTitle(channel)} blockiert. Solange kommt hier nichts an, von keinem von euch.`}
					</p>
					{shutOut && <Unblock user={channel.peer_id!} />}
				</div>
			)}
		</div>
	);
}

function Unblock({ user }: { user: string }) {
	const { session } = useCrew();
	const [problem, run, busy] = useActionState(() => attempt(() => session.run((api) => api.unblock(user))), null);
	return (
		<>
			<button type="button" className="cw-btn" data-kind="plain" disabled={busy} onClick={() => press(run)}>
				{t`Blockierung aufheben`}
			</button>
			<Problem text={problem} />
		</>
	);
}

/** Only after a moment: a short gap between two connections is nobody's business. */
function Connection({ view }: { view: CrewView }) {
	const [late, setLate] = useState(false);
	const broken = view.live !== 'on';
	useEffect(() => {
		if (!broken) return;
		const timer = setTimeout(() => setLate(true), 2500);
		return () => {
			clearTimeout(timer);
			setLate(false);
		};
	}, [broken]);
	const [mounted, line] = usePresence(broken && late, slide(useReducedMotion() ? 0 : 180));
	if (!mounted) return null;
	return (
		<p className="border-b px-4 py-1.5 text-center text-sm" style={{ borderColor: 'var(--cw-line)', background: 'var(--cw-raise)', color: 'var(--cw-dim)' }} role="status" ref={line}>
			{!broken ? t`Wieder verbunden` : view.live === 'off' ? t`Keine Verbindung. Was du schreibst, geht später raus.` : t`Verbindung wird aufgebaut…`}
		</p>
	);
}

function Stored({ view, sheet: { file, waits, onGone }, onClose }: { view: CrewView; sheet: StoredSheet; onClose: () => void }) {
	const channel = view.channels.find((c) => c.id === file.channel_id);
	const actions = <StoredActions file={file} channel={channel} onGone={onGone} onClose={onClose} />;
	if (!file.readable || file.lock) return <LeftBehind file={file}>{actions}</LeftBehind>;
	if (file.name) return (
		<FileSheet file={file} waits={waits}>
			{actions}
		</FileSheet>
	);
	return (
		<LargeImage channelId={file.channel_id} image={file}>
			{actions}
		</LargeImage>
	);
}

/** Nobody pays for the server of somebody else */
const keyGoes = (server: CrewServer) => (server.role === 'owner' && server.ai_owner ? t`Dein OpenRouter-Schlüssel wird dabei gelöscht, die Agenten laufen dann wieder über die KI des Betreibers.` : '');

function Sheets({ view, sheet, at, onClose, onShut, onManage }: { view: CrewView; sheet: Sheet | null; at: MenuPoint | null; onClose: () => void; onShut: () => void; onManage: () => void }) {
	const { session, me } = useCrew();
	const spot = useLast(at);
	/** The newest state of the channel, it may have changed while the sheet was open */
	const fresh = (channel: CrewChannel) => view.channels.find((c) => c.id === channel.id) ?? channel;
	const freshServer = (server: CrewServer) => view.servers.find((s) => s.id === server.id) ?? server;
	const until = (channelId: string, sent: string) => expiresAt(view.channels.find((c) => c.id === channelId), sent);

	function content() {
		switch (sheet?.kind) {
			case 'create-server':
				return <CreateServer onClose={onClose} />;
			case 'server':
				return <ServerMenu server={freshServer(sheet.server)} />;
			case 'server-invite':
				return <ServerInvite server={freshServer(sheet.server)} />;
			case 'server-members':
				return <ServerMembers server={freshServer(sheet.server)} />;
			case 'server-member':
				return <ServerMemberSheet server={freshServer(sheet.server)} member={sheet.member} onClose={onClose} />;
			case 'server-notify':
				return <ServerNotify server={freshServer(sheet.server)} onClose={onClose} />;
			case 'add-people':
				return <AddPeople server={freshServer(sheet.server)} channel={fresh(sheet.channel)} view={view} />;
			case 'leave-server': {
				const server = freshServer(sheet.server);
				const alone = server.member_count <= 1;
				return (
					<Confirm
						title={t`${server.name} verlassen?`}
						text={[partingText(server), alone ? '' : keyGoes(server)].filter(Boolean).join(' ')}
						action={alone ? t`Verlassen und löschen` : t`Verlassen`}
						onYes={() => session.run((api) => api.leaveServer(server.id))}
						onClose={onClose}
					/>
				);
			}
			case 'delete-server':
				return (
					<Confirm
						title={t`${sheet.server.name} löschen?`}
						text={t`Alle Kanäle, Nachrichten und Bilder verschwinden für alle Mitglieder, auch die aus privaten Kanälen. Das lässt sich nicht zurücknehmen.`}
						action={t`Server löschen`}
						onYes={() => session.run((api) => api.deleteServer(sheet.server.id))}
						onClose={onClose}
					/>
				);
			case 'hand-over':
				return (
					<Confirm
						title={t`${sheet.member.username} zum Besitzer machen?`}
						text={[t`Es gibt immer nur einen Besitzer. Du bist danach Moderator und kannst das nicht selbst zurücknehmen.`, keyGoes(freshServer(sheet.server))].filter(Boolean).join(' ')}
						action={t`Übergeben`}
						onYes={() => session.run((api) => api.setRole(sheet.server.id, sheet.member.user_id, 'owner'))}
						onClose={onClose}
					/>
				);
			case 'kick':
				return (
					<Confirm
						title={t`${sheet.member.username} vom Server entfernen?`}
						text={t`Die Person verliert sofort alle Kanäle dieses Servers, ihre Nachrichten bleiben. Der Einladungslink wird abgeschaltet, damit sie nicht gleich zurückkommt.`}
						action={t`Entfernen`}
						onYes={() => session.run((api) => api.removeFromServer(sheet.server.id, sheet.member.user_id))}
						onClose={onClose}
					/>
				);
			case 'create':
				return <CreateChannel server={freshServer(sheet.server)} onClose={onClose} />;
			case 'connection':
				return <ConnectionSheet />;
			case 'media':
				return <MediaSheet view={view} />;
			case 'server-media':
				return <ServerMedia server={freshServer(sheet.server)} onClose={onClose} />;
			case 'channel-media':
				return <ChannelMedia channel={fresh(sheet.channel)} server={view.servers.find((s) => s.id === sheet.channel.server_id)} onClose={onClose} />;
			case 'new-direct':
				return <NewDirect name={sheet.name} onClose={onClose} />;
			case 'blocked':
				return <BlockedPeople view={view} />;
			case 'report':
				return <ReportSheet subject={sheet.subject} onClose={onClose} />;
			case 'filter':
				return <FilterSheet view={view} />;
			case 'server-filter':
				return <ServerFilter server={freshServer(sheet.server)} onClose={onClose} />;
			case 'my-reports':
				return <MyReports news={view.reportNews} />;
			case 'block':
				return (
					<Confirm
						title={t`${sheet.user.name} blockieren?`}
						text={t`Ihr könnt euch nicht mehr schreiben und nicht anrufen, und Einladungen von dieser Person kommen nicht an. In gemeinsamen Kanälen bleibt sie, ihre Nachrichten sind für dich dann zugeklappt. Sie bekommt keine Meldung darüber.`}
						action={t`Blockieren`}
						onYes={async () => {
							const theirs = view.channels.find((c) => c.kind === 'direct' && c.peer_id === sheet.user.id)?.id;
							await session.run((api) => api.block(sheet.user.id));
							if (theirs && theirs === view.openId) onShut();
						}}
						onClose={onClose}
					/>
				);
			case 'delete-place':
				return (
					<Confirm
						title={t`${sheet.place} als Betreiber löschen?`}
						text={
							sheet.whole === 'server'
								? t`Alle Kanäle, Nachrichten und Dateien verschwinden für alle Mitglieder, auch was niemand gemeldet hat. Das lässt sich nicht zurücknehmen.`
								: t`Alle Nachrichten und Dateien verschwinden für alle Mitglieder, auch was niemand gemeldet hat. Das lässt sich nicht zurücknehmen.`
						}
						action={sheet.whole === 'server' ? t`Server löschen` : t`Kanal löschen`}
						onYes={sheet.settle}
						onClose={onClose}
					/>
				);
			case 'details':
				if (sheet.channel.kind === 'direct') {
					return (
						<DirectDetails
							channel={fresh(sheet.channel)}
							memories={sheet.channel.id === view.openId ? view.notes.memories : 0}
							onShut={() => {
								onClose();
								onShut();
							}}
						/>
					);
				}
				return <ChannelDetails channel={fresh(sheet.channel)} server={view.servers.find((s) => s.id === sheet.channel.server_id)} onClose={onClose} />;
			case 'notify':
				return <Notify channel={fresh(sheet.channel)} onClose={onClose} />;
			case 'add-agent':
				return <AddAgent view={view} channel={fresh(sheet.channel)} />;
			case 'agent':
				return <AgentSetup key={sheet.agentId} view={view} channel={fresh(sheet.channel)} agentId={sheet.agentId} onClose={onClose} />;
			case 'jobs':
				return <Jobs view={view} channel={fresh(sheet.channel)} />;
			case 'memory':
				return <Memory view={view} channel={fresh(sheet.channel)} />;
			case 'skills':
				return <Skills view={view} channel={fresh(sheet.channel)} />;
			case 'own-agents':
				return <OwnAgents view={view} />;
			case 'remove-agent':
				return (
					<Confirm
						title={t`${view.agents.find((a) => a.id === sheet.agentId)?.name ?? t`Agent`} aus dem Kanal nehmen?`}
						text={t`Seine Persona hier und seine Aufträge gehen verloren. Was er geschrieben hat, bleibt.`}
						action={t`Herausnehmen`}
						onYes={() => session.run((api) => api.removeAgent(sheet.channel.id, sheet.agentId))}
						onClose={onClose}
					/>
				);
			case 'search':
				return <Search view={view} />;
			case 'files':
				return <ChannelFiles channel={fresh(sheet.channel)} />;
			case 'push':
				return <PushSheet />;
			case 'keys':
				return <KeysSheet code={!!sheet.code} onClose={onClose} />;
			case 'safety-number':
				return <SafetyNumber channel={fresh(sheet.channel)} />;
			case 'storage':
				return <MyStorage view={view} />;
			case 'you':
				return <YouSheet view={view} onManage={onManage} />;
			case 'message': {
				const channel = view.channels.find((c) => c.id === sheet.message.channel_id);
				return (
					<MessageActions
						message={sheet.message}
						canModerate={!!channel?.manages}
						operator={!!view.me?.superadmin && channel?.kind !== 'direct'}
						direct={channel?.kind === 'direct'}
						onClose={onClose}
					/>
				);
			}
			case 'person':
				return <PersonActions person={sheet.person} channel={view.channels.find((c) => c.id === view.openId)} onClose={onClose} />;
			case 'channel-menu':
				return <ChannelActions channel={fresh(sheet.channel)} onClose={onClose} />;
			case 'server-menu':
				return <ServerActions server={freshServer(sheet.server)} view={view} onClose={onClose} />;
			case 'image':
				return (
					<LargeImage channelId={sheet.channelId} image={sheet.image} reported={sheet.reported}>
						<GoesOn until={until(sheet.channelId, sheet.sent)} />
					</LargeImage>
				);
			case 'file':
				return (
					<FileSheet file={sheet.file} reported={sheet.reported}>
						<GoesOn until={until(sheet.channelId, sheet.sent)} />
					</FileSheet>
				);
			case 'delete-message':
				return (
					<Confirm
						title={sheet.operator ? t`Als Betreiber löschen?` : t`Nachricht löschen?`}
						text={[t`Sie verschwindet bei allen, samt Bildern, Dateien und Reaktionen. Das lässt sich nicht zurücknehmen.`, sheet.operator && t`Im Kanal steht danach, dass du eine Nachricht gelöscht hast.`].filter(Boolean).join(' ')}
						action={t`Löschen`}
						onYes={() => (sheet.operator ? session.moderate(sheet.message.id) : session.remove(sheet.message.id))}
						onClose={onClose}
					/>
				);
			case 'leave': {
				const channel = fresh(sheet.channel);
				const alone = channel.member_count <= 1;
				const text = alone
					? t`Du bist das letzte Mitglied. Der Kanal wird mit allen Nachrichten und Bildern gelöscht.`
					: [channel.owner_id === me.id && t`Der Kanal geht an das Mitglied über, das am längsten dabei ist.`, t`Zurück kommst du nur, wenn dich jemand wieder dazuholt.`].filter(Boolean).join(' ');
				return (
					<Confirm
						title={t`${channelTitle(channel)} verlassen?`}
						text={text}
						action={alone ? t`Verlassen und löschen` : t`Verlassen`}
						onYes={async () => {
							await session.run((api) => api.leave(channel.id));
							session.lose(channel.id);
						}}
						onClose={onClose}
					/>
				);
			}
			case 'delete':
				return (
					<Confirm
						title={t`${channelTitle(sheet.channel)} löschen?`}
						text={t`Alle Nachrichten und Bilder verschwinden für alle Mitglieder. Das lässt sich nicht zurücknehmen.`}
						action={t`Kanal löschen`}
						onYes={async () => {
							await session.run((api) => api.deleteChannel(sheet.channel.id));
							session.lose(sheet.channel.id);
						}}
						onClose={onClose}
					/>
				);
			case 'remove-member':
				return (
					<Confirm
						title={t`${sheet.user.name} entfernen?`}
						text={t`Die Person liest in diesem Kanal ab sofort nicht mehr mit. Ihre Nachrichten bleiben, und sie bleibt auf dem Server.`}
						action={t`Entfernen`}
						onYes={() => session.run((api) => api.removeMember(sheet.channel.id, sheet.user.id))}
						onClose={onClose}
					/>
				);
			default:
				return null;
		}
	}

	const inMenu = !!sheet && !!at;
	return (
		<>
			<CrewMenu open={inMenu} at={spot} onClose={onClose}>
				{inMenu && content()}
			</CrewMenu>
			<CrewSheet open={!!sheet && !inMenu} size={sheet && ['image', 'search', 'agent', 'jobs', 'memory', 'skills', 'own-agents', 'files', 'storage'].includes(sheet.kind) ? 'lg' : 'md'} onClose={onClose}>
				<div key={sheet?.kind} className="flex min-h-0 flex-col">
					{!inMenu && content()}
				</div>
			</CrewSheet>
		</>
	);
}
