import { t } from '@lingui/core/macro';
import { useState } from 'react';
import type { ThemePreference, User } from '$lib/authService';
import type { NavItem } from '$lib/navItems';
import { PageLink } from '../ui/PageLink';
import { ThemeMenu, UserMenu } from './menus';
import { NavIcon } from './NavIcon';
import { themeOption } from './themes';

export interface NavProps {
	user: User | null;
	items: NavItem[];
	isActive: (href: string) => boolean;
	theme: ThemePreference;
	onThemeChange: (theme: ThemePreference) => void;
	canInstall: boolean;
	onInstall: () => void;
	onChangePassword: () => void;
	onLogout: () => void;
}

/** Colors, font and corners come from styles/chrome.css (data-chrome on the <html>) */
export function DesktopNav({ user, items, isActive, theme, onThemeChange, canInstall, onInstall, onChangePassword, onLogout }: NavProps) {
	const [open, setOpen] = useState<'theme' | 'user' | null>(null);
	const { icon, label } = themeOption(theme);
	const close = () => setOpen(null);

	return (
		<nav className="chrome-bar hidden md:block sticky top-(--call-bar,0px) z-50 border-b pt-(--safe-top)">
			<div className="max-w-7xl mx-auto px-4 lg:px-6">
				<div className="flex items-center justify-between h-14">
					<PageLink href="/" className="flex items-center gap-2.5 flex-shrink-0 group">
						<img src="/icon-192.png" alt="Fulmio" className="h-8 w-8 rounded-lg shadow-sm group-hover:shadow-md transition-shadow" />
						<span className="chrome-wordmark text-lg">Fulmio</span>
					</PageLink>

					<div className="flex-1 min-w-0 flex items-center justify-center mx-4">
						<div className="flex items-center gap-0.5 overflow-x-auto scrollbar-hide">
							{items.map((item) => (
								<PageLink
									key={item.href}
									href={item.href}
									aria-current={isActive(item.href) ? 'page' : undefined}
									className="chrome-link chrome-label relative flex items-center gap-1.5 px-3 py-1.5 whitespace-nowrap"
								>
									<NavIcon name={item.icon} className="w-4 h-4" />
									<span className="hidden lg:inline">{item.label}</span>
								</PageLink>
							))}
						</div>
					</div>

					<div className="flex items-center gap-2 flex-shrink-0">
						{canInstall && (
							<button type="button" onClick={onInstall} className="chrome-action flex items-center gap-1.5 px-3 py-1.5 text-xs">
								<NavIcon name="install" className="w-3.5 h-3.5" />
								<span>{t`Installieren`}</span>
							</button>
						)}

						<div className="relative">
							<button
								type="button"
								onClick={() => setOpen(open === 'theme' ? null : 'theme')}
								className="chrome-icon-btn flex items-center gap-1.5 px-2.5 py-1.5"
								aria-label={t`Theme wechseln`}
							>
								<NavIcon name={icon} className="w-4 h-4" />
								<span className="chrome-label hidden lg:inline">{label}</span>
								<svg className="w-3 h-3 opacity-50" fill="none" stroke="currentColor" viewBox="0 0 24 24">
									<path strokeLinecap="round" strokeLinejoin="round" strokeWidth="2" d="M19 9l-7 7-7-7" />
								</svg>
							</button>
							{open === 'theme' && <ThemeMenu theme={theme} onSelect={onThemeChange} onClose={close} className="mt-1 w-40" itemClass="gap-2.5" />}
						</div>

						<div className="relative">
							<button type="button" onClick={() => setOpen(open === 'user' ? null : 'user')} className="chrome-icon-btn flex items-center gap-2 pl-2 pr-3 py-1.5">
								<div className="chrome-avatar w-7 h-7 flex items-center justify-center text-xs font-bold shadow-sm">{initial(user)}</div>
								<span className="text-sm font-medium text-(--chrome-ink) hidden lg:inline">{user?.username ?? ''}</span>
							</button>
							{open === 'user' && <UserMenu user={user} onChangePassword={onChangePassword} onLogout={onLogout} onClose={close} className="mt-1 w-48" />}
						</div>
					</div>
				</div>
			</div>
		</nav>
	);
}

export function initial(user: User | null): string {
	return (user?.username ?? '?')[0].toUpperCase();
}
