import { plural, t } from '@lingui/core/macro';
import { useEffect, useEffectEvent, useLayoutEffect, useRef, useState, useSyncExternalStore, useTransition, type RefObject } from 'react';
import { callIn } from '$lib/crew/calls';
import { keepLine } from '$lib/crew/keep';
import { continues, lastMessage, missedIn, placeOf, rowsOf, type LogBlock } from '$lib/crew/log';
import type { CrewView } from '$lib/crew/session';
import { dayLabel } from '$lib/crew/time';
import type { AgentLine, CrewMessage, SystemLine } from '$lib/crew/types';
import { typingLine } from '$lib/crew/typing';
import { useReducedMotion } from '$lib/react/reducedMotion';
import { useLatest } from '$lib/react/useLatest';
import { fade, fly, usePresence } from '$lib/react/transitions';
import { glide } from '$lib/ui/glide';
import { toast } from '$lib/ui/toast';
import { Icon } from '../ui/Icon';
import { CallRow } from './CallRow';
import { useCrew } from './context';
import { Face, nameOf } from './Face';
import { MessageRow, PendingRow, RunRow } from './MessageRow';
import { channelTitle, Dots } from './parts';

/** This much above and below the screen stays drawn. */
const DRAWN_MARGIN = 1600;
const LOAD_DISTANCE = 1500;
const END_DISTANCE = 48;
/** Room above the line "Neu" */
const LINE_DISTANCE = 24;
/** The way back to the end is offered once this part of a screen lies below, not with every nudge */
const FAR_SCREENS = 0.5;
/** Nothing moved for this long: the mouse counts again */
const REST_MS = 140;
const ARRIVE_MS = 220;

const SYSTEM: Record<SystemLine, string> = {
	joined: t`ist beigetreten`,
	left: t`ist gegangen`,
	removed: t`wurde entfernt`,
	public: t`hat den Kanal für alle auf dem Server geöffnet`,
	private: t`hat den Kanal auf privat gestellt`,
	history: t`hat den früheren Verlauf für alle freigegeben`,
	moderated: t`hat als Betreiber der App eine Nachricht gelöscht`,
	own_key: t`hat erlaubt, dass Agenten hier über das OpenRouter-Konto des Serverbesitzers laufen`,
	no_key: t`hat beendet, dass Agenten hier über das OpenRouter-Konto des Serverbesitzers laufen`,
	/** Stands alone, nobody has done it: it happens as soon as both have keys */
	sealed: t`Ab hier ist alles, was ihr euch schickt, Ende-zu-Ende-verschlüsselt`
};

const AGENT_LINES: Record<AgentLine, (name: string) => string> = {
	agent_in: (name) => t`hat den KI-Agenten ${name} dazugeholt`,
	agent_out: (name) => t`hat den KI-Agenten ${name} herausgenommen`
};

function systemText(body: string): string {
	const [line, agent] = body.split(':');
	return keepLine(body) ?? AGENT_LINES[line as AgentLine]?.(agent ?? '') ?? SYSTEM[line as SystemLine] ?? '';
}

interface BlockProps {
	block: LogBlock;
	previous: CrewMessage | undefined;
	/** Between two people */
	pair: boolean;
	/** … and the last message of this block the other one has read */
	readTo: number;
	unreadAfter: number | null;
	names: ReadonlyMap<string, string>;
	readOnly: boolean;
	/** Holds the message somebody jumps to, it has to be there */
	pinned: boolean;
	/** The message whose menu is open, or that is answered or changed */
	marked: number | null;
	root: RefObject<HTMLDivElement | null>;
	/** It was drawn again or put away */
	onDrawn: () => void;
}

