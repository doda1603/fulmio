// Push messages that have become pointless: read on another device, answered, hung up. And the
// number at the icon of the app. Used by the page (lib/push/notices.ts) and the service worker.

/** What of Crew still waits for the account (backend models/crew.go, CrewWaitingOf) */
export interface Waiting {
	/** Direct messages, mentions, requests and invitations */
	count: number;
	/** Tags of the push messages that still say something new. Inside a push message only how they begin. */
	tags: readonly string[];
}

/** `calls`: whether `tags` knows of conversations as well. The one inside a push message does not. */
export function isDone(tag: string, tags: readonly string[], calls: boolean): boolean {
	// Weather and the others say themselves how long they hold. That somebody has said yes waits for nothing.
	if (!tag.startsWith('crew-') || tag.startsWith('crew-accepted-')) return false;
	if (tag.startsWith('crew-voice-') && !calls) return false;
	return !tags.some((begin) => tag.startsWith(begin));
}

/** Part of Navigator and WorkerNavigator. Android has none of it, there the system puts a dot of its own. */
interface Badging {
	setAppBadge?: (count: number) => Promise<void>;
	clearAppBadge?: () => Promise<void>;
}

/** Without permission, or as a page in the browser, there is no icon to put it on. */
export async function showBadge(navigator: Badging, count: number): Promise<void> {
	await (count > 0 ? navigator.setAppBadge?.(count) : navigator.clearAppBadge?.())?.catch(() => {});
}
