import { t } from '@lingui/core/macro';
import { useEffect, useEffectEvent, useRef, useState, useSyncExternalStore, type CSSProperties, type KeyboardEvent, type PointerEvent } from 'react';
import { draftTrack, trackOf, type Track } from '$lib/crew/player';
import { barsOf, lengthLabel, liveBar, MAX_RECORDING_MS, MIN_RECORDING_MS, placeLabel, wavePath, type Take } from '$lib/crew/recording';
import type { Outgoing } from '$lib/crew/session';
import type { CrewMessage, CrewReply } from '$lib/crew/types';
import { locale } from '$lib/i18n/language';
import { useReducedMotion } from '$lib/react/reducedMotion';
import { slide, usePresence } from '$lib/react/transitions';
import { Icon } from '../ui/Icon';
import { useCrew, useTape } from './context';
import { nameOf } from './Face';

/** What the player does with this one, null as long as it has nothing to do with it. Only the one that plays is drawn again and again. */
function usePlaying(id: string) {
	const { player } = useCrew();
	return useSyncExternalStore(player.subscribe, () => {
		const view = player.getView();
		return view.track?.id === id || view.problem?.id === id ? view : null;
	});
}

const speedLabel = (rate: number) => `${rate.toLocaleString(locale)}×`;

/** Far enough for a word, with the arrow keys */
const STEP_MS = 5000;

/** The picture of the sound. Shows how far it has come, and leads to any place in it. */
function Wave({ track, wave, label, playing }: { track: Track; wave: string; label: string; playing: boolean }) {
	const { player } = useCrew();
	const view = usePlaying(track.id);
	const node = useRef<HTMLDivElement>(null);
	/** Where the finger is, as long as it is down */
	const [held, setHeld] = useState<number | null>(null);
	const here = view?.track ? view.ms : 0;
	const path = wavePath(barsOf(wave));

	// Moved with every picture, drawn anew by React it would stutter
	const paint = useEffectEvent(() => {
		const part = held ?? (view?.track ? player.place() / track.length_ms : 0);
		node.current?.style.setProperty('--at', `${Math.min(1, part) * 100}%`);
	});
	useEffect(() => {
		paint();
		if (!playing) return;
		let frame = 0;
		const next = () => {
			paint();
			frame = requestAnimationFrame(next);
		};
		next();
		return () => cancelAnimationFrame(frame);
	}, [playing, held, here]);

	// Safari lets the list have the finger whatever `touch-action` says, unless the first move is taken away from it
	useEffect(() => {
		const { current } = node;
		let from: Touch | null = null;
		const down = (event: TouchEvent) => void (from = event.touches.length === 1 ? event.touches[0] : null);
		const move = (event: TouchEvent) => {
			if (!from) return;
			const [{ clientX, clientY }] = event.touches;
			// Up or down: from here on it scrolls
			if (Math.abs(clientY - from.clientY) > Math.abs(clientX - from.clientX)) from = null;
			else if (event.cancelable) event.preventDefault();
		};
		current!.addEventListener('touchstart', down, { passive: true });
		current!.addEventListener('touchmove', move, { passive: false });
		return () => {
			current!.removeEventListener('touchstart', down);
			current!.removeEventListener('touchmove', move);
		};
	}, []);

	const partAt = (event: PointerEvent) => {
		const { left, width } = node.current!.getBoundingClientRect();
		return Math.max(0, Math.min(1, (event.clientX - left) / width));
	};

	function onKeyDown(event: KeyboardEvent) {
		const to = { ArrowLeft: here - STEP_MS, ArrowRight: here + STEP_MS, Home: 0, End: track.length_ms }[event.key];
		if (to === undefined || event.altKey || event.metaKey || event.ctrlKey) return;
		event.preventDefault();
		player.seek(track, to);
	}

	const picture = (
		<svg viewBox={`0 0 ${wave.length} 1`} preserveAspectRatio="none" aria-hidden="true">
			<path d={path} />
		</svg>
	);
	return (
		<div
			ref={node}
			className="cw-wave"
			role="slider"
			tabIndex={0}
			aria-label={label}
			aria-valuemin={0}
			aria-valuemax={Math.round(track.length_ms / 1000)}
			aria-valuenow={Math.floor(here / 1000)}
			aria-valuetext={t`${placeLabel(here)} von ${lengthLabel(track.length_ms)}`}
			onKeyDown={onKeyDown}
			onPointerDown={(event) => {
				if (event.button !== 0) return;
				event.currentTarget.setPointerCapture(event.pointerId);
				setHeld(partAt(event));
			}}
			onPointerMove={(event) => held !== null && setHeld(partAt(event))}
			onPointerUp={(event) => {
				if (held === null) return;
				setHeld(null);
				player.seek(track, partAt(event) * track.length_ms);
			}}
			// It became a scroll
			onPointerCancel={() => setHeld(null)}
			// Holding it moves the place, it does not open the actions of the message
			onTouchStart={(event) => event.stopPropagation()}
		>
			{picture}
			<span aria-hidden="true">{picture}</span>
		</div>
	);
}