/** Up to 50 messages. Far away from the screen only its height is left. */
function Block({ block, previous, pair, readTo, unreadAfter, names, readOnly, pinned, marked, root, onDrawn }: BlockProps) {
	const { me } = useCrew();
	const node = useRef<HTMLDivElement>(null);
	const [away, setAway] = useState<number | null>(null);

	useEffect(() => {
		const observer = new IntersectionObserver(
			(entries) => {
				const entry = entries.at(-1)!;
				setAway(entry.isIntersecting ? null : entry.boundingClientRect.height);
			},
			{ root: root.current, rootMargin: `${DRAWN_MARGIN}px 0px` }
		);
		observer.observe(node.current!);
		return () => observer.disconnect();
	}, [root]);

	const report = useEffectEvent(onDrawn);
	useLayoutEffect(() => report(), [away]);

	if (away !== null && !pinned) return <div ref={node} style={{ height: away }} />;
	return (
		<div ref={node}>
			{rowsOf(block.messages, previous, unreadAfter, me.id).map((row) => {
				switch (row.kind) {
					case 'day':
						return (
							<div key={row.key} className="cw-rule">
								{dayLabel(row.date)}
							</div>
						);
					case 'unread':
						return (
							<div key={row.key} className="cw-rule" data-new="">
								{t`Neu`}
							</div>
						);
					case 'system': {
						const call = callIn(row.message);
						if (call) return <CallRow key={row.key} message={row.message} call={call} pair={pair} readOnly={readOnly} />;
						return (
							<p key={row.key} className="cw-system" data-row={row.message.client_id} data-id={row.message.id}>
								{row.message.body === 'sealed' ? SYSTEM.sealed : `${nameOf(row.message.author_name)} ${systemText(row.message.body)}`}
							</p>
						);
					}
					case 'message':
						return <MessageRow key={row.key} message={row.message} read={row.message.id <= readTo} pair={pair} head={row.head} names={names} readOnly={readOnly} marked={row.message.id === marked} />;
				}
			})}
		</div>
	);
}

function onAttention(listener: () => void) {
	document.addEventListener('visibilitychange', listener);
	window.addEventListener('focus', listener);
	window.addEventListener('blur', listener);
	return () => {
		document.removeEventListener('visibilitychange', listener);
		window.removeEventListener('focus', listener);
		window.removeEventListener('blur', listener);
	};
}

/** Somebody sits in front of it. An open window alone reads nothing, the phone still has to ring. */
const useAttention = () => useSyncExternalStore(onAttention, () => document.visibilityState === 'visible' && document.hasFocus());

/** What must not move while something arrives. `end`: new messages push the others up. */
type Anchor = 'end' | { key: string; top: number } | { height: number };

/** Where somebody was reading in the channels they went away from, until the page is closed */
const places = new Map<string, { key: string; top: number }>();

/**
 * The row at the upper edge and where it stands, everything else is laid out around it. After
 * a long way in one go that part is not drawn yet, then the height has to do for the moment.
 */
function anchorOf(node: HTMLElement): Anchor {
	const box = node.getBoundingClientRect();
	for (const offset of [12, 48, 96, 160]) {
		const row = document.elementFromPoint(box.left + box.width / 2, box.top + offset)?.closest<HTMLElement>('[data-row]');
		if (row && node.contains(row)) return { key: row.dataset.row!, top: row.getBoundingClientRect().top - box.top };
	}
	return { height: node.scrollHeight };
}

/** More has come in than the end of the channel shows. Leads back to where somebody had stopped reading. */
function MissedBar({ count, onGo, onSkip }: { count: number; onGo: (byKeyboard: boolean) => Promise<void>; onSkip: () => void }) {
	const [going, startGoing] = useTransition();
	return (
		<div className="cw-missed">
			<button type="button" className="cw-missed-go" disabled={going} onClick={(event) => {
				const byKeyboard = event.detail === 0;
				startGoing(() => onGo(byKeyboard));
			}}>
				<Icon name="arrow-up" className="h-4 w-4 shrink-0" />
				<span className="cw-missed-count">{plural(count, { one: '# ungelesen', other: '# ungelesen' })}</span>
				<span className="cw-missed-way">{going ? t`Lädt …` : t`Zur ersten`}</span>
			</button>
			<button type="button" className="cw-missed-skip" aria-label={t`Leiste ausblenden`} data-tip={t`Ausblenden`} onClick={onSkip}>
				<Icon name="x" className="h-4 w-4" />
			</button>
		</div>
	);
}

