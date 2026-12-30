import { useEffect, useEffectEvent, useLayoutEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { useNavigate } from 'react-router';
import { authService, currentUser } from '$lib/authService';
import { config } from '$lib/config';
import { financePlanPush } from '$lib/financePlanPush';
import { holdUpdate } from '$lib/pwa/appUpdate';
import { get } from '$lib/store';
import { Finanzplan, gemerkteDarstellung, istDunkel } from './financePlan/Finanzplan';
import css from './financePlan/finanzplan.css?raw';
import './financePlan/fonts.css';
import { kontoVon } from './financePlan/konto';
import { createFinanzplan, type Finanzplan as Plan } from './financePlan/plan';

// Background like --bg in the stylesheet, per color scheme
const BG = { dark: '#0d1b1e', light: '#e9ede6' };

/** The fonts are files; until they are there (briefly at most), only the background is shown */
function fontsReady(): Promise<unknown> {
	if (!document.fonts?.load) return Promise.resolve();
	const loads = ["500 26px 'Bodoni Moda'", "italic 500 26px 'Bodoni Moda'", "600 15px 'Manrope'"].map((f) => document.fonts.load(f).catch(() => null));
	return Promise.race([Promise.all(loads), new Promise((r) => setTimeout(r, 1500))]);
}

const themeColor = () => document.querySelector<HTMLMetaElement>('meta[name="theme-color"]');

/** Page background (visible when pulling past the edge), browser bar and frame follow the finance plan */
function paintPage(dark: boolean) {
	const html = document.documentElement, meta = themeColor();
	const bg = dark ? BG.dark : BG.light;
	html.style.backgroundColor = bg;
	document.body.style.backgroundColor = bg;
	if (meta) meta.content = bg;
	// The frame in the finance plan look (chrome.css) follows the same color scheme
	html.dataset.chromeScheme = dark ? 'dark' : 'light';
}

/** Remembers what the page looked like before and returns the way back there */
function rememberPage(): () => void {
	const html = document.documentElement, { body } = document, meta = themeColor();
	const before = { html: html.style.backgroundColor, body: body.style.backgroundColor, meta: meta?.content ?? null, chromeScheme: html.dataset.chromeScheme };
	return () => {
		html.style.backgroundColor = before.html;
		body.style.backgroundColor = before.body;
		if (meta && before.meta !== null) meta.content = before.meta;
		if (before.chromeScheme === undefined) delete html.dataset.chromeScheme;
		else html.dataset.chromeScheme = before.chromeScheme;
	};
}

/** A click on a Fulmio link ("Zu Fulmio" in the dialogs): where to, otherwise null */
function appLink(event: MouseEvent): string | null {
	if (event.defaultPrevented || event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return null;
	const link = event.target instanceof Element ? event.target.closest<HTMLAnchorElement>('a[href]') : null;
	if (!link || link.origin !== location.origin || link.hasAttribute('download') || (link.target && link.target !== '_self')) return null;
	return link.pathname + link.search + link.hash;
}

/*
 * The finance plan lives in a Shadow DOM: its stylesheet is that of the standalone app, Tailwind and global.css of
 * Fulmio do not reach it, and it does not reach Fulmio. That way it looks exactly like the original. It is rendered
 * in the same React tree, through a portal.
 */
export function FinancePlan() {
	const host = useRef<HTMLDivElement>(null);
	const [dunkel, setDunkel] = useState(() => istDunkel(gemerkteDarstellung()));
	/** The opened plan with the shadow root it lives in */
	const [offen, setOffen] = useState<{ plan: Plan; root: ShadowRoot } | null>(null);
	const [geladen, setGeladen] = useState(false);
	const navigate = useNavigate();
	const goTo = useEffectEvent((path: string) => void navigate(path));

	// Open dialogs (password, noted code) exist only in memory: after an app update the page
	// does not reload by itself here, it only shows the notice.
	useEffect(() => holdUpdate(), []);

	// Before the first paint, otherwise the wrong background flashes when coming and going
	useLayoutEffect(() => {
		// Start at the top like the standalone page: after signing in in the same tab, the scroll position of the
		// sign-in form would otherwise remain, and the header would be hidden.
		window.scrollTo(0, 0);
		return rememberPage();
	}, []);
	useLayoutEffect(() => paintPage(dunkel), [dunkel]);

	useEffect(() => {
		const element = host.current!;
		// Links in the Shadow DOM are ordinary <a>, without this each one would reload the whole app
		const onClick = (event: Event) => {
			const path = appLink(event as MouseEvent);
			if (path === null) return;
			event.preventDefault();
			goTo(path);
		};
		let plan: Plan | null = null, alive = true;
		void fontsReady().then(async () => {
			if (!alive) return;
			// Only now: with the Shadow DOM the placeholder disappears
			const root = element.shadowRoot ?? element.attachShadow({ mode: 'open' });
			root.addEventListener('click', onClick);
			const user = get(currentUser) ?? authService.getUser();
			plan = createFinanzplan({
				root,
				apiBaseUrl: config.apiBaseUrl,
				getToken: () => authService.getToken(),
				userId: user?.id ?? '',
				konto: kontoVon({ id: user?.id ?? '', username: user?.username ?? '' }),
				navigate: (path) => goTo(path),
				onSessionExpired: () => void authService.getCurrentUser(),
				push: financePlanPush,
			});
			setOffen({ plan, root });
			await plan.speicher.start();
			if (alive) setGeladen(true);
		});
		return () => {
			alive = false;
			plan?.destroy();
			element.shadowRoot?.removeEventListener('click', onClick);
		};
	}, []);

	return (
		<div className="fp-host" ref={host} data-theme={dunkel ? 'dark' : 'light'}>
			{/* Has no slot in the Shadow DOM, so it is only visible until the finance plan is there */}
			<div className="min-h-screen" style={{ background: dunkel ? BG.dark : BG.light }} />
			{offen &&
				createPortal(
					<>
						<style>{css}</style>
						<Finanzplan plan={offen.plan} geladen={geladen} onDunkel={setDunkel} />
					</>,
					offen.root
				)}
		</div>
	);
}