function Speed() {
	const { player } = useCrew();
	const rate = useSyncExternalStore(player.subscribe, () => player.getView().rate);
	return (
		<button type="button" className="cw-speed" aria-label={t`Tempo ${speedLabel(rate)}, ändern`} data-tip={t`Tempo`} onClick={() => player.faster()}>
			{speedLabel(rate)}
		</button>
	);
}

/** Where it stands and how long it is, and while it plays how fast. */
function Times({ track, active }: { track: Track; active: boolean }) {
	const view = usePlaying(track.id);
	return (
		<span className="cw-voice-times">
			<span>{active ? `${placeLabel(view!.ms)} / ${lengthLabel(track.length_ms)}` : lengthLabel(track.length_ms)}</span>
			{active && <Speed />}
		</span>
	);
}

/** A voice message in the list. */
export function VoiceMessage({ message }: { message: CrewMessage }) {
	const { session, player, me } = useCrew();
	const track = trackOf(message)!;
	const view = usePlaying(track.id);
	const unheard = useSyncExternalStore(session.subscribe, () => session.isUnheard(message));
	const node = useRef<HTMLDivElement>(null);
	const active = !!view?.track;
	const playing = active && view.state === 'playing';
	const who = nameOf(message.author_name);
	const length = lengthLabel(track.length_ms);
	const mine = message.author_id === me.id;
	const label = mine ? t`Deine Sprachnachricht, ${length}` : t`Sprachnachricht von ${who}, ${length}`;

	// Once it is scrolled away, or the list has taken it out, a bar above the messages stands in for it
	useEffect(() => {
		if (!active) return;
		const observer = new IntersectionObserver((entries) => player.see(track.id, entries.at(-1)!.isIntersecting));
		observer.observe(node.current!);
		return () => {
			observer.disconnect();
			player.see(track.id, false);
		};
	}, [active, player, track.id]);

	return (
		<div className="min-w-0 max-w-full" ref={node}>
			<div className="cw-voice" data-new={unheard || undefined}>
				<button type="button" className="cw-play" aria-label={playing ? t`Anhalten` : [label, unheard && t`noch nicht gehört`].filter(Boolean).join(', ')} onClick={() => player.toggle(track)}>
					<PlayIcon state={active ? view.state : null} />
				</button>
				<Wave track={track} wave={track.file!.wave ?? ''} label={label} playing={playing} />
				<Times track={track} active={active} />
			</div>
			{view?.problem && (
				<p className="cw-note mt-1" role="alert">
					{view.problem.text}
				</p>
			)}
		</div>
	);
}

function PlayIcon({ state }: { state: 'loading' | 'playing' | 'paused' | null }) {
	return state === 'loading' ? <span className="cw-spin" /> : <Icon name={state === 'playing' ? 'pause' : 'play'} className="h-5 w-5" />;
}

/** One that is on its way. The ring around its button says how far it has come. */
export function PendingVoice({ item }: { item: Outgoing }) {
	const { session, player } = useCrew();
	const [{ length_ms = 0, wave = '', blob, kept = '' }] = item.files;
	const track = draftTrack({ id: kept, channel: item.channel_id, length_ms, blob });
	const view = usePlaying(kept);
	const active = !!view?.track;
	const playing = active && view.state === 'playing';
	const length = lengthLabel(length_ms);
	return (
		<div className="cw-voice">
			<button
				type="button"
				className="cw-play"
				data-part={item.state !== 'failed' || undefined}
				style={{ '--part': `${(item.progress ?? 0) * 100}%` } as CSSProperties}
				aria-label={playing ? t`Anhalten` : t`Deine Sprachnachricht, ${length}`}
				onClick={() => player.toggle(track)}
			>
				<PlayIcon state={active ? view.state : null} />
			</button>
			<Wave track={track} wave={wave} label={t`Deine Sprachnachricht, ${length}`} playing={playing} />
			<span className="cw-voice-times">
				<span>{active ? `${placeLabel(view.ms)} / ${length}` : length}</span>
				{item.state !== 'failed' && (
					<button type="button" className="cw-speed cw-late" onClick={() => session.takeBack(item.client_id)}>
						{t`Abbrechen`}
					</button>
				)}
			</span>
		</div>
	);
}

