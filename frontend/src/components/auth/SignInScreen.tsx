import { useEffect, useState, type ComponentProps } from 'react';
import { authService } from '$lib/authService';
import { readInviteToken } from '$lib/inviteSession';
import { authScreenOpen } from '$lib/stores/authScreen';
import { LoadingScreen } from '../LoadingScreen';
import { PageCrash } from '../ui/PageCrash';
import type { AuthPage as Page } from './AuthPage';

type AuthPageComponent = typeof Page;

// The guard sits on every page. Whoever is signed in does not load the sign-in screen, so it
// comes on demand: at once if nobody is signed in.
let AuthPage: AuthPageComponent | null = null;
const loadAuthPage = async () => (AuthPage = (await import('./AuthPage')).AuthPage);
if (typeof window !== 'undefined' && !authService.isLoggedIn()) loadAuthPage().catch(() => {}); // reported below

export function SignInScreen(props: Omit<ComponentProps<AuthPageComponent>, 'inviteToken'>) {
	const [Screen, setScreen] = useState(() => AuthPage);
	const [failure, setFailure] = useState<{ error: unknown } | null>(null);
	const [attempt, setAttempt] = useState(0);
	const [inviteToken] = useState(readInviteToken);

	useEffect(() => {
		authScreenOpen.set(true);
		return () => authScreenOpen.set(false);
	}, []);

	useEffect(() => {
		let current = true;
		loadAuthPage().then(
			(loaded) => {
				if (current) setScreen(() => loaded);
			},
			(error: unknown) => {
				if (current) setFailure({ error });
			}
		);
		return () => {
			current = false;
		};
	}, [attempt]);

	if (Screen) return <Screen {...props} inviteToken={inviteToken} />;
	if (failure) {
		return (
			<PageCrash
				error={failure.error}
				onRetry={() => {
					setFailure(null);
					setAttempt(attempt + 1);
				}}
			/>
		);
	}
	return <LoadingScreen />;
}
