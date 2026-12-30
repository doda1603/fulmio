import { t } from '@lingui/core/macro';
import { useState } from 'react';
import { useLocation } from 'react-router';
import { authService, currentUser, type User } from '$lib/authService';
import { hasCrewKeys } from '$lib/crew/identityStore';
import { mayUse } from '$lib/moduleAccess';
import { NAV_ITEMS, sortNavItemsByWidgetOrder, type NavItem } from '$lib/navItems';
import { useStore } from '$lib/react/useStore';
import { get } from '$lib/store';
import { theme as themeStore } from '$lib/stores/theme';
import { ChangePasswordModal } from './navbar/ChangePasswordModal';
import { DesktopNav } from './navbar/DesktopNav';
import { MobileBottomNav } from './navbar/MobileBottomNav';
import { MobileTopBar } from './navbar/MobileTopBar';
import { changeTheme } from './navbar/themes';
import { useAppInstall } from './navbar/useAppInstall';

function isVisible(item: NavItem, user: User | null): boolean {
	if (item.adminOnly && !user?.is_admin) return false;
	if (item.requiresAuth && !user) return false;
	return !item.module || mayUse(user, item.module);
}

/** Keys that lie on no other device are gone with it, only the code brings them back. */
async function logout() {
	const user = get(currentUser);
	const question = t`Auf diesem Gerät liegen deine Schlüssel für verschlüsselte Unterhaltungen in Crew. Abmelden löscht sie. Um den Verlauf wieder zu lesen, brauchst du dann deinen Wiederherstellungscode oder ein anderes Gerät, das schon dabei ist. Trotzdem abmelden?`;
	if (user && (await hasCrewKeys(user.id)) && !confirm(question)) return;
	authService.logout().catch((error: unknown) => console.error('Logout error:', error));
}

/** Navigation of every page: one bar on wide screens, one on top and one at the bottom on phones. */
export function AuthNavbar() {
	const user = useStore(currentUser);
	const theme = useStore(themeStore);
	const { pathname } = useLocation();
	const { canInstall, install } = useAppInstall();
	const [changingPassword, setChangingPassword] = useState(false);

	const items = sortNavItemsByWidgetOrder(
		NAV_ITEMS.filter((item) => isVisible(item, user)),
		user?.dashboard_widget_order
	);
	const isActive = (href: string) => (href === '/' ? pathname === '/' : pathname.startsWith(href));

	const shared = {
		user,
		theme,
		onThemeChange: changeTheme,
		canInstall,
		onInstall: install,
		onChangePassword: () => setChangingPassword(true),
		onLogout: logout
	};

	return (
		<>
			<DesktopNav {...shared} items={items} isActive={isActive} />
			<MobileTopBar {...shared} />
			<MobileBottomNav items={items} isActive={isActive} onLogout={logout} />
			{changingPassword && <ChangePasswordModal onClose={() => setChangingPassword(false)} />}
		</>
	);
}
