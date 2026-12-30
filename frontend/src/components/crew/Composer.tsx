import { plural, t } from '@lingui/core/macro';
import { useEffect, useEffectEvent, useLayoutEffect, useRef, useState, useSyncExternalStore, type KeyboardEvent } from 'react';
import { attachedTo } from '$lib/crew/attached';
import { MAX_FILE_BYTES, MAX_FILES, sizeLabel } from '$lib/crew/files';
import { mentionAt, mentionsName } from '$lib/crew/format';
import { agentsInReach } from '$lib/crew/notes';
import { MAX_IMAGES, prepareImage } from '$lib/crew/images';
import { canRecord, micProblem } from '$lib/crew/microphone';
import type { Take } from '$lib/crew/recording';
import type { OutgoingFile, OutgoingImage } from '$lib/crew/session';
import type { AgentRun, ChannelAgent, CrewAgent, CrewMember, CrewMessage, CrewReply } from '$lib/crew/types';
import { errorText } from '$lib/react/errors';
import { useWidth } from '$lib/react/useWidth';
import { revealDelta } from '$lib/ui/keyboardInset';
import { Icon } from '../ui/Icon';
import { useCrew } from './context';
import { useAsked } from './AiConsent';
import { useVeil } from './Filter';
import { AgentFace, Face, KiBadge, nameOf } from './Face';
import { FileLook } from './Files';
import { Recorder } from './Recordings';

const MAX_LENGTH = 4000;

/** Until the keyboard has been measured. With a hardware keyboard none comes. */
const LIFT_MS = 1200;
const TAP_SLOP_PX = 10;
/** The microphone appears where the button for sending has just been: the second tap of a quick finger means nothing */
const TWICE_MS = 700;
const now = () => performance.now();

/**
 * Focuses the field so that the page stays where it is. A field at the lower edge lies where
 * the keyboard will be, and iOS then pushes the whole page away. So the page gets shorter
 * first, to the height the keyboard had last time, as the shopping list does it.
 */
function focusField(field: HTMLTextAreaElement) {
	const root = field.closest('.cw-root');
	if (root && matchMedia('(hover: none)').matches) {
		root.classList.add('cw-lift');
		setTimeout(() => root.classList.remove('cw-lift'), LIFT_MS);
	}
	// The focus only brings up the keyboard when it is new
	if (document.activeElement === field) field.blur();
	field.focus({ preventScroll: true });
}

/** What somebody was writing in a channel, until the page is closed. */
const drafts = new Map<string, string>();

/** The field on screen, for what is put into it from elsewhere */
let onScreen: ((text: string) => void) | null = null;

/** Puts text where the cursor stands in the message being written, with a space around it. */
export const writeInto = (text: string) => onScreen?.(text);

interface Props {
	channelId: string;
	channelName: string;
	members: readonly CrewMember[];
	agents: readonly CrewAgent[];
	channelAgents: readonly ChannelAgent[];
	runs: readonly AgentRun[];
	/** Whether the server can keep attachments */
	canAttach: boolean;
	/** Texts are encrypted here, attachments are not yet */
	openFiles: boolean;
	/** Voice messages for this channel that are not sent yet */
	takes: readonly Take[] | undefined;
	reply: CrewReply | null;
	/** Changes this message instead of writing a new one */
	editing: CrewMessage | null;
	/** A new message is on its way */
	onSent: () => void;
	onDone: () => void;
	onEditLast: () => void;
}

