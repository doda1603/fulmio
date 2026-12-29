import { t } from '@lingui/core/macro';
import { useNavigate, useSearchParams } from 'react-router';
import { currentUser } from '$lib/authService';
import { useStore } from '$lib/react/useStore';
import { keyboardInset } from '$lib/ui/keyboardInset';
import { AuthGuard } from '../components/AuthGuard';
import { AuthNavbar } from '../components/AuthNavbar';
import { Footer } from '../components/Footer';
import { ModuleGuard } from '../components/ModuleGuard';
import { ShoppingPage } from '../components/shopping/ShoppingPage';
import '../components/shopping/shopping.css';

export function Component() {
	return (
		<>
			<title>{t`Fulmio - Einkaufsliste`}</title>
			<AuthGuard>
				<ModuleGuard module="shopping_list">
					<ShoppingList />
				</ModuleGuard>
			</AuthGuard>
		</>
	);
}

/**
 * keyboardInset keeps --kb and --vv-* on the wrapper: add bar, sheets and toasts read them to
 * stay above the on-screen keyboard, and the bottom navigation in the navbar makes room for it.
 */
function ShoppingList() {
	const [search] = useSearchParams();
	const navigate = useNavigate();

	function showInUrl(listId: string | null) {
		// An answer may arrive when somebody is on another page already
		if (window.location.pathname !== '/shopping-list') return;
		const query = new URLSearchParams(window.location.search);
		if (listId) query.set('list', listId);
		else query.delete('list');
		navigate({ search: query.toString() }, { replace: true, preventScrollReset: true });
	}

	return (
		<div className="sl-root min-h-screen" ref={keyboardInset}>
			<AuthNavbar />
			<ShoppingPage user={useStore(currentUser)} wantedList={search.get('list')} showInUrl={showInUrl} />
			<div className="sl-footer">
				<Footer />
			</div>
		</div>
	);
}
