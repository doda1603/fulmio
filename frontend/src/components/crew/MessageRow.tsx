import { plural, t } from '@lingui/core/macro';
import { useEffect, useState, type MouseEvent, type PointerEvent, type ReactNode } from 'react';
import { problemOf } from '$lib/crew/api';
import { imageUrl } from '$lib/crew/images';
import { noteLabel } from '$lib/crew/notes';
import type { Outgoing } from '$lib/crew/session';
import { clockOf, momentLabel } from '$lib/crew/time';
import { REACTIONS, type AgentRun, type CrewMessage, type CrewReply, type CrewSource } from '$lib/crew/types';
import { VEILED } from '$lib/crew/filter';
import { isEmojiOnly, mentionsName } from '$lib/crew/format';
import { replyOf } from '$lib/crew/log';
import { attachedTo, titleOf } from '$lib/crew/attached';
import { sizeLabel } from '$lib/crew/files';
import { isRecording } from '$lib/crew/recording';
import { prefersStill } from '$lib/ui/glide';
import { Icon } from '../ui/Icon';
import { useCrew } from './context';
import { Hidden, useVeil } from './Filter';
import { FileButton, FileLook, Gone, ProgressBar } from './Files';
import { writeInto } from './Composer';
import { AgentFace, Face, KiBadge, Name, nameOf } from './Face';
import { menuAt } from './Menu';
import { MessageBody } from './MessageBody';
import { Dots } from './parts';
import { Picture } from './Picture';
import { PendingVoice, VoiceMessage } from './Recordings';
import { Doubt, doubtsIn, LockedText, Older } from './Secrecy';
import { useLongPress } from './useLongPress';

const QUICK = ['thumb', 'heart', 'laugh'];
const QUICK_PAIR = ['heart'];

function Quote({ reply, onOpen }: { reply?: CrewReply; onOpen?: () => void }) {
	const { blocked } = useCrew();
	const veil = useVeil();
	if (reply && [...blocked.values()].includes(reply.author_name)) {
		return (
			<div className="cw-quote">
				<Icon name="arrow-bend-up-left" className="h-3.5 w-3.5" />
				<span className="italic">{t`Nachricht einer blockierten Person`}</span>
			</div>
		);
	}
	const content = (
		<>
			<Icon name="arrow-bend-up-left" className="h-3.5 w-3.5" />
			{reply ? (
				<>
					<span className="shrink-0 font-semibold">{nameOf(reply.author_name)}</span>
					<span className="truncate">{veil(reply) ?? (reply.lock ? t`Verschlüsselte Nachricht` : reply.body || attachedTo(reply))}</span>
				</>
			) : (
				<span className="italic">{t`Nachricht nicht verfügbar`}</span>
			)}
		</>
	);
	return reply && onOpen ? (
		<button type="button" className="cw-quote" onClick={onOpen}>
			{content}
		</button>
	) : (
		<div className="cw-quote">{content}</div>
	);
}

/** Joining in with a reaction shows on it for a moment */
function hop(emoji: Element) {
	if (prefersStill()) return;
	emoji.animate({ transform: ['none', 'translateY(-3px) scale(1.4)', 'none'] }, { duration: 340, easing: 'cubic-bezier(0.22, 1, 0.36, 1)' });
}

function Reactions({ message, names, readOnly }: { message: CrewMessage; names: ReadonlyMap<string, string>; readOnly: boolean }) {
	const { session, me, complain } = useCrew();
	const keys = [...new Set(message.reactions.map((r) => r.key))].filter((key) => REACTIONS[key]);
	const [first] = useState(keys);
	if (keys.length === 0) return null;
	return (
		<div className="cw-chips">
			{keys.map((key) => {
				const people = message.reactions.filter((r) => r.key === key).map((r) => r.user_id);
				const who = people.map((id) => (id === me.id ? t`Du` : (names.get(id) ?? t`Jemand`))).join(', ');
				return (
					<button
						key={key}
						type="button"
						className="cw-chip"
						data-fresh={!first.includes(key) || undefined}
						aria-pressed={people.includes(me.id)}
						aria-label={`${REACTIONS[key].name}: ${who}`}
						data-tip={who}
						disabled={readOnly}
						onClick={(event) => {
							if (!people.includes(me.id)) hop(event.currentTarget.firstElementChild!);
							session.react(message, key).catch((error) => complain(problemOf(error)));
						}}
					>
						<span className="inline-block" aria-hidden="true">{REACTIONS[key].emoji}</span>
						{people.length}
					</button>
				);
			})}
		</div>
	);
}

