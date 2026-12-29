import { startApp } from './start';
import { i18n } from '@lingui/core';
import { I18nProvider } from '@lingui/react';
import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { RouterProvider } from 'react-router/dom';
import { router } from './router';

/** Draws the app. Only main.tsx imports this file, once the texts are there. */
export function openApp() {
	const { pageChanged } = startApp((url) => void router.navigate(url));
	let path = router.state.location.pathname;
	router.subscribe(({ location }) => {
		if (location.pathname === path) return;
		path = location.pathname;
		pageChanged();
	});

	createRoot(document.getElementById('root')!).render(
		<StrictMode>
			<I18nProvider i18n={i18n}>
				<RouterProvider router={router} />
			</I18nProvider>
		</StrictMode>
	);
}
