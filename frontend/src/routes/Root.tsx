import { t } from '@lingui/core/macro';
import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { Outlet, ScrollRestoration, useLocation } from 'react-router';
import { chromeOverride, resolveChromeTheme } from '$lib/chromeTheme';
import { language } from '$lib/i18n/language';
import { inviteActive } from '$lib/inviteSession';
import { inApp } from '$lib/native/shell';
import { useStore } from '$lib/react/useStore';
import { AppUpdateNotice } from '../components/AppUpdateNotice';
import { CallDock } from '../components/crew/CallDock';
import { OfflineBanner } from '../components/OfflineBanner';
import { ScrollToTop } from '../components/ScrollToTop';
import { ToastHost } from '../components/ToastHost';
import { UpdateNotice } from '../components/UpdateNotice';

/** What surrounds every page. */
export function Root() {
	const { pathname } = useLocation();

	// Navbar and footer read their appearance from data-chrome on <html> (see styles/chrome.css)
	const chrome = resolveChromeTheme(pathname, useStore(chromeOverride));
	useLayoutEffect(() => {
		document.documentElement.dataset.chrome = chrome;
	}, [chrome]);

	return (
		<>
			<Description />
			<div className="chrome-page min-h-screen">
				<CallDock />
				{/* The finance plan reports "Keine Verbindung" itself in the save status, its appearance stays as in the original. Crew says it above the chat. */}
				{!pathname.startsWith('/finanzplan') && !pathname.startsWith('/crew') && <OfflineBanner />}
				<Outlet />
				{inApp ? <AppUpdateNotice /> : <UpdateNotice />}
				<ScrollToTop />
				{/* The shopping list has its own messages, above its add bar */}
				{!pathname.startsWith('/shopping-list') && <ToastHost />}
			</div>
			<PageAnnouncer pathname={pathname} />
			<ScrollRestoration />
		</>
	);
}

const STRUCTURED_DATA = JSON.stringify({
	'@context': 'https://schema.org',
	'@type': 'WebApplication',
	name: 'Fulmio',
	description:
		t`Wetter, Finanzplan, Einkaufslisten, Kryptokurse, Währungsrechner, Crew, Verbrauchstracker und mehr. Alles in einer privaten App. Kein Tracking, keine Werbung, kostenlos.`,
	applicationCategory: 'UtilitiesApplication',
	operatingSystem: 'Web',
	offers: { '@type': 'Offer', price: '0', priceCurrency: 'EUR' },
	inLanguage: language
});

/** Texts that list all modules are not there for invite links, invitees only see the invited ones. */
function Description() {
	if (useStore(inviteActive)) return <meta name="description" content={t`Fulmio – deine private App. Kein Tracking, keine Werbung, kostenlos.`} />;
	return (
		<>
			<meta
				name="description"
				content={t`Fulmio – Wetter, Finanzplan, Einkaufslisten, Kryptokurse, Währungsrechner, Crew, Verbrauchstracker und mehr. Alles in einer privaten App. Kein Tracking, keine Werbung, kostenlos.`}
			/>
			<meta
				name="keywords"
				content={t`Fulmio, Wetter, Finanzplan, Einkaufsliste, Kryptokurse, Währungsrechner, Crew, Verbrauchstracker, PWA, Progressive Web App, privat, kein Tracking`}
			/>
			<meta property="og:description" content={t`Wetter, Finanzplan, Einkaufslisten, Krypto, Forex, Crew & mehr. 100 % privat, ohne Tracking, kostenlos.`} />
			{createPortal(<script type="application/ld+json" dangerouslySetInnerHTML={{ __html: STRUCTURED_DATA }} />, document.head)}
		</>
	);
}

/**
 * A page change without loading the document says nothing to a screen reader, and the focus
 * stays on a link that is gone. So the title is read out and the focus starts at the top.
 */
function PageAnnouncer({ pathname }: { pathname: string }) {
	const [title, setTitle] = useState('');
	const last = useRef(pathname);

	useEffect(() => {
		if (last.current === pathname) return;
		last.current = pathname;
		const { body, activeElement } = document;
		// A page that has put the focus somewhere itself keeps it
		if (!activeElement || activeElement === body || !activeElement.isConnected) {
			body.tabIndex = -1;
			body.focus({ preventScroll: true });
			body.removeAttribute('tabindex');
		}
		const timer = setTimeout(() => setTitle(document.title), 0);
		return () => clearTimeout(timer);
	}, [pathname]);

	return (
		<div className="sr-only" aria-live="assertive" aria-atomic="true">
			{title}
		</div>
	);
}