/** Appears next to the message under the mouse or with the keyboard focus. Next to a bubble there is less room, the rest stands in the menu. */
function Tools({ message, pair }: { message: CrewMessage; pair: boolean }) {
	const { session, me, open, reply, edit, complain } = useCrew();
	const more = (
		<button type="button" data-tip={t`Mehr`} aria-label={t`Weitere Aktionen`} onClick={(event) => open({ kind: 'message', message }, menuAt(event))}>
			<Icon name="dots-three" className="h-4 w-4" />
		</button>
	);
	// What nobody can read here nobody can answer either
	if (message.lock) return <div className="cw-tools">{more}</div>;
	return (
		<div className="cw-tools">
			{(pair ? QUICK_PAIR : QUICK).map((key) => (
				<button
					key={key}
					type="button"
					data-tip={REACTIONS[key].name}
					aria-label={t`Mit ${REACTIONS[key].name} reagieren`}
					onClick={() => session.react(message, key).catch((error) => complain(problemOf(error)))}
				>
					<span aria-hidden="true">{REACTIONS[key].emoji}</span>
				</button>
			))}
			<i aria-hidden="true" />
			<button type="button" data-tip={t`Antworten`} aria-label={t`Antworten`} onClick={() => reply(replyOf(message))}>
				<Icon name="arrow-bend-up-left" className="h-4 w-4" />
			</button>
			{!pair && message.author_id === me.id && !message.readable && !(message.body === '' && message.files?.some(isRecording)) && (
				<button type="button" data-tip={t`Bearbeiten`} aria-label={t`Bearbeiten`} onClick={() => edit(message)}>
					<Icon name="pencil-simple" className="h-4 w-4" />
				</button>
			)}
			{more}
		</div>
	);
}

const hostOf = (url: string) => {
	try {
		return new URL(url).hostname.replace(/^www\./, '');
	} catch {
		return url;
	}
};

/** Web pages an agent has read. Not all of them have to be in its answer. */
function Sources({ sources }: { sources: CrewSource[] }) {
	return (
		<p className="cw-sources">
			<Icon name="globe-simple" className="h-3.5 w-3.5" label={t`Im Internet gelesen`} />
			{sources.map((source) => (
				<a key={source.url} href={source.url} target="_blank" rel="noopener noreferrer nofollow" data-tip={source.title}>
					{hostOf(source.url)}
				</a>
			))}
		</p>
	);
}

/** What the agent has kept or used, as the server knows it. Leads to where it can be looked up. */
function Noted({ message, readOnly }: { message: CrewMessage; readOnly: boolean }) {
	const { session, open } = useCrew();
	return (
		<ul className="mt-1 space-y-0.5">
			{message.notes!.map((note) => {
				const { text, icon, sheet } = noteLabel(note);
				return (
					<li key={`${note.kind}-${note.text}`}>
						<button
							type="button"
							className="cw-noted"
							disabled={readOnly}
							onClick={() => {
								const channel = session.getView().channels.find((c) => c.id === message.channel_id);
								if (channel) open({ kind: sheet, channel });
							}}
						>
							<Icon name={icon} className="h-3.5 w-3.5" />
							<span>{text}</span>
						</button>
					</li>
				);
			})}
		</ul>
	);
}

