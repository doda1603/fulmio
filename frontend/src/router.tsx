import { createBrowserRouter, matchRoutes, type RouteObject } from 'react-router';
import type { Area } from '$lib/i18n/areas';
import { loadTexts } from '$lib/i18n/loadTexts';
import { setPreload } from '$lib/router/preload';
import { NotFound } from './routes/NotFound';
import { Root } from './routes/Root';
import { RouteError } from './routes/RouteError';

type LoadPage = () => Promise<Pick<RouteObject, 'Component' | 'element'>>;

// Every page is a file of its own and comes when somebody opens it.
const admin = (page: 'overview' | 'users' | 'invites' | 'finanzplan' | 'status'): LoadPage => async () => {
	await loadTexts('admin');
	const { AdminRoute } = await import('./routes/admin');
	return { element: <AdminRoute page={page} /> };
};

/** Page of a module that has files of its own for its texts */
const inArea =
	(area: Area, load: LoadPage): LoadPage =>
	async () => {
		await loadTexts(area);
		return load();
	};

const PAGES: Record<string, LoadPage> = {
	'/': () => import('./routes/home'),
	'/weather': inArea('weather', () => import('./routes/weather')),
	'/courses': inArea('courses', () => import('./routes/courses')),
	'/forex': inArea('forex', () => import('./routes/forex')),
	'/finanzplan': inArea('financePlan', () => import('./routes/finanzplan')),
	'/crew': inArea('crew', () => import('./routes/crew')),
	'/crew/einladung/:code': inArea('crew', () => import('./routes/crew')),
	// OpenRouter leads back here, see RETURN_PATH in lib/crew/serverAi.ts
	'/crew/openrouter': inArea('crew', () => import('./routes/crew')),
	'/verbrauch': inArea('consumption', () => import('./routes/verbrauch')),
	'/shopping-list': inArea('shopping', () => import('./routes/shopping-list')),
	'/shopping-list/join/:code': inArea('shopping', () => import('./routes/shopping-list-join')),
	'/modules': () => import('./routes/modules'),
	'/einstellungen': () => import('./routes/settings'),
	'/benachrichtigungen': () => import('./routes/notifications'),
	'/ki': () => import('./routes/ai-consent'),
	// The stores link to these as well
	'/impressum': inArea('legal', () => import('./routes/imprint')),
	'/datenschutz': inArea('legal', () => import('./routes/privacy')),
	'/lizenzen': inArea('legal', () => import('./routes/licenses')),
	'/nutzungsbedingungen': inArea('legal', () => import('./routes/terms')),
	// People pass these two on, must not change either
	'/android': inArea('getApp', () => import('./routes/android')),
	'/computer': inArea('getApp', () => import('./routes/computer')),
	// Named in the entries of the app stores, must not change
	'/konto-loeschen': () => import('./routes/delete-account'),
	'/admin': admin('overview'),
	'/admin/users': admin('users'),
	'/admin/invites': admin('invites'),
	'/admin/finanzplan': admin('finanzplan'),
	'/admin/status': admin('status')
};

const pages: RouteObject[] = Object.entries(PAGES).map(([path, load]) => ({ path, lazy: load }));

export const router = createBrowserRouter([
	{
		Component: Root,
		// Until the first page is there: nothing, as the page itself comes within moments
		HydrateFallback: () => null,
		children: [{ ErrorBoundary: RouteError, children: [...pages, { path: '*', Component: NotFound }] }]
	}
]);

setPreload((href) => {
	const { pathname } = new URL(href, window.location.href);
	const path = matchRoutes(pages, pathname)?.at(-1)?.route.path;
	// Nobody waits for it. If it fails, the click tries again and says so.
	if (path) PAGES[path]().catch(() => {});
});
