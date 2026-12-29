// What the service worker does with a message, apart from the calls to the browser, and the words
// it exchanges with an open page. Used by both sides (service-worker.ts, lib/push/pushHere.ts).

/** Worker → page: show this address. The page confirms on the port, otherwise the worker loads it. */
export interface OpenMessage {
	type: 'OPEN';
	url: string;
}

/** Worker → page: the test message with this mark has arrived. */
export interface ArrivedMessage {
	type: 'PUSH_TEST';
	mark: string;
}

/** Worker → page: the browser has replaced or dropped the subscription. */
export interface ChangedMessage {
	type: 'PUSH_CHANGED';
}

export type WorkerMessage = OpenMessage | ArrivedMessage | ChangedMessage;

/** Only addresses of the app itself, "//host" would be somebody else's. */
export function ownPath(url: unknown): string {
	return typeof url === 'string' && /^\/(?![/\\])/.test(url) ? url : '/';
}

export interface ShownNotification {
	title: string;
	options: NotificationOptions & { data: { url: string; test?: string; at: number } };
	/** Number at the icon of the app from now on, null leaves it alone */
	count: number | null;
	/** Tags still worth showing, null if the server did not say */
	waiting: string[] | null;
}

const text = (value: unknown, otherwise: string) => (typeof value === 'string' && value ? value : otherwise);

/** The notification for what the server has sent. There always has to be one: Safari takes push away from whoever stays silent. */
export function notificationOf(raw: string | null | undefined, now = Date.now()): ShownNotification {
	let data: Record<string, unknown> = {};
	try {
		const parsed: unknown = JSON.parse(raw ?? '');
		if (parsed && typeof parsed === 'object') data = parsed as Record<string, unknown>;
	} catch {
		data = { body: raw };
	}
	const extra = data.data && typeof data.data === 'object' ? data.data : {};
	const tag = text(data.tag, '');
	return {
		title: text(data.title, 'Fulmio'),
		options: {
			body: text(data.body, 'Neue Nachricht'),
			icon: text(data.icon, '/icon-192.png'),
			// Android paints it in one colour from its shape, a full square would stay a square
			badge: '/badge-96.png',
			data: { ...extra, url: ownPath(data.url), at: now },
			// The newest message of a channel replaces the one before, and rings all the same
			...(tag ? { tag, renotify: true } : {}),
			...{ vibrate: [100, 50, 100] }
		},
		count: Number.isSafeInteger(data.app_badge) ? Math.max(0, data.app_badge as number) : null,
		waiting: Array.isArray(data.waiting) ? data.waiting.filter((entry) => typeof entry === 'string') : null
	};
}

interface OpenPage {
	url: string;
	focused: boolean;
	visibilityState: DocumentVisibilityState;
}

/** The open page that should show `path`: the one that is there already, else the one somebody looks at. */
export function pickPage<T extends OpenPage>(pages: readonly T[], path: string): T | undefined {
	const target = new URL(path, 'https://app');
	const rank = (page: T) => {
		const url = new URL(page.url);
		const there = url.pathname === target.pathname;
		return (there && url.search === target.search ? 8 : 0) + (there ? 4 : 0) + (page.focused ? 2 : 0) + (page.visibilityState === 'visible' ? 1 : 0);
	};
	return pages.reduce<T | undefined>((best, page) => (best && rank(best) >= rank(page) ? best : page), undefined);
}