/** Pictures and files of a message, and what is left to say about those that are gone. */
function Attachments({ message }: { message: CrewMessage }) {
	const { session, me, covered, open, complain } = useCrew();
	/** Somebody wants to see them all from now on */
	const [asked, setAsked] = useState(false);
	const cover = covered.has(message.channel_id) && message.author_id !== me.id && !asked;
	const pictures = message.images.filter((i) => !i.gone);
	// Something encrypted this device cannot open, the row says so already
	const files = (message.files ?? []).filter((file) => !file.sealed || file.key);
	const missing = (['expired', 'removed'] as const).map((why) => ({ why, count: message.images.filter((i) => i.gone === why).length })).filter((m) => m.count > 0);
	return (
		<>
			{pictures.length > 0 && (
				<div className="mt-1 flex flex-wrap gap-1.5">
					{pictures.map((image) => (
						<Picture key={image.id} channelId={message.channel_id} image={image} alone={pictures.length === 1} sent={message.created_at} covered={cover} />
					))}
				</div>
			)}
			{pictures.length > 0 && cover && (
				<button
					type="button"
					className="cw-label min-h-9 underline underline-offset-2"
					onClick={() => {
						setAsked(true);
						session.run((api) => api.showPictures(message.channel_id, true)).catch((error) => {
							setAsked(false);
							complain(problemOf(error));
						});
					}}
				>
					{t`Bilder hier immer zeigen`}
				</button>
			)}
			{(files.length > 0 || missing.length > 0) && (
				<div className="mt-1 flex flex-wrap gap-1.5">
					{missing.map(({ why, count }) => (
						<Gone key={why} what={plural(count, { one: 'Bild', other: '# Bilder' })} why={why} picture />
					))}
					{files.map((file) =>
						file.gone ? (
							<Gone key={file.id} what={titleOf(file)} why={file.gone} />
						) : isRecording(file) ? (
							<VoiceMessage key={file.id} message={message} />
						) : (
							<FileButton key={file.id} file={file} onOpen={() => open({ kind: 'file', channelId: message.channel_id, file, sent: message.created_at })} />
						)
					)}
				</div>
			)}
		</>
	);
}

/**
 * Loads the pictures of an encrypted message the filter hides, as if they were on screen. The words of
 * the filter come from the server: from what is not loaded it could tell which of them are in the text.
 */
function Unseen({ message }: { message: CrewMessage }) {
	const { covered } = useCrew();
	const cover = covered.has(message.channel_id);
	useEffect(() => {
		if (cover) return;
		for (const image of message.images) {
			if (!image.gone) imageUrl(message.channel_id, image).catch(() => {});
		}
	}, [cover, message]);
	return null;
}

interface RowProps {
	message: CrewMessage;
	/** The other person has read it. Only counts for the own ones between two people. */
	read: boolean;
	/** Between two people: a bubble at the side of who has written it, without picture and name */
	pair: boolean;
	head: boolean;
	names: ReadonlyMap<string, string>;
	/** Nobody can write here any longer */
	readOnly: boolean;
	/** Its menu is open, or somebody answers or changes it */
	marked: boolean;
}

/** Picture or name of somebody who has written. Leads to what can be done with them. */
function Author({ message, still, children, className }: { message: CrewMessage; still: boolean; children: ReactNode; className?: string }) {
	const { me, open } = useCrew();
	if (still || message.author_kind !== 'user' || message.author_id === me.id || !message.author_name) return children;
	return (
		<button type="button" className={`cw-author ${className ?? ''}`} aria-label={t`Mehr zu ${message.author_name}`} onClick={(event) => open({ kind: 'person', person: { id: message.author_id, name: message.author_name } }, menuAt(event))}>
			{children}
		</button>
	);
}

/** One tick: it is there. Two: the other person has read it. */
function Ticks({ state }: { state: 'waits' | 'sent' | 'read' }) {
	// Most are sent before anybody notices, the place for it is there from the start
	if (state === 'waits') return <Icon name="clock" className="cw-ticks cw-late" label={t`Wird gesendet`} />;
	return <Icon name={state === 'read' ? 'checks' : 'check'} className="cw-ticks" label={state === 'read' ? t`Gelesen` : t`Gesendet`} />;
}

