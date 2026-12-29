/**
 * What the built page may load and talk to (Content-Security-Policy). Should somebody ever manage to slip a script into
 * the page, the browser does not run it, and nothing can be sent to an address that is not listed here.
 *
 * vite.config.ts writes it into index.html, so it reaches everybody together with the code it belongs to. Whoever calls a
 * new service adds it here, csp.test.ts compares the list with the source. Whoever runs a server of their own names it
 * in VITE_API_URL.
 *
 * `frame-ancestors` does not work this way, only as a header of the server.
 */

/** The API of fulmio itself. A build for another server names that one instead. */
export const API_ORIGIN = 'https://superapp-backend-2zm5.onrender.com';

/** One on this computer, for a build that is opened here */
export const LOCAL_API = 'http://localhost:8089';

/** Services the page asks itself, without the server in between */
export const OUTSIDE = [
	'https://api.open-meteo.com',
	'https://air-quality-api.open-meteo.com',
	'https://archive-api.open-meteo.com',
	'https://ensemble-api.open-meteo.com',
	'https://geocoding-api.open-meteo.com',
	'https://marine-api.open-meteo.com',
	'https://previous-runs-api.open-meteo.com',
	'https://satellite-api.open-meteo.com',
	'https://nominatim.openstreetmap.org',
	// Map below the radar, and the heights of the mountains
	'https://basemaps.cartocdn.com',
	'https://s3.amazonaws.com'
];

const withSockets = (origin: string) => [origin, origin.replace(/^http/, 'ws')];

/** `api`: another server the page is built for (VITE_API_URL, or `scripts/build.mjs --api` in mobile/) */
export function contentSecurityPolicy(api?: string): string {
	const servers = [...new Set([api ? new URL(api).origin : API_ORIGIN, LOCAL_API])];
	return Object.entries({
		'default-src': ["'self'"],
		'script-src': ["'self'"],
		// The finance plan brings its stylesheet along in a <style>, and some elements carry a style of their own
		'style-src': ["'self'", "'unsafe-inline'"],
		// blob: pictures and files of Crew. data: clouds and rain come from the server that way
		'img-src': ["'self'", 'data:', 'blob:', 'https://basemaps.cartocdn.com', 'https://s3.amazonaws.com'],
		'media-src': ["'self'", 'blob:'],
		// The map loads its pictures with fetch, also those that are data: and blob:
		'connect-src': ["'self'", 'data:', 'blob:', ...servers.flatMap(withSockets), ...OUTSIDE],
		'object-src': ["'none'"],
		'frame-src': ["'none'"],
		'base-uri': ["'none'"],
		'form-action': ["'self'"]
	})
		.map(([name, sources]) => `${name} ${sources.join(' ')}`)
		.join('; ');
}