/** From here on it says how much is left */
const LAST_MS = 30_000;
/** Longer ones are not thrown away with a single tap */
const PRECIOUS_MS = 8000;
/** As many bars as fit next to each other, the picture keeps its height */
const LIVE_BARS = 40;

interface RecorderProps {
	/** What is recorded already and not sent, the first of them stands here */
	takes: readonly Take[];
	reply: CrewReply | null;
	/** Goes on speaking where that one ends */
	onMore: (base: Take) => void;
	onSend: () => void;
	/** It was only a moment */
	onShort: () => void;
}

/** Stands in place of the field while somebody records, and until it is sent or thrown away. */
export function Recorder({ takes, reply, onMore, onSend, onShort }: RecorderProps) {
	const { session, tape, player } = useCrew();
	const { state, base, ms, levels } = useTape();
	/** What is about to be thrown away. `back`: only what was added to that one. */
	const [asking, setAsking] = useState<{ take: Take; back: Take | null } | null>(null);
	const [take] = takes;
	const track = take && draftTrack(take);
	const view = usePlaying(take?.id ?? '');
	const active = !!take && !!view?.track;
	const playing = active && view.state === 'playing';
	const recording = state !== 'idle';
	const left = MAX_RECORDING_MS - ms;
	const main = useRef<HTMLButtonElement>(null);

	// Whoever works with the keys goes on with them. On a phone nothing may be marked.
	useEffect(() => {
		if (matchMedia('(hover: hover)').matches) main.current?.focus({ preventScroll: true });
	}, [recording]);

	async function send() {
		const ready = recording ? await tape.finish() : takes.slice(0, 1);
		if (ready.length === 0) return onShort();
		for (const [i, one] of ready.entries()) session.sendTake(one, i === 0 ? (reply ?? undefined) : undefined);
		onSend();
	}

	async function discard() {
		if (!recording) return take.length_ms < PRECIOUS_MS ? session.dropTake(take) : setAsking({ take, back: null });
		// Of one that somebody has gone on with only the new part goes
		if (ms - (base?.length_ms ?? 0) < PRECIOUS_MS) return tape.cancel();
		const made = (await tape.finish()).at(-1);
		if (made && made.id !== base?.id) setAsking({ take: made, back: base });
	}

	/** The one before was put away for the longer one, so it comes back in its place. If they were never joined, it is still there. */
	function throwAway({ take, back }: { take: Take; back: Take | null }) {
		if (back && !takes.some((t) => t.id === back.id)) session.keepTake(back, take);
		else session.dropTake(take);
		setAsking(null);
	}

	if (asking && !recording) {
		return (
			<div className="cw-recorder" role="alertdialog" aria-label={t`Aufnahme verwerfen?`}>
				<span className="min-w-0 flex-1 pl-2.5 text-sm font-semibold leading-tight">{asking.back ? t`Nur das neue Stück verwerfen?` : t`${lengthLabel(asking.take.length_ms)} verwerfen?`}</span>
				<button type="button" className="cw-btn" data-kind="plain" onClick={() => setAsking(null)}>
					{t`Behalten`}
				</button>
				<button type="button" className="cw-btn" data-kind="danger" onClick={() => throwAway(asking)}>
					{t`Verwerfen`}
				</button>
			</div>
		);
	}

	return (
		<>
			{reply?.agent && <p className="cw-above">{t`Agenten können Sprachnachrichten nicht hören.`}</p>}
			{!recording && take && take.length_ms >= MAX_RECORDING_MS && <p className="cw-above">{t`Nach zehn Minuten ist Schluss. Sende sie und sprich dann weiter.`}</p>}
			{!recording && takes.length > 1 && <p className="cw-above">{t`Danach kommt noch eine Aufnahme.`}</p>}
			<div className="cw-recorder" role="group" aria-label={t`Sprachnachricht`}>
				<button type="button" className="cw-icon" aria-label={t`Verwerfen`} data-tip={t`Verwerfen`} onClick={() => void discard()}>
					<Icon name="trash" className="h-5 w-5" />
				</button>
				{recording ? (
					<>
						<span className="sr-only" role="status">
							{state === 'on' ? t`Aufnahme läuft` : t`Mikrofon wird geöffnet`}
						</span>
						<span className="cw-rec" data-on={state === 'on' || undefined} aria-hidden="true" />
						<span className="cw-rec-time" data-last={left <= LAST_MS || undefined}>
							{left <= LAST_MS ? t`noch ${placeLabel(left)}` : placeLabel(ms)}
						</span>
						<Live levels={levels} />
						<button ref={main} type="button" className="cw-icon" disabled={state !== 'on'} aria-label={t`Aufnahme beenden und anhören`} data-tip={t`Beenden und anhören`} onClick={() => void tape.finish()} onKeyDown={(event) => {
							if (event.key !== 'Escape') return;
							// Otherwise the list also goes to its end
							event.preventDefault();
							void tape.finish();
						}}>
							<Icon name="stop" className="h-5 w-5" />
						</button>
					</>
				) : (
					take &&
					track && (
						<>
							<button type="button" className="cw-icon" aria-label={playing ? t`Anhalten` : t`Aufnahme anhören`} onClick={() => player.toggle(track)}>
								<PlayIcon state={active ? view.state : null} />
							</button>
							<Wave track={track} wave={take.wave} label={t`Deine Aufnahme`} playing={playing} />
							<span className="cw-rec-time">{active ? placeLabel(view.ms) : lengthLabel(take.length_ms)}</span>
							{MAX_RECORDING_MS - take.length_ms > MIN_RECORDING_MS && (
								<button type="button" className="cw-icon" aria-label={t`Weitersprechen`} data-tip={t`Weitersprechen`} onClick={() => onMore(take)}>
									<Icon name="microphone" className="h-5 w-5" />
								</button>
							)}
						</>
					)
				)}
				<button ref={recording ? undefined : main} type="button" className="cw-send" aria-label={t`Senden`} disabled={state === 'starting'} onClick={() => void send()}>
					<Icon name="paper-plane-tilt" className="h-5 w-5" />
				</button>
			</div>
			{view?.problem && <p className="cw-note px-3 pb-2">{view.problem.text}</p>}
		</>
	);
}