/** What stands behind a text between two people: when, whatever there is to know about it, and what became of it. */
function Stamp({ at, edited = false, message, ticks }: { at: string; edited?: boolean; message?: CrewMessage; ticks?: 'waits' | 'sent' | 'read' }) {
	return (
		<span className="cw-stamp">
			{edited && <span>{t`bearbeitet`}</span>}
			{message?.spoken && <Icon name="microphone" className="h-3 w-3" label={t`Gesprochen`} />}
			{message && <Older message={message} />}
			<time dateTime={at}>{clockOf(at)}</time>
			{ticks && (
				<span className="flex" data-read={ticks === 'read' || undefined}>
					<Ticks state={ticks} />
				</span>
			)}
		</span>
	);
}

/** Around what one of the two has written. `bare`: a few emojis need no frame. */
function Bubble({ pictures, bare, tools, children }: { pictures: boolean; bare: boolean; tools?: ReactNode; children: ReactNode }) {
	return (
		<div className="cw-said">
			<div className="cw-bubble" data-pictures={pictures || undefined} data-bare={bare || undefined}>
				{children}
			</div>
			{tools}
		</div>
	);
}

export function MessageRow({ message, read, pair, head, names, readOnly, marked }: RowProps) {
	const { session, me, blocked, filter, open, complain } = useCrew();
	const [near, setNear] = useState(false);
	const [revealed, setRevealed] = useState(false);
	const [unveiled, setUnveiled] = useState(false);
	const veiled = !!message.veiled && filter.texts && message.author_id !== me.id && !unveiled;
	const bot = message.author_kind === 'agent';
	const doubt = doubtsIn(message);
	const { pressed, handlers } = useLongPress(() => open({ kind: 'message', message }));

	/** While the list moves below the mouse nothing lights up, it would flicker from row to row. */
	function approach(event: PointerEvent) {
		if (!near && event.pointerType === 'mouse' && !event.currentTarget.closest('[data-moving]')) setNear(true);
	}

	function rightClick(event: MouseEvent) {
		handlers.onContextMenu(event);
		// Links, pictures and a selection keep the menu of the browser, with it they are copied and saved
		if (event.defaultPrevented || (event.target as Element).closest('a, img') || !getSelection()?.isCollapsed) return;
		const at = menuAt(event);
		if (!at) return;
		event.preventDefault();
		open({ kind: 'message', message }, at);
	}

	async function jump() {
		if (message.reply && !(await session.jumpTo(message.reply.id))) complain(t`Die Nachricht ist nicht mehr da.`);
	}

	if (blocked.has(message.author_id) && !revealed) {
		return (
			<article className="cw-row" data-pair={pair || undefined} data-row={message.client_id} data-id={message.id} tabIndex={-1} aria-label={t`Nachricht einer blockierten Person`}>
				{!pair && <span />}
				<Hidden text={t`Nachricht einer blockierten Person`} onShow={() => setRevealed(true)} />
			</article>
		);
	}

	const own = message.author_id === me.id && !bot;
	const tools = (near || marked) && !readOnly && <Tools message={message} pair={pair} />;
	const quote = (message.reply || message.reply_gone) && <Quote reply={message.reply} onOpen={() => void jump()} />;
	const pictures = !veiled && message.images.some((i) => !i.gone);
	const attached = message.images.length + (message.files?.length ?? 0) > 0;
	/** Something stands below the text, the time comes after it */
	const more = attached || !!doubt || !!message.extra || !!message.sources?.length || !!message.notes?.length;
	const bare = pair && !quote && !more && !veiled && isEmojiOnly(message.body);
	const stamp = pair && <Stamp at={message.created_at} edited={!!message.edited_at} message={message} ticks={own ? (read ? 'read' : 'sent') : undefined} />;
	const inText = !!stamp && !!message.body && !veiled && !more && !bare;
	const content = (
		<>
			{message.lock && <LockedText lock={message.lock} />}
			{veiled ? <Hidden text={VEILED} onShow={() => setUnveiled(true)} /> : message.body && <MessageBody body={message.body} me={me.name} stamp={inText && stamp} />}
			{doubt && <Doubt message={message} what={doubt} />}
			{!pair && message.edited_at && (
				<span className="text-xs" style={{ color: 'var(--cw-faint)' }}>
					{t`(bearbeitet)`}
				</span>
			)}
			{!veiled && <Attachments message={message} />}
			{veiled && message.sealed && <Unseen message={message} />}
			{message.extra && <Doubt message={message} what="extra" />}
			{message.sources && message.sources.length > 0 && <Sources sources={message.sources} />}
			{message.notes && message.notes.length > 0 && <Noted message={message} readOnly={readOnly} />}
			{stamp && !inText && <div className="flow-root">{stamp}</div>}
		</>
	);

	return (
		<article
			className="cw-row"
			data-pair={pair || undefined}
			data-own={(pair && own) || undefined}
			data-row={message.client_id}
			data-id={message.id}
			data-head={head || undefined}
			data-pressed={(pressed && !readOnly) || undefined}
			data-marked={marked || undefined}
			data-mine-mentioned={(!pair && message.author_id !== me.id && mentionsName(message.body, me.name)) || undefined}
			tabIndex={-1}
			aria-label={[nameOf(message.author_name), bot && t`KI-Agent`, momentLabel(message.created_at)].filter(Boolean).join(', ')}
			onPointerEnter={approach}
			onPointerMove={approach}
			onPointerLeave={() => setNear(false)}
			// A click also gives it the focus, only with the keys that is where somebody is
			onFocus={(event) => event.target.matches(':focus-visible') && setNear(true)}
			onBlur={(event) => !event.currentTarget.contains(event.relatedTarget) && setNear(false)}
			{...(!readOnly ? { ...handlers, onContextMenu: rightClick } : {})}
		>
			{pair ? (
				<>
					<Bubble pictures={pictures} bare={bare} tools={tools}>
						{bot && head && (
							<header className="flex items-baseline gap-2">
								<Name id={message.author_id} name={message.author_name} />
								<KiBadge />
							</header>
						)}
						{quote}
						{content}
					</Bubble>
					<Reactions message={message} names={names} readOnly={readOnly} />
				</>
			) : (
				<>
					{!head ? (
						<time className="cw-side-time">{clockOf(message.created_at)}</time>
					) : bot ? (
						<AgentFace avatar={message.author_avatar ?? ''} />
					) : (
						<Author message={message} still={readOnly} className="self-start">
							<Face id={message.author_id} name={message.author_name} />
						</Author>
					)}
					<div className="min-w-0">
						{quote}
						{head && (
							<header className="flex items-baseline gap-2">
								<Author message={message} still={readOnly}>
									<Name id={message.author_id} name={message.author_name} />
								</Author>
								{bot && <KiBadge />}
								<time className="shrink-0 text-xs" style={{ color: 'var(--cw-faint)' }} dateTime={message.created_at}>
									{momentLabel(message.created_at)}
								</time>
								<Older message={message} />
								{message.spoken && (
									<span className="self-center" style={{ color: 'var(--cw-faint)' }} data-tip={t`Gesprochen und automatisch mitgeschrieben`}>
										<Icon name="microphone" className="h-3.5 w-3.5" label={t`Gesprochen`} />
									</span>
								)}
							</header>
						)}
						{content}
						<Reactions message={message} names={names} readOnly={readOnly} />
					</div>
					{tools}
				</>
			)}
		</article>
	);
}

