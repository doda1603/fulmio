import { isAuthenticated } from '$lib/authService';
import { useStore } from '$lib/react/useStore';
import { AuthNavbar } from '../components/AuthNavbar';
import { Footer } from '../components/Footer';
import { Licenses } from '../components/legal/Licenses';

/** Open to everybody, also without an account: the licenses ask for it. */
export function Component() {
	const signedIn = useStore(isAuthenticated);
	return (
		<>
			<title>Open Source | Fulmio</title>
			{signedIn && <AuthNavbar />}
			<Licenses />
			<Footer />
		</>
	);
}
