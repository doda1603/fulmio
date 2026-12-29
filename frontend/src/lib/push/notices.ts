/**
 * Keeps push messages and the number at the icon true to what has been read, on whichever device.
 * A browser only takes push messages that show something, so nobody can call a phone in a pocket
 * just to tidy up: it does so with the next message, and as soon as somebody opens the app.
 */
import { authService, authToken, currentUser } from '$lib/authService';
import { config } from '$lib/config';
import type { CrewView } from '$lib/crew/session';
import { mayUse } from '$lib/moduleAccess';
import { afterBackendWake } from '$lib/net/backendWake';
import { isDone, showBadge, type Waiting } from '$lib/pwa/notices';
import { get } from '$lib/store';
import { readEnvironment } from './way';

type State = Pick<CrewView, 'status' | 'channels' | 'invitations' | 'requests' | 'voices' | 'openId'>;

/** The part of the session of Crew this takes */
export interface NoticeSource {
	getView: () => State;
	subscribe: (listener: () => void) => () => void;
}

export interface NoticeDeps {
	/** Null without an answer */
	ask: () => Promise<Waiting | null>;
	shown: () => Promise<readonly Notification[]>;
	badge: (count: number) => void;
}

/** The same the server counts, from what the page of Crew knows anyway. */
export function waitingIn({ channels, invitations, requests, voices }: Omit<State, 'status' | 'openId'>, me: string): Waiting {
	const tags: string[] = [];
	let count = invitations.length + requests.length;
	for (const channel of channels) {
		const { id, kind, notify, unread, mentions, closed } = channel;
		const people = voices[id] ?? [];
		if (people.length > 0 && !people.some((p) => p.user_id === me)) tags.push(`crew-voice-${id}`);
		if (notify === 'none' || closed || unread === 0) continue;
		tags.push(`crew-${id}`);
		count += kind === 'direct' ? unread : mentions;
	}
	for (const { server_id } of invitations) tags.push(`crew-invitation-${server_id}`);
	for (const { from_id } of requests) tags.push(`crew-request-${from_id}`);
	return { count, tags };
}

/** Tells a message from the one that has taken its place meanwhile. */
const nameOf = ({ tag, data }: Notification) => `${tag} ${(data as { at?: number } | null)?.at ?? ''}`;

export function createNotices({ ask, shown, badge }: NoticeDeps) {
	async function close(which: (notice: Notification) => boolean) {
		for (const notice of await shown()) if (which(notice)) notice.close();
	}

	return {
		/** Asks the server: at the start, and when somebody comes back to the app. */
		async refresh(): Promise<void> {
			// What comes in while the server counts is newer than its answer
			const before = new Set((await shown()).map(nameOf));
			const waiting = await ask();
			if (!waiting) return;
			badge(waiting.count);
			await close((notice) => before.has(nameOf(notice)) && isDone(notice.tag, waiting.tags, true));
		},

		/** While Crew runs it knows first. Returns how to stop. */
		follow(source: NoticeSource, me: string): () => void {
			let last: Waiting | null = null;
			let seen: State | null = null;
			return source.subscribe(() => {
				const view = source.getView();
				// What the device remembers is old, only the server knows what is unread
				if (view.status !== 'ready') return;
				const before = seen;
				if (before && before.channels === view.channels && before.invitations === view.invitations && before.requests === view.requests && before.voices === view.voices && before.openId === view.openId) return;
				seen = view;
				const now = waitingIn(view, me);
				if (now.count !== last?.count) badge(now.count);
				// Only what has just been dealt with. What the page has not heard of yet may be news.
				const gone = new Set(last?.tags.filter((tag) => !now.tags.includes(tag)));
				if (view.openId && view.openId !== before?.openId) gone.add(`crew-accepted-${view.openId}`);
				last = now;
				if (gone.size > 0) void close(({ tag }) => gone.has(tag));
			});
		},

		/** Nothing of an account stays on the screen of a device it has signed out of. */
		async clear(): Promise<void> {
			badge(0);
			await close(() => true);
		}
	};
}

async function ask(): Promise<Waiting | null> {
	// Without the module nothing of it waits any more
	if (!mayUse(get(currentUser), 'crew')) return { count: 0, tags: [] };
	try {
		const response = await fetch(`${config.apiBaseUrl}/crew/waiting`, { headers: authService.getAuthHeaders() });
		return response.ok ? ((await response.json()) as Waiting) : null;
	} catch {
		return null;
	}
}

export const notices = createNotices({
	ask,
	shown: async () => {
		if (!('serviceWorker' in navigator)) return [];
		return (await navigator.serviceWorker.getRegistration())?.getNotifications?.() ?? [];
	},
	badge: (count) => void showBadge(navigator, count)
});

/** Between two questions. Whoever comes back sooner waits for the rest of it, but is not forgotten. */
const PAUSE_MS = 10_000;

/** Called once from start.ts. */
export function watchNotices(): void {
	let last = -PAUSE_MS;
	let timer: ReturnType<typeof setTimeout> | undefined;

	function check() {
		const { permission, standalone } = readEnvironment();
		// Neither messages nor an icon: nothing to keep true
		if (!authService.getToken() || (permission !== 'granted' && !standalone)) return;
		clearTimeout(timer);
		// Not in the way of what the page loads for itself
		timer = setTimeout(() => {
			last = performance.now();
			void afterBackendWake(notices.refresh);
		}, Math.max(1000, last + PAUSE_MS - performance.now()));
	}

	let token: string | null = null;
	authToken.subscribe((next) => {
		if (next === token) return;
		token = next;
		check();
	});
	document.addEventListener('visibilitychange', () => {
		if (document.visibilityState === 'visible') check();
	});
}