/** The page gives it a new `key` per channel and per edited message. */
export function Composer({ channelId, channelName, members, agents, channelAgents, runs, canAttach, openFiles, takes = [], reply, editing, onSent, onDone, onEditLast }: Props) {
	const { session, me, call, tape, complain } = useCrew();
	/** The channel a voice message is being recorded for. The rest of it changes many times a second. */
	const recorded = useSyncExternalStore(tape.subscribe, () => tape.getView().channel);
	const veil = useVeil();
	const asked = useAsked();
	const draftKey = `${me.id}:${channelId}`;
	const [text, setText] = useState(() => editing?.body ?? drafts.get(draftKey) ?? '');
	const [images, setImages] = useState<OutgoingImage[]>([]);
	const [others, setOthers] = useState<OutgoingFile[]>([]);
	/** Why something was not attached. Stands here and not above everything, where it would cover the attachments. */
	const [refused, setRefused] = useState<readonly string[]>([]);
	const [mention, setMention] = useState<{ from: number; query: string } | null>(null);
	const [chosen, setChosen] = useState(0);
	const [saving, setSaving] = useState(false);
	/** Pictures that are being made smaller. Sending waits, the message would go out without them. */
	const [preparing, setPreparing] = useState(0);
	const field = useRef<HTMLTextAreaElement>(null);
	const names = useRef<HTMLUListElement>(null);
	const [frame, width] = useWidth();
	const files = useRef<HTMLInputElement>(null);
	const tap = useRef<{ x: number; y: number } | null>(null);
	const sentAt = useRef(-Infinity);

	const fits = (name: string) => !!mention && name.toLowerCase().startsWith(mention.query);
	const here = new Set(channelAgents.map((a) => a.agent_id));
	/** Whom @ can call: people, the agents of the channel, then those who would only come for a moment */
	const found = mention
		? [
				...members.filter((m) => m.user_id !== me.id && fits(m.username)).map((m) => ({ id: m.user_id, name: m.username, agent: null, note: '' })),
				...agentsInReach(agents, here, me.id)
					.filter((a) => fits(a.name))
					.sort((a, b) => Number(here.has(b.id)) - Number(here.has(a.id)))
					.map((a) => ({ id: a.id, name: a.name, agent: a, note: here.has(a.id) ? a.description : t`kommt kurz dazu, liest die letzten 12 Nachrichten` }))
			].slice(0, 7)
		: [];
	const working = runs.filter((run) => run.state !== 'failed');
	const busy = working.map((run) => run.label || t`Agent`).join(', ');
	/** Somebody records here, or has done so and not sent it */
	const speaking = !editing && (recorded === channelId || takes.length > 0);
	/** With nothing to send the button is the microphone. Agents cannot listen, so not in an answer to one. */
	const offersVoice = canAttach && !editing && !reply?.agent && text === '' && images.length + others.length + preparing === 0 && canRecord();
	const ready = !saving && preparing === 0 && text.length <= MAX_LENGTH && (text.trim() !== '' || images.length + others.length > 0);

	useLayoutEffect(() => {
		const node = field.current!;
		node.style.height = 'auto';
		node.style.height = `${node.scrollHeight}px`;
		// The lines break elsewhere once the phone is turned or the window gets another size
	}, [text, width]);

	// Moving on with the arrow keys, where not all names fit
	useLayoutEffect(() => {
		const list = names.current;
		const row = list?.children[chosen];
		if (!list || !row) return;
		const box = list.getBoundingClientRect();
		const { top, bottom } = row.getBoundingClientRect();
		list.scrollTop += revealDelta(top, bottom, box.top, box.bottom);
	}, [chosen]);

	// On a phone the keyboard would jump up with every channel
	useEffect(() => {
		if (editing || reply || matchMedia('(hover: hover)').matches) focusField(field.current!);
	}, [editing, reply]);

	// The field comes back, and whoever works with the keys writes on in it
	const spoke = useRef(false);
	useEffect(() => {
		if (spoke.current && !speaking && document.activeElement === document.body && matchMedia('(hover: hover)').matches) field.current!.focus({ preventScroll: true });
		spoke.current = speaking;
	}, [speaking]);

	// Nobody records where the field is gone. What was said so far waits here.
	useEffect(() => () => void tape.finish(), [tape]);

	/** `base`: goes on with that one */
	async function record(base?: Take) {
		if (now() - sentAt.current < TWICE_MS) return;
		setRefused([]);
		if (call.getView().channel) return refuse(t`Während eines Gesprächs lässt sich nichts aufnehmen.`);
		await tape.start(channelId, base).catch((error) => refuse(micProblem(error)));
	}

	function write(next: string, cursor: number) {
		setText(next);
		if (!editing) {
			if (next) drafts.set(draftKey, next);
			else drafts.delete(draftKey);
			session.wrote(next);
		}
		setMention(mentionAt(next, cursor));
		setChosen(0);
	}

	const put = useEffectEvent((piece: string) => {
		const node = field.current!;
		const [before, after] = [text.slice(0, node.selectionStart), text.slice(node.selectionEnd)];
		const start = before && !/\s$/.test(before) ? `${before} ${piece} ` : `${before}${piece} `;
		write(start + after.replace(/^ /, ''), start.length);
		setMention(null);
		requestAnimationFrame(() => {
			focusField(node);
			node.setSelectionRange(start.length, start.length);
		});
	});
	useEffect(() => {
		const mine = (piece: string) => put(piece);
		onScreen = mine;
		return () => {
			if (onScreen === mine) onScreen = null;
		};
	}, []);

	const refuse = (why: string) => setRefused((now) => (now.includes(why) ? now : [...now, why]));

	function attachFiles(list: readonly File[]) {
		const fitting = list.filter((file) => {
			if (file.size > MAX_FILE_BYTES) refuse(t`„${file.name}“ ist zu groß, höchstens ${sizeLabel(MAX_FILE_BYTES)} gehen.`);
			// Also what a folder looks like that somebody drops here
			else if (file.size === 0) refuse(t`„${file.name}“ ist leer.`);
			else return true;
			return false;
		});
		const free = MAX_FILES - others.length;
		if (fitting.length > free) refuse(t`Mehr als ${MAX_FILES} Dateien je Nachricht gehen nicht.`);
		setOthers((now) => [...now, ...fitting.slice(0, MAX_FILES - now.length).map((file) => ({ name: file.name, size: file.size, blob: file }))]);
	}

	async function attach(all: Iterable<File>) {
		const list = [...all];
		setRefused([]);
		const pictures = list.filter((file) => file.type.startsWith('image/'));
		if (list.length > pictures.length) attachFiles(list.filter((file) => !pictures.includes(file)));
		const chosen = pictures.slice(0, MAX_IMAGES - images.length - preparing);
		if (pictures.length > chosen.length) refuse(t`Mehr als ${MAX_IMAGES} Bilder je Nachricht gehen nicht.`);
		setPreparing((n) => n + chosen.length);
		// One after the other, large photos all at once are too much for a phone
		for (const file of chosen) {
			await prepareImage(file).then(
				(image) => setImages((now) => [...now, { ...image, url: URL.createObjectURL(image.blob) }]),
				// A picture this browser does not know still goes as a file
				() => attachFiles([file])
			);
			setPreparing((n) => n - 1);
		}
	}

	// What is dropped anywhere on the page belongs to the message
	const drop = useEffectEvent((event: DragEvent) => {
		if (!event.dataTransfer?.types.includes('Files')) return;
		// Otherwise the browser leaves the page and opens the file
		event.preventDefault();
		if (event.type === 'drop' && canAttach && !editing && !speaking) void attach([...event.dataTransfer.files]);
	});
	useEffect(() => {
		const listen = (event: DragEvent) => drop(event);
		document.addEventListener('dragover', listen);
		document.addEventListener('drop', listen);
		return () => {
			document.removeEventListener('dragover', listen);
			document.removeEventListener('drop', listen);
		};
	}, []);

	function insert(name: string) {
		if (!mention) return;
		const end = field.current!.selectionStart;
		const before = `${text.slice(0, mention.from)}@${name} `;
		write(before + text.slice(end), before.length);
		setMention(null);
		requestAnimationFrame(() => {
			field.current?.focus();
			field.current?.setSelectionRange(before.length, before.length);
		});
	}

	/** Whether an agent will answer, with the rules of the server: by its name, or because it is answered */
	const calls = !editing && (!!reply?.agent || agentsInReach(agents, here, me.id).some((a) => mentionsName(text, a.name)));

	async function submit() {
		if (!ready) return;
		if (calls) asked(() => void deliver(), () => void deliver());
		else await deliver();
	}

	async function deliver() {
		if (!editing) {
			session.send(text, reply ?? undefined, images, others);
			setImages([]);
			setOthers([]);
			setRefused([]);
			write('', 0);
			sent();
			return;
		}
		if (text.trim() === editing.body) return onDone();
		setSaving(true);
		await session.edit(editing, text).then(onDone, (error) => complain(errorText(error, t`Das ließ sich nicht speichern.`)));
		setSaving(false);
	}

	function sent() {
		sentAt.current = now();
		onSent();
		onDone();
	}

	function onKeyDown(event: KeyboardEvent) {
		if (event.nativeEvent.isComposing) return;
		if (found.length > 0) {
			const step = event.key === 'ArrowDown' ? 1 : event.key === 'ArrowUp' ? -1 : 0;
			if (step) {
				event.preventDefault();
				setChosen((chosen + step + found.length) % found.length);
				return;
			}
			if (event.key === 'Enter' || event.key === 'Tab') {
				event.preventDefault();
				insert(found[chosen].name);
				return;
			}
		}
		if (event.key === 'Escape') {
			// Used up here, otherwise the list also goes to its end
			if (mention || reply || editing) event.preventDefault();
			if (mention) setMention(null);
			else if (reply || editing) onDone();
			return;
		}
		if (event.key === 'ArrowUp' && !event.altKey && text === '' && !editing) {
			event.preventDefault();
			onEditLast();
			return;
		}
		// On a phone the return key makes a new line, there is a button for sending
		if (event.key === 'Enter' && !event.shiftKey && matchMedia('(hover: hover)').matches) {
			event.preventDefault();
			void submit();
		}
	}

	return (
		<div className="cw-composer">
			{found.length > 0 && (
				<ul ref={names} className="cw-suggest" aria-label={t`Personen`}>
					{found.map((hit, i) => (
						<li key={hit.id}>
							<button type="button" className="cw-item" aria-current={i === chosen || undefined} onMouseDown={(event) => event.preventDefault()} onClick={() => insert(hit.name)}>
								{hit.agent ? <AgentFace avatar={hit.agent.persona_avatar} size={24} /> : <Face id={hit.id} name={hit.name} size={24} />}
								{hit.name}
								{hit.agent && <KiBadge />}
								<span className="cw-label min-w-0 flex-1 truncate font-normal">{hit.note}</span>
							</button>
						</li>
					))}
				</ul>
			)}
			<div className="cw-box">
				{working.length > 0 && (
					<div className="cw-above">
						<Icon name="robot" className="h-4 w-4" />
						<span className="min-w-0 flex-1 truncate">{plural(working.length, { one: `${busy} arbeitet…`, other: `${busy} arbeiten…` })}</span>
						<button type="button" className="cw-chip" onClick={() => session.stopAgents().catch(() => complain(t`Das Anhalten hat nicht geklappt.`))}>
							{t`Stopp`}
						</button>
					</div>
				)}
				{(reply || editing) && (
					<div className="cw-above">
						<Icon name={editing ? 'pencil-simple' : 'arrow-bend-up-left'} className="h-4 w-4" />
						<span className="min-w-0 flex-1 truncate">{editing ? t`Nachricht bearbeiten` : t`Antwort an ${nameOf(reply!.author_name)}: ${veil(reply!) ?? (reply!.body || attachedTo(reply!))}`}</span>
						<button type="button" className="cw-icon" aria-label={editing ? t`Bearbeiten abbrechen` : t`Antwort abbrechen`} onClick={onDone}>
							<Icon name="x" className="h-4 w-4" />
						</button>
					</div>
				)}
				{images.length + preparing > 0 && (
					<ul className="flex gap-2 overflow-x-auto p-2 pb-0">
						{images.map((image) => (
							<li key={image.url} className="relative shrink-0">
								<img src={image.url} alt={t`Angehängtes Bild`} className="h-20 w-20 rounded-xl object-cover" />
								<button
									type="button"
									className="absolute right-1 top-1 grid h-7 w-7 place-items-center rounded-full bg-black/65 text-white"
									aria-label={t`Bild entfernen`}
									onClick={() => {
										URL.revokeObjectURL(image.url);
										setImages((now) => now.filter((other) => other !== image));
									}}
								>
									<Icon name="x" className="h-3.5 w-3.5" />
								</button>
							</li>
						))}
						{Array.from({ length: preparing }, (_, i) => (
							<li key={`wait-${i}`} className="cw-picture h-20 w-20 shrink-0 animate-pulse" aria-label={t`Bild wird vorbereitet`} />
						))}
					</ul>
				)}
				{others.length > 0 && (
					<ul className="flex flex-wrap gap-2 p-2 pb-0">
						{others.map((file, i) => (
							<li key={`${file.name}-${i}`} className="cw-file">
								<FileLook name={file.name} note={sizeLabel(file.size)}>
									<button type="button" className="cw-icon -mr-1" aria-label={t`${file.name} entfernen`} onClick={() => setOthers((now) => now.filter((other) => other !== file))}>
										<Icon name="x" className="h-4 w-4" />
									</button>
								</FileLook>
							</li>
						))}
					</ul>
				)}
				{refused.length > 0 && (
					<div className="cw-above !items-start" role="alert">
						<Icon name="warning" className="mt-0.5 h-4 w-4 shrink-0" />
						<span className="min-w-0 flex-1 [overflow-wrap:anywhere]">{refused.join(' ')}</span>
						<button type="button" className="cw-icon -my-1.5" aria-label={t`Hinweis schließen`} onClick={() => setRefused([])}>
							<Icon name="x" className="h-4 w-4" />
						</button>
					</div>
				)}
				{openFiles && (speaking || images.length + others.length + preparing > 0) && (
					<div className="cw-above !items-start" role="note">
						<Icon name="lock-simple-open" className="mt-0.5 h-4 w-4 shrink-0" />
						<span className="min-w-0 flex-1">{speaking ? t`Sprachnachrichten sind noch nicht verschlüsselt.` : t`Bilder und Dateien sind noch nicht verschlüsselt.`}</span>
					</div>
				)}
				{speaking && <Recorder takes={takes} reply={reply} onMore={(base) => void record(base)} onSend={sent} onShort={() => refuse(t`Das war zu kurz.`)} />}
				<div className="cw-field" ref={frame} hidden={speaking}>
					{canAttach && !editing && (
						<>
							<input
								ref={files}
								type="file"
								multiple
								hidden
								onChange={(event) => {
									void attach([...(event.target.files ?? [])]);
									event.target.value = '';
								}}
							/>
							<button type="button" className="cw-icon cw-attach" aria-label={t`Bilder und Dateien anhängen`} data-tip={t`Bilder und Dateien anhängen`} onClick={() => files.current?.click()}>
								<Icon name="paperclip" className="h-5 w-5" />
							</button>
						</>
					)}
					<textarea
						ref={field}
						rows={1}
						value={text}
						aria-label={editing ? t`Nachricht bearbeiten` : t`Nachricht an ${channelName}`}
						placeholder={t`Nachricht an ${channelName}`}
						enterKeyHint={editing ? 'done' : 'enter'}
						onChange={(event) => write(event.target.value, event.target.selectionStart)}
						onSelect={(event) => setMention(mentionAt(text, event.currentTarget.selectionStart))}
						onBlur={() => setMention(null)}
						onKeyDown={onKeyDown}
						onTouchStart={(event) => {
							const { clientX: x, clientY: y } = event.touches[0];
							// Chosen already, but without a keyboard: the tap is what brings it up
							const typing = event.currentTarget.closest('[data-keyboard]') !== null;
							tap.current = event.touches.length === 1 && !typing ? { x, y } : null;
						}}
						onTouchEnd={(event) => {
							const { clientX, clientY } = event.changedTouches[0];
							if (!tap.current || Math.hypot(clientX - tap.current.x, clientY - tap.current.y) > TAP_SLOP_PX) return;
							tap.current = null;
							// Otherwise the browser clicks where the field was before it moved
							event.preventDefault();
							focusField(event.currentTarget);
						}}
						onPaste={(event) => {
							const pasted = [...event.clipboardData.files];
							if (pasted.length === 0 || !canAttach || editing) return;
							event.preventDefault();
							void attach(pasted);
						}}
					/>
					{/* Keeps the focus in the field, on a phone the keyboard would close with every message */}
					{offersVoice ? (
						<button type="button" className="cw-send" data-mic="" aria-label={t`Sprachnachricht aufnehmen`} data-tip={t`Sprachnachricht aufnehmen`} onMouseDown={(event) => event.preventDefault()} onClick={() => void record()}>
							<Icon name="microphone" className="h-5 w-5" />
						</button>
					) : (
						<button type="button" className="cw-send" aria-label={editing ? t`Änderung speichern` : t`Senden`} disabled={!ready} onMouseDown={(event) => event.preventDefault()} onClick={() => void submit()}>
							<Icon name={editing ? 'check' : 'paper-plane-tilt'} className="h-5 w-5" />
						</button>
					)}
				</div>
			</div>
			{text.length > MAX_LENGTH - 200 && (
				<p className="cw-note px-3 pt-1" role="status">
					{text.length > MAX_LENGTH ? t`${text.length - MAX_LENGTH} Zeichen zu viel` : t`Noch ${MAX_LENGTH - text.length} Zeichen`}
				</p>
			)}
		</div>
	);
}
