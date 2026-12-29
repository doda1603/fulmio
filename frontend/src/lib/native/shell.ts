/**
 * Whether this page runs in one of the apps for iOS and Android (`mobile/`). There its files lie in
 * the package and come from `capacitor://localhost` or `https://localhost`, without a service worker
 * and without web push. A constant, so the web build drops whatever stands behind it.
 *
 * Every page may load this file, so it must stay small. What needs the system is in start.ts.
 */
export const inApp = import.meta.env.MODE === 'app';

/** Fulmio on the web. Moves together with the domain, see config.ts. */
export const WEB_ORIGIN = 'https://superapp-io32.onrender.com';

/** For links that go to others: the address of the page in the app leads nowhere. */
export const linkOrigin = (): string => (inApp ? WEB_ORIGIN : location.origin);

/** Has an icon of its own, whether from a store or put there by the browser. */
export const runsAsApp = (): boolean =>
	inApp || matchMedia('(display-mode: standalone)').matches || (navigator as Navigator & { standalone?: boolean }).standalone === true;

/** Key for the Cache API. On iOS it takes nothing below `capacitor://`, only http and https. */
export const cacheKey = (path: string, app: boolean = inApp): string => (app ? `https://localhost${path}` : path);
