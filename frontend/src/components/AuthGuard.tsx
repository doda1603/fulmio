import { useEffect, useState, type ReactNode } from 'react';
import { authService, isAuthenticated } from '$lib/authService';
import { endInviteMode } from '$lib/inviteSession';
import { useStore } from '$lib/react/useStore';
import { SignInScreen } from './auth/SignInScreen';
import { LoadingScreen } from './LoadingScreen';

/** Reason why the last session ended, left behind by authService. Read once. */
function takeNotice(): string | null {
	const info = localStorage.getItem('auth_info');
	if (info) localStorage.removeItem('auth_info');
	return info;
}

/** Shows the page to whoever is signed in, everybody else the sign-in screen, on every route. */
export function AuthGuard({ children }: { children: ReactNode }) {
	const signedIn = useStore(isAuthenticated);
	// With a stored user the page is there at once and the token is checked behind it: a slow or
	// failing network never holds up the start. A token without a user must be checked first.
	const [checking, setChecking] = useState(() => authService.isLoggedIn() && !authService.getUser());
	/** The check says no, whatever the stores say */
	const [refused, setRefused] = useState(false);
	/** Somebody has just registered and is signed in, but has to write down the code first */
	const [installGuide, setInstallGuide] = useState(false);
	const [notice, setNotice] = useState<string | null>(null);

	const [wasSignedIn, setWasSignedIn] = useState(signedIn);
	if (wasSignedIn !== signedIn) {
		setWasSignedIn(signedIn);
		if (signedIn && !installGuide) setRefused(false);
	}

	useEffect(() => {
		if (!authService.isLoggedIn()) return;
		let current = true;
		void authService.getCurrentUser().then((user) => {
			if (!current) return;
			setChecking(false);
			if (user) {
				endInviteMode();
				return;
			}
			setNotice((last) => takeNotice() ?? last);
			setRefused(true);
		});
		return () => {
			current = false;
		};
	}, []);

	// Ends the session while a page is open (a module got a 401), the reason is above the form
	// just like at the start. Once signed in again it no longer holds.
	useEffect(
		() =>
			isAuthenticated.subscribe((now) => {
				// authService leaves the reason right around the change, before or after it
				queueMicrotask(() => {
					if (now) setNotice(null);
					else setNotice((last) => takeNotice() ?? last);
				});
			}),
		[]
	);

	if (checking) return <LoadingScreen />;
	if (!signedIn || refused || installGuide) {
		return (
			<SignInScreen
				notice={notice}
				onLoginSuccess={() => {
					setRefused(false);
					setInstallGuide(false);
					// Otherwise the page opens where the form was scrolled to
					window.scrollTo({ top: 0, behavior: 'instant' });
				}}
				onShowInstallGuide={() => setInstallGuide(true)}
			/>
		);
	}
	return children;
}
