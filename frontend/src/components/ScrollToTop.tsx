import { t } from '@lingui/core/macro';
import { useSyncExternalStore } from 'react';
import { useLocation } from 'react-router';
import { useStore } from '$lib/react/useStore';
import { authScreenOpen } from '$lib/stores/authScreen';

const THRESHOLD = 150; // px

function onScroll(listener: () => void) {
	window.addEventListener('scroll', listener, { passive: true });
	return () => window.removeEventListener('scroll', listener);
}

// The weather page fills the full width with cards, where the button would cover content;
// tapping the active weather tab in the bottom navigation scrolls up instead.
// On the shopping list that corner belongs to the add bar and its messages.
// The Finanzplan keeps the look of its standalone app; its corners belong to its own buttons.
// Crew fills the screen, its messages scroll in a part of their own.
const PAGES_WITHOUT = ['/weather', '/shopping-list', '/finanzplan', '/crew'];

/** Only on small screens. */
export function ScrollToTop() {
	const { pathname } = useLocation();
	const scrolled = useSyncExternalStore(onScroll, () => window.scrollY > THRESHOLD);
	// The sign-in screen has its own short pages and no navigation
	const signingIn = useStore(authScreenOpen);
	if (signingIn || PAGES_WITHOUT.some((page) => pathname.startsWith(page))) return null;

	return (
		<button
			type="button"
			aria-label={t`Nach oben scrollen`}
			title={t`Nach oben`}
			onClick={() => window.scrollTo({ top: 0, behavior: 'smooth' })}
			className={`md:hidden fixed bottom-24 right-4 z-50 rounded-full bg-blue-600 text-white shadow-lg p-3 transition-all duration-200 focus:outline-none focus:ring-2 focus:ring-blue-400 focus:ring-offset-2 focus:ring-offset-white dark:focus:ring-offset-gray-900 hover:bg-blue-700 ${
				scrolled ? '' : 'opacity-0 pointer-events-none scale-95'
			}`}
		>
			<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" fill="currentColor" className="w-6 h-6">
				<path
					fillRule="evenodd"
					d="M12 3a.75.75 0 01.53.22l7.5 7.5a.75.75 0 11-1.06 1.06L12.75 5.81v14.44a.75.75 0 01-1.5 0V5.81L5.03 11.78a.75.75 0 01-1.06-1.06l7.5-7.5A.75.75 0 0112 3z"
					clipRule="evenodd"
				/>
			</svg>
		</button>
	);
}
