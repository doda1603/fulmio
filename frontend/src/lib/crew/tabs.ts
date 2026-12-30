import { badgeOf, HOME, placeOf, type Badge } from './servers';
import type { CrewView } from './session';
import type { CrewServer } from './types';

/**
 * On a phone three tabs lead through Crew, on larger screens the bar at the left does. Both change the
 * same place: HOME for the conversations between two people, otherwise the id of a server.
 */
export type Tab = 'chats' | 'servers' | 'you';

/** Places only a phone has: the account itself, and the tab for servers as long as there are none */
export const YOU = 'you';
export const NO_SERVER = 'servers';

export const tabOf = (place: string): Tab => (place === HOME ? 'chats' : place === YOU ? 'you' : 'servers');

interface Whereabouts {
	/** What somebody has picked, if it still counts */
	picked: string | undefined;
	/** Where the open channel belongs */
	home: string | undefined;
	servers: readonly Pick<CrewServer, 'id'>[];
	/** There are tabs on this screen */
	tabs: boolean;
}

/** Where somebody is. What they have picked may be gone, or this screen does not have it. */
export function placeFrom({ picked, home, servers, tabs }: Whereabouts): string {
	const exists = (place: string | undefined): place is string =>
		place === HOME || servers.some((s) => s.id === place) || (tabs && (place === YOU || (place === NO_SERVER && servers.length === 0)));
	return [picked, home].find(exists) ?? servers[0]?.id ?? HOME;
}

/** What the tab for servers opens: the one somebody was on last, if they still are. */
export const serverFor = (last: string | undefined, servers: readonly Pick<CrewServer, 'id'>[]): string => (servers.find((s) => s.id === last) ?? servers[0])?.id ?? NO_SERVER;

type News = Pick<CrewView, 'channels' | 'invitations' | 'requests' | 'reportNews' | 'openReports'>;

/** What is new behind each tab. Together the numbers are those of the bar at the left, and what waits in the settings. */
export function tabNews({ channels, invitations, requests, reportNews, openReports }: News): Record<Tab, Badge> {
	const servers = [...new Set(channels.map(placeOf))].filter((place) => place !== HOME).map((id) => badgeOf(channels, id));
	const chats = badgeOf(channels, HOME);
	return {
		chats: { ...chats, hot: chats.hot + invitations.length + requests.length },
		servers: { unread: servers.some((b) => b.unread), hot: servers.reduce((sum, b) => sum + b.hot, 0) },
		you: { unread: false, hot: reportNews + openReports }
	};
}
