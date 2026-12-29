import { writable } from '../store';

/**
 * True while the sign-in screen (auth/AuthPage.tsx) is open. AuthGuard shows it on any route, so page-based
 * checks (like ScrollToTop's) cannot see it.
 */
export const authScreenOpen = writable(false);