/** An agent at work, or the reason why it does not come. */
export function RunRow({ run }: { run: AgentRun }) {
	const { session, me } = useCrew();
	return (
		<article className="cw-row" data-row={run.run} data-head="" aria-label={t`${run.label}, KI-Agent`} aria-busy={run.state !== 'failed'}>
			<AgentFace avatar={run.avatar} />
			<div className="min-w-0">
				<header className="flex items-baseline gap-2">
					<Name id={run.agent} name={run.label || t`Agent`} />
					<KiBadge />
				</header>
				{run.state === 'waiting' && (
					<p className="cw-thinking" role="status">
						{t`denkt nach`}
						<Dots />
					</p>
				)}
				{run.state === 'writing' && <MessageBody body={run.text} me={me.name} writing />}
				{run.state === 'failed' && (
					<p className="cw-note" role="alert">
						{run.problem}{' '}
						<button type="button" className="font-semibold underline" onClick={() => session.dismissRun(run.run)}>
							{t`Ausblenden`}
						</button>
					</p>
				)}
			</div>
		</article>
	);
}

/** A message that has not reached the server yet. */
export function PendingRow({ item, pair, head }: { item: Outgoing; pair: boolean; head: boolean }) {
	const { session, me, reply } = useCrew();
	const spoken = item.files.some(isRecording);
	const attached = item.images.length + item.files.length > 0;
	const bare = pair && !item.reply && !attached && isEmojiOnly(item.body);
	const stamp = pair && <Stamp at={item.created_at} ticks={item.state === 'failed' ? undefined : 'waits'} />;
	const inText = !!stamp && !!item.body && !attached && !bare;
	const content = (
		<>
			{item.body && <MessageBody body={item.body} me={me.name} stamp={inText && stamp} />}
			{item.images.length > 0 && (
				<div className="mt-1 flex flex-wrap gap-1.5">
					{item.images.map((image) => (
						<span key={image.url} className="cw-picture opacity-70" style={{ width: item.images.length === 1 ? 240 : 200, aspectRatio: item.images.length === 1 ? `${image.width} / ${image.height}` : '1' }}>
							<img src={image.url} alt="" decoding="async" />
						</span>
					))}
				</div>
			)}
			{spoken && <PendingVoice item={item} />}
			{item.files.length > 0 && !spoken && (
				<div className="mt-1 flex flex-wrap gap-1.5">
					{item.files.map((file, i) => (
						<span key={`${file.name}-${i}`} className="cw-file">
							<FileLook name={file.name} note={sizeLabel(file.size)} />
						</span>
					))}
				</div>
			)}
			{item.files.length > 0 && !spoken && item.state !== 'failed' && (
				<div className="mt-1.5 flex max-w-[22rem] items-center gap-3 text-sm">
					<ProgressBar part={item.progress ?? 0} label={t`Wird hochgeladen`} />
					<button type="button" className="shrink-0 whitespace-nowrap font-semibold underline" onClick={() => session.discard(item.client_id)}>
						{t`Abbrechen`}
					</button>
				</div>
			)}
			{stamp && !inText && <div className="flow-root">{stamp}</div>}
		</>
	);
	const state = (
		<>
			{item.state === 'waiting' && (
				<p className="text-xs" style={{ color: 'var(--cw-faint)' }}>
					{t`Wartet auf Verbindung`}
				</p>
			)}
			{item.state === 'failed' && (
				<div className="mt-1 flex flex-wrap items-center gap-x-3 gap-y-1 text-sm" role="alert">
					<span>{item.problem}</span>
					{item.body && item.images.length + item.files.length === 0 && (
						<button
							type="button"
							className="font-semibold underline"
							onClick={() => {
								session.discard(item.client_id);
								if (item.reply) reply(item.reply);
								writeInto(item.body);
							}}
						>
							{t`Ändern`}
						</button>
					)}
					<button type="button" className="font-semibold underline" onClick={() => session.retry(item.client_id)}>
						{t`Nochmal senden`}
					</button>
					<button type="button" className="font-semibold underline" onClick={() => session.discard(item.client_id)}>
						{t`Verwerfen`}
					</button>
				</div>
			)}
		</>
	);
	return (
		<article className="cw-row" data-pair={pair || undefined} data-own={pair || undefined} data-row={item.client_id} data-head={head || undefined} data-pending={item.state !== 'failed' || undefined}>
			{pair ? (
				<>
					<Bubble pictures={item.images.length > 0} bare={bare}>
						{item.reply && <Quote reply={item.reply} />}
						{content}
					</Bubble>
					{state}
				</>
			) : (
				<>
					{head ? <Face id={me.id} name={me.name} /> : <span />}
					<div className="min-w-0">
						{item.reply && <Quote reply={item.reply} />}
						{head && <Name id={me.id} name={me.name} />}
						{content}
						{state}
					</div>
				</>
			)}
		</article>
	);
}
