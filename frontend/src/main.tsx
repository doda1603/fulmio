import { startApp } from './start';
// Before the components, so that their own styles win over the general ones
import './styles/global.css';
import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { RouterProvider } from 'react-router/dom';
import { router } from './router';

// Before the first page is drawn, it may already want to share or keep the screen on
if (import.meta.env.MODE === 'app') (await import('./lib/native/start')).startNative();

const { pageChanged } = startApp((url) => void router.navigate(url));
let path = router.state.location.pathname;
router.subscribe(({ location }) => {
	if (location.pathname === path) return;
	path = location.pathname;
	pageChanged();
});

createRoot(document.getElementById('root')!).render(
	<StrictMode>
		<RouterProvider router={router} />
	</StrictMode>
);