/** Runs along while somebody speaks, the newest at the right. */
function Live({ levels }: { levels: readonly number[] }) {
	const shown = levels.slice(-LIVE_BARS);
	const bars = [...Array<number>(LIVE_BARS - shown.length).fill(0), ...shown.map(liveBar)];
	return (
		<span className="cw-wave" data-live="" aria-hidden="true">
			<svg viewBox={`0 0 ${LIVE_BARS} 1`} preserveAspectRatio="none">
				<path d={wavePath(bars)} />
			</svg>
		</span>
	);
}

/** What still plays although its message is not on screen: further up, or in another channel. */
export function NowPlaying() {
	const { player, goTo } = useCrew();
	const view = useSyncExternalStore(player.subscribe, player.getView);
	const { track, state, ms, seen } = view;
	const [mounted, bar] = usePresence(!!track && track.message > 0 && !seen, slide(useReducedMotion() ? 0 : 180));
	const [last, setLast] = useState(track);
	// On its way out it still says what it was
	if (track && track !== last) setLast(track);
	const shown = track ?? last;
	if (!mounted || !shown) return null;
	const playing = state === 'playing';
	return (
		<div className="cw-callbar" ref={bar} role="group" aria-label={t`Laufende Sprachnachricht`}>
			<button type="button" className="cw-icon" aria-label={playing ? t`Anhalten` : t`Weiterspielen`} onClick={() => track && player.toggle(track)}>
				<PlayIcon state={state} />
			</button>
			<button type="button" className="min-w-0 flex-1 text-left" onClick={() => void goTo(shown.channel, shown.message)}>
				<span className="block truncate text-sm font-semibold">{nameOf(shown.author)}</span>
				<span className="cw-label block truncate font-normal">{`${placeLabel(ms)} / ${lengthLabel(shown.length_ms)}`}</span>
			</button>
			<Speed />
			<button type="button" className="cw-icon" aria-label={t`Beenden`} data-tip={t`Beenden`} onClick={() => player.stop()}>
				<Icon name="x" />
			</button>
		</div>
	);
}
