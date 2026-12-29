import { t } from '@lingui/core/macro';
import { useState } from 'react';
import { currentUser, isAuthenticated } from '$lib/authService';
import { useStore } from '$lib/react/useStore';
import { AccountDeleted, DeleteAccountPage } from '../components/account/DeleteAccountPage';
import { AuthGuard } from '../components/AuthGuard';
import { AuthNavbar } from '../components/AuthNavbar';
import { Footer } from '../components/Footer';

/** The address the stores link to, so it also has to say something to people who are not signed in. */
export function Component() {
	const signedIn = useStore(isAuthenticated);
	const user = useStore(currentUser);
	const [signingIn, setSigningIn] = useState(false);
	const [deleted, setDeleted] = useState(false);

	const page = <DeleteAccountPage user={user} onSignIn={() => setSigningIn(true)} onDeleted={() => setDeleted(true)} />;
	return (
		<>
			<title>{t`Konto löschen | Fulmio`}</title>
			{deleted ? (
				<AccountDeleted />
			) : signedIn || signingIn ? (
				<AuthGuard>
					<AuthNavbar />
					{page}
					<Footer />
				</AuthGuard>
			) : (
				page
			)}
		</>
	);
}
