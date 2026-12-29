import { currentUser } from '$lib/authService';
import { useStore } from '$lib/react/useStore';
import { AdminApp, type AdminPage } from '../components/admin/AdminApp';
import { AuthGuard } from '../components/AuthGuard';
import { AuthNavbar } from '../components/AuthNavbar';
import { Footer } from '../components/Footer';
import '../components/admin/admin.css';

const TITLES: Record<AdminPage, string> = {
	overview: 'Admin – Übersicht',
	users: 'Admin – Benutzer',
	invites: 'Admin – Einladungen',
	finanzplan: 'Admin – Finanzplan',
	status: 'Admin – System'
};

export function AdminRoute({ page }: { page: AdminPage }) {
	const user = useStore(currentUser);
	return (
		<>
			<title>{TITLES[page]}</title>
			<AuthGuard>
				<AuthNavbar />
				<div className="admin-surface overflow-x-clip">
					<AdminApp page={page} userId={user?.id ?? ''} isAdmin={!!user?.is_admin} />
					<Footer />
				</div>
			</AuthGuard>
		</>
	);
}