/** Messages of the open channel. The page gives it a new `key` for every channel. */
/** `note`: who can read along between two people, stands where it begins */
export function MessageList({ view, readOnly, marked, note }: { view: CrewView; readOnly: boolean; marked: number | null; note: string }) {
	const { session, me } = useCrew();
	const scroller = useRef<HTMLDivElement>(null);
	const inner = useRef<HTMLDivElement>(null);
	const place = `${me.id}:${view.openId}`;
	// Something new goes first, otherwise it goes on where somebody was
	const [before] = useState(() => (view.unreadAfter === null && !view.jump ? places.get(place) : undefined));
	const anchor = useRef<Anchor>(before ?? 'end');
	/** The first jump to the unread messages is done, or somebody scrolled already */
	const settled = useRef(!!before);
	const [atEnd, setAtEnd] = useState(!before);
	const [far, setFar] = useState(false);
	/** Ends the way it is on. Until then nothing else moves the list. */
	const going = useRef<(() => void) | null>(null);
	const still = useReducedMotion();
	const attention = useAttention();
	const log = view.log!;
	const { pending, jump, runs } = view;
	// As long as its place is not loaded there is no line: at the first loaded message it would be wrong
	const unreadAfter = view.unreadAfter !== null && placeOf(log, view.unreadAfter) === 'here' ? view.unreadAfter : null;
	const last = lastMessage(log);
	const names = new Map(view.members.map((m) => [m.user_id, m.username]));

	function look() {
		const node = scroller.current;
		if (!node) return;
		// scrollTop is 0 at the end and negative above it
		const end = -node.scrollTop < END_DISTANCE && !log.moreAfter;
		setAtEnd(end);
		setFar(log.moreAfter || -node.scrollTop > node.clientHeight * FAR_SCREENS);
		const now = end ? 'end' : anchorOf(node);
		anchor.current = now;
		if (now === 'end') places.delete(place);
		else if ('key' in now) places.set(place, now);
		if (node.scrollHeight + node.scrollTop - node.clientHeight < LOAD_DISTANCE) void session.loadOlder();
		if (log.moreAfter && -node.scrollTop < LOAD_DISTANCE) void session.loadNewer();
	}

	/** Puts the anchor back to where it was, whatever grew around it, and takes a new one. */
	function align() {
		const node = scroller.current;
		const kept = anchor.current;
		// On its way it looks for its target anew with every picture
		if (!node || going.current) return;
		if (kept === 'end') {
			node.scrollTop = 0;
			return;
		}
		if ('height' in kept) node.scrollTop -= node.scrollHeight - kept.height;
		else {
			const row = node.querySelector(`[data-row="${CSS.escape(kept.key)}"]`);
			const moved = row ? row.getBoundingClientRect().top - node.getBoundingClientRect().top - kept.top : 0;
			if (Math.abs(moved) > 0.5) node.scrollTop += moved;
		}
		anchor.current = anchorOf(node);
	}

	const latestLook = useLatest(look);
	/** Goes a way in the list, whatever is drawn meanwhile. */
	function go(remaining: () => number | null) {
		const node = scroller.current;
		if (!node) return;
		going.current?.();
		let over = false;
		const stop = glide(node, remaining, () => {
			over = true;
			going.current = null;
			// The messages may have been loaded anew on the way, what was known at its beginning is not true any more
			latestLook.current();
			if (anchor.current === 'end' && scroller.current) scroller.current.scrollTop = 0;
		});
		if (!over) going.current = stop;
	}
	useEffect(() => () => going.current?.(), []);

	const toBottom = () => go(() => (scroller.current ? -scroller.current.scrollTop : null));

	const settle = useEffectEvent(() => {
		align();
		const node = scroller.current!;
		if (settled.current) return;
		// More new messages than fit: begin with the first of them
		const line = node.querySelector('.cw-rule[data-new]');
		const above = line ? line.getBoundingClientRect().top - node.getBoundingClientRect().top - LINE_DISTANCE : 0;
		if (above < 0) {
			settled.current = true;
			node.scrollTop += above;
		}
	});
	useLayoutEffect(() => settle(), [log, runs]);

	// What arrives at the end pushes the others up instead of appearing at once
	const tail = useRef<{ key: string; below: number } | null>(null);
	const arrive = useEffectEvent(() => {
		const node = inner.current!;
		const bottomOf = (row: Element) => node.getBoundingClientRect().bottom - row.getBoundingClientRect().bottom;
		const known = tail.current;
		const newest = [...node.querySelectorAll<HTMLElement>('[data-row]')].at(-1);
		tail.current = newest ? { key: newest.dataset.row!, below: bottomOf(newest) } : null;
		if (!known || still || anchor.current !== 'end') return;
		const old = node.querySelector(`[data-row="${CSS.escape(known.key)}"]`);
		const grown = old ? bottomOf(old) - known.below : 0;
		if (grown < 2 || grown > scroller.current!.clientHeight * 0.6) return;
		// Added up, so several in a row flow into each other
		node.animate([{ transform: `translateY(${grown}px)` }, { transform: 'translateY(0)' }], { duration: ARRIVE_MS, easing: 'cubic-bezier(0.22, 1, 0.36, 1)', composite: 'add' });
	});
	useLayoutEffect(() => arrive(), [log, runs, pending]);

	// The first page may not fill a large screen
	const check = useEffectEvent(look);
	useEffect(() => check(), [log]);

	// Whoever writes wants to see it
	const newest = pending.at(-1)?.client_id;
	const follow = useEffectEvent(() => {
		if (log.moreAfter) void session.toNewest();
		anchor.current = 'end';
		settled.current = true;
		toBottom();
	});
	useEffect(() => {
		if (newest) follow();
	}, [newest]);

	/** The way there began with a key, so it goes on from the message */
	const byKey = useRef(false);
	const goTo = useEffectEvent((target: Element, middle: boolean) =>
		go(() => {
			const node = scroller.current;
			if (!node || !target.isConnected) return null;
			const [box, frame] = [target.getBoundingClientRect(), node.getBoundingClientRect()];
			return middle ? box.top + box.height / 2 - frame.top - frame.height / 2 : box.top - frame.top - LINE_DISTANCE;
		})
	);
	useEffect(() => {
		if (!jump) return;
		const node = scroller.current!;
		const row = node.querySelector<HTMLElement>(`[data-id="${jump.id}"]`);
		if (!row) return;
		settled.current = true;
		if (jump.line) {
			goTo(node.querySelector('.cw-rule[data-new]') ?? row, false);
			if (byKey.current) row.focus({ preventScroll: true });
			return;
		}
		goTo(row, true);
		row.dataset.found = '';
		const timer = setTimeout(() => delete row.dataset.found, 2300);
		return () => {
			clearTimeout(timer);
			delete row.dataset.found;
		};
	}, [jump]);

	const lastId = last?.id;
	useEffect(() => {
		if (atEnd && attention && lastId) session.markRead();
	}, [atEnd, attention, lastId, session]);

	async function toEnd() {
		if (log.moreAfter) await session.toNewest();
		anchor.current = 'end';
		toBottom();
	}

	// Up and down go from message to message, their actions appear with the focus
	const leave = useEffectEvent((event: globalThis.KeyboardEvent) => {
		if (event.key !== 'Escape' || event.defaultPrevented || atEnd || document.querySelector('[role="dialog"], [role="menu"]')) return;
		event.preventDefault();
		void toEnd();
	});
	useEffect(() => {
		const onEscape = (event: KeyboardEvent) => leave(event);
		document.addEventListener('keydown', onEscape);
		return () => document.removeEventListener('keydown', onEscape);
	}, []);
	useEffect(() => {
		const node = scroller.current!;
		function onKey(event: KeyboardEvent) {
			if (event.key !== 'ArrowUp' && event.key !== 'ArrowDown') return;
			const rows = [...node.querySelectorAll<HTMLElement>('article[data-row]')];
			const at = rows.findIndex((row) => row.contains(document.activeElement));
			const next = event.key === 'ArrowUp' ? (at < 0 ? rows.length - 1 : at - 1) : at + 1;
			if (at < 0 && event.key === 'ArrowDown') return;
			event.preventDefault();
			settled.current = true;
			rows[next]?.focus();
		}
		const touched = () => void (settled.current = true);
		// A right click opens a menu, the cursor stays in the message being written
		const keepCursor = (event: MouseEvent) => event.button === 2 && event.preventDefault();
		node.addEventListener('mousedown', keepCursor);
		node.addEventListener('keydown', onKey);
		node.addEventListener('wheel', touched, { passive: true });
		node.addEventListener('touchmove', touched, { passive: true });
		return () => {
			node.removeEventListener('mousedown', keepCursor);
			node.removeEventListener('keydown', onKey);
			node.removeEventListener('wheel', touched);
			node.removeEventListener('touchmove', touched);
		};
	}, []);

	async function toUnread(byKeyboard: boolean) {
		byKey.current = byKeyboard;
		if (!(await session.toUnread())) toast.error(t`Die Nachrichten lassen sich gerade nicht laden.`, 4500);
	}

	const channel = view.channels.find((c) => c.id === view.openId);
	// While the list moves below the mouse, no message under it is meant
	const rest = useRef<ReturnType<typeof setTimeout>>(undefined);
	function onScroll() {
		const node = scroller.current!;
		node.dataset.moving = '';
		clearTimeout(rest.current);
		rest.current = setTimeout(() => delete node.dataset.moving, REST_MS);
		look();
	}

	const fresh = channel?.unread ?? 0;
	const [offered, backButton] = usePresence(!atEnd && (far || fresh > 0), still ? fade(80) : fly({ y: 12, duration: 180 }));
	const missed = channel ? missedIn(log, channel, view.marks[channel.id]) : 0;
	const empty = log.blocks.length === 0 && pending.length === 0;
	const writing = view.typing[view.openId ?? ''] ?? [];
	const pair = channel?.kind === 'direct';
	return (
		<div className={`relative flex min-h-0 flex-1 flex-col ${pair ? 'cw-pair' : ''}`}>
			{/* eslint-disable-next-line jsx-a11y/no-noninteractive-tabindex -- the arrow keys start here */}
			<div ref={scroller} className="cw-scroll cw-log" role="log" aria-label={t`Nachrichten`} aria-live="off" tabIndex={0} onScroll={onScroll}>
				<div className="cw-log-inner" ref={inner}>
					{!log.moreBefore && (
						<div className="cw-begin">
							{pair && channel.peer_id && <Face id={channel.peer_id} name={channel.name} size={80} />}
							<p className="text-xl font-extrabold" style={{ fontStretch: '115%' }}>{channel ? channelTitle(channel) : ''}</p>
							<p className="cw-note mt-1">
								{channel?.history_hidden
									? t`Hier beginnt der Verlauf, den du lesen darfst. Früheres ist den damaligen Mitgliedern vorbehalten.`
									: channel?.kind === 'direct'
										? t`Hier beginnt eure Unterhaltung. ${note}`
										: empty
											? t`Hier ist noch nichts los. Schreib die erste Nachricht.`
											: t`Hier beginnt der Kanal.`}
							</p>
						</div>
					)}
					{log.blocks.map((block, i) => (
						<Block
							key={block.key}
							block={block}
							previous={log.blocks[i - 1]?.messages.at(-1)}
							pair={pair}
							// Cut off at its end: those far above are not drawn again with everything that is read
							readTo={Math.min(channel?.peer_read_id ?? 0, block.messages.at(-1)!.id)}
							unreadAfter={unreadAfter}
							names={names}
							readOnly={readOnly}
							pinned={!!jump && block.messages.some((m) => m.id === jump.id)}
							marked={marked !== null && block.messages.some((m) => m.id === marked) ? marked : null}
							root={scroller}
							onDrawn={align}
						/>
					))}
					{!log.moreAfter &&
						pending.map((item, i) => (
							<PendingRow key={item.client_id} item={item} pair={pair} head={i === 0 ? !!item.reply || last?.author_id !== me.id || !continues(last, asMessage(item, me)) : !!item.reply} />
						))}
					{!log.moreAfter && runs.map((run) => <RunRow key={run.run} run={run} />)}
				</div>
			</div>
			{writing.length > 0 && (
				<p className="cw-typing">
					<Dots />
					<span className="truncate">{typingLine(writing)}</span>
				</p>
			)}
			{missed > 0 && <MissedBar count={missed} onGo={toUnread} onSkip={() => session.skipUnread()} />}
			{offered && (
				<button type="button" className="cw-to-end" data-new={fresh > 0 || undefined} ref={backButton} onClick={() => void toEnd()}>
					<Icon name="arrow-down" className="h-4 w-4" />
					{fresh > 0 ? t`${fresh > 99 ? '99+' : String(fresh)} neue` : t`Zum Ende`}
				</button>
			)}
		</div>
	);
}

