import { t } from '@lingui/core/macro';
import { useState } from 'react';
import { PageLink } from '../ui/PageLink';
import { initial, type NavProps } from './DesktopNav';
import { ThemeMenu, UserMenu } from './menus';
import { NavIcon } from './NavIcon';
import { themeOption } from './themes';

type Props = Omit<NavProps, 'items' | 'isActive'>;

/** The slim bar on top on phones, the modules are in MobileBottomNav. */
export function MobileTopBar({ user, theme, onThemeChange, canInstall, onInstall, onChangePassword, onLogout }: Props) {
	const [open, setOpen] = useState<'theme' | 'user' | null>(null);
	const close = () => setOpen(null);

	return (
		<nav className="chrome-bar md:hidden sticky top-(--call-bar,0px) z-50 border-b pt-(--safe-top)">
			<div className="flex items-center justify-between h-12 px-4">
				<PageLink href="/" className="flex items-center gap-2 group">
					<img src="/icon-192.png" alt="Fulmio" className="h-7 w-7 rounded-lg shadow-sm" />
					<span className="chrome-wordmark text-base">Fulmio</span>
				</PageLink>

				<div className="flex items-center gap-2">
					{canInstall && (
						<button type="button" onClick={onInstall} className="chrome-action p-1.5" aria-label={t`App installieren`}>
							<NavIcon name="install" className="w-4 h-4" />
						</button>
					)}

					<div className="relative">
						<button
							type="button"
							onClick={() => setOpen(open === 'theme' ? null : 'theme')}
							className="chrome-icon-btn flex items-center gap-1 p-2"
							aria-label={t`Theme wechseln`}
						>
							<NavIcon name={themeOption(theme).icon} className="w-4 h-4" />
							<svg className="w-2.5 h-2.5 opacity-50" fill="none" stroke="currentColor" viewBox="0 0 24 24">
								<path strokeLinecap="round" strokeLinejoin="round" strokeWidth="2" d="M19 9l-7 7-7-7" />
							</svg>
						</button>
						{open === 'theme' && (
							<ThemeMenu theme={theme} onSelect={onThemeChange} onClose={close} className="mt-1 w-36 animate-fade-in" itemClass="gap-2" />
						)}
					</div>

					<div className="relative">
						<button
							type="button"
							onClick={() => setOpen(open === 'user' ? null : 'user')}
							className="chrome-avatar w-8 h-8 flex items-center justify-center text-xs font-bold shadow-sm active:scale-95 transition-transform"
							aria-label={t`Profil öffnen`}
						>
							{initial(user)}
						</button>
						{open === 'user' && (
							<UserMenu user={user} onChangePassword={onChangePassword} onLogout={onLogout} onClose={close} className="mt-2 w-52 animate-fade-in" />
						)}
					</div>
				</div>
			</div>
		</nav>
	);
}
