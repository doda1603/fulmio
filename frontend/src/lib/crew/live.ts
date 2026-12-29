import { language } from '../i18n/language';
import type { CrewEvent } from './types';

export type LiveStatus = 'on' | 'connecting' | 'off';

export interface LiveOptions {
	url: string;
	token: () => string | null;
	onEvent: (event: CrewEvent) => void;
	onStatus: (status: LiveStatus) => void;
	/** The server does not accept the token (any more) */
	onDenied: () => void;
	/** For tests */
	open?: (url: string) => WebSocket;
	random?: () => number;
}

/** Reasons for closing, see api/crew_live.go */
const CLOSE_AUTH = 4401;
const CLOSE_FULL = 4429;

const FIRST_RETRY_MS = 500;
const LAST_RETRY_MS = 20_000;
/** After this long in the background a phone has cut the line without anybody noticing. */
const SLEPT_MS = 20_000;
/** Render needs about a minute to wake the server. */
const CONNECT_TIMEOUT_MS = 75_000;

/** What went wrong goes to everybody in the channel at once, in every language. */
export function inOurLanguage(event: CrewEvent, ours: string = language): CrewEvent {
	return 'problems' in event && event.problems?.[ours] ? { ...event, problem: event.problems[ours] } : event;
}

/** Waiting time before the next try: longer each time, and not the same for everybody after a deploy. */
export function retryDelay(attempt: number, random: number): number {
	return Math.round(Math.min(LAST_RETRY_MS, FIRST_RETRY_MS * 2 ** attempt) * (0.6 + 0.4 * random));
}

/** The one connection a device keeps. It comes back on its own, whoever listens catches up on `ready`. */
export function connectLive(options: LiveOptions) {
	const { url, token, onEvent, onStatus, onDenied, open = (address) => new WebSocket(address), random = Math.random } = options;
	let socket: WebSocket | null = null;
	let attempt = 0;
	let timer: ReturnType<typeof setTimeout> | undefined;
	let ready = false;
	let stopped = false;
	let denied = false;
	let hiddenAt = 0;

	function drop() {
		const old = socket;
		socket = null;
		ready = false;
		clearTimeout(timer);
		if (!old) return;
		old.onopen = old.onmessage = old.onclose = old.onerror = null;
		old.close();
	}

	function later() {
		onStatus(navigator.onLine === false ? 'off' : 'connecting');
		clearTimeout(timer);
		timer = setTimeout(start, retryDelay(attempt++, random()));
	}

	function start() {
		drop();
		const secret = token();
		if (stopped || denied || !secret) return;
		onStatus(navigator.onLine === false ? 'off' : 'connecting');
		const current = open(url);
		socket = current;
		timer = setTimeout(() => {
			drop();
			later();
		}, CONNECT_TIMEOUT_MS);
		current.onopen = () => current.send(JSON.stringify({ t: 'auth', token: secret }));
		current.onmessage = (message) => {
			let event: CrewEvent;
			try {
				event = inOurLanguage(JSON.parse(String(message.data)) as CrewEvent);
			} catch {
				return;
			}
			if (event.t === 'ready') {
				clearTimeout(timer);
				ready = true;
				attempt = 0;
				onStatus('on');
			}
			onEvent(event);
		};
		current.onclose = (event) => {
			drop();
			if (event.code === CLOSE_AUTH) {
				denied = true;
				onStatus('off');
				onDenied();
				return;
			}
			if (event.code === CLOSE_FULL) attempt = Math.max(attempt, 5);
			later();
		};
	}

	function wake() {
		if (stopped || denied) return;
		attempt = 0;
		start();
	}

	function onVisibility() {
		if (document.visibilityState === 'hidden') {
			hiddenAt = Date.now();
			return;
		}
		if (!ready || Date.now() - hiddenAt > SLEPT_MS) wake();
	}

	const onOffline = () => onStatus('off');
	document.addEventListener('visibilitychange', onVisibility);
	window.addEventListener('online', wake);
	window.addEventListener('offline', onOffline);
	start();

	return {
		/** Says something once. False if there is no connection, then it is lost. */
		say(frame: object): boolean {
			if (!ready || !socket) return false;
			socket.send(JSON.stringify(frame));
			return true;
		},
		stop() {
			stopped = true;
			document.removeEventListener('visibilitychange', onVisibility);
			window.removeEventListener('online', wake);
			window.removeEventListener('offline', onOffline);
			drop();
		}
	};
}

export type Live = ReturnType<typeof connectLive>;
