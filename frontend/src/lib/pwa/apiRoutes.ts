/**
 * What must never come from a copy, neither in the service worker nor in the apps
 * (lib/native/offlineCopies.ts). Everything else of the API may be a little old without a connection.
 */
const NEVER = [
	// The token is a secret in the URL, and the status must be fresh
	'/api/auth/invite/',
	// The page keeps its own copy. An old answer undid what was checked off since: on a slow
	// connection the item jumped back to "open".
	'/api/shopping-lists',
	// The page has its own copy and compares versions, a stale answer would look like a conflict
	'/api/finance-plan',
	// The page compares its subscription with this answer. An old one would switch push off or bring
	// settings back that somebody has just changed.
	'/api/push',
	// What a private channel holds must not lie in a cache nobody can clear channel by channel. The
	// page keeps its own copy and drops it when somebody leaves (lib/crew/deviceCache.ts).
	'/api/crew'
];

const NEVER_EXACT = new Set([
	// The cache is keyed by URL, not by token, and answered a slow request with the previous account
	// (name, modules, admin menu). Offline, authService falls back to the user it stored itself.
	'/api/auth/me',
	'/api/shopping-list',
	// Decides whether an app may go on (lib/native/appVersion.ts). A slip there must be over as soon as it is corrected.
	'/api/app/versions',
	// Radar nowcast, thunderstorm cells and warnings: stale data is worse than none, offline the page
	// falls back to the model
	'/api/weather/nowcast',
	'/api/weather/nowcast/map',
	'/api/weather/clouds/map',
	'/api/weather/thunderstorm-cells',
	'/api/weather/warnings',
	'/api/weather/station',
	'/api/weather/calibration'
]);

export const neverCached = (pathname: string): boolean => NEVER_EXACT.has(pathname) || NEVER.some((prefix) => pathname.startsWith(prefix));