/** Enough of a message to decide whether it continues the one before. */
function asMessage(item: CrewView['pending'][number], me: { id: string; name: string }): CrewMessage {
	return {
		id: Infinity, channel_id: item.channel_id, author_id: me.id, author_name: me.name, author_kind: 'user', client_id: item.client_id, body: item.body,
		rev: 0, created_at: item.created_at, edited_at: null, reply: item.reply, reactions: [], images: []
	};
}

/** Widths of the lines that stand in for messages, in percent */
const LINES = [[62], [38, 71], [46], [83, 54], [29], [67], [44, 58], [35]];

/** Until the messages are there, in their shape. Only appears when it takes longer than a moment (crew.css). */
export function LogSkeleton({ pair }: { pair: boolean }) {
	if (pair) {
		return (
			<div className="cw-skeleton cw-pair" role="status">
				<span className="sr-only">{t`Nachrichten werden geladen…`}</span>
				{LINES.map(([width], i) => (
					<b key={i} data-own={i % 3 === 1 || undefined} style={{ width: `${width}%` }} aria-hidden="true" />
				))}
			</div>
		);
	}
	return (
		<div className="cw-skeleton" role="status">
			<span className="sr-only">{t`Nachrichten werden geladen…`}</span>
			{LINES.map((lines, i) => (
				<div key={i} className="cw-skeleton-row" aria-hidden="true">
					<i />
					<span>
						<b style={{ width: `${6 + (i % 3) * 1.5}rem` }} />
						{lines.map((width) => (
							<b key={width} style={{ width: `${width}%` }} />
						))}
					</span>
				</div>
			))}
		</div>
	);
}
