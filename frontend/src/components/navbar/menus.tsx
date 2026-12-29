import type { ReactNode } from 'react';
import type { ThemePreference, User } from '$lib/authService';
import { PageLink } from '../ui/PageLink';
import { NavIcon } from './NavIcon';

const THEMES: { value: ThemePreference; label: string; icon: string }[] = [
	{ value: 'light', label: 'Hell', icon: 'sun' },
	{ value: 'dark', label: 'Dunkel', icon: 'moon' },
	{ value: 'system', label: 'System', icon: 'system' }
];

export const themeOption = (theme: ThemePreference) => THEMES.find((option) => option.value === theme) ?? THEMES[2];

const ITEM = 'chrome-menu-item w-full flex items-center gap-2.5 px-3 py-2 text-sm font-medium';

/** Menu below a button of the navigation. A tap anywhere else closes it. */
function Menu({ className, onClose, children }: { className: string; onClose: () => void; children: ReactNode }) {
	return (
		<>
			<button type="button" className="fixed inset-0 z-40" onClick={onClose} aria-label="Menü schließen" />
			<div className={`chrome-menu absolute right-0 z-50 overflow-hidden ${className}`}>{children}</div>
		</>
	);
}

interface ThemeMenuProps {
	theme: ThemePreference;
	onSelect: (theme: ThemePreference) => void;
	onClose: () => void;
	className: string;
	itemClass: string;
}

export function ThemeMenu({ theme, onSelect, onClose, className, itemClass }: ThemeMenuProps) {
	return (
		<Menu className={className} onClose={onClose}>
			<div className="p-1">
				{THEMES.map((option) => (
					<button
						key={option.value}
						type="button"
						onClick={() => {
							onClose();
							onSelect(option.value);
						}}
						data-active={theme === option.value}
						className={`chrome-menu-item w-full flex items-center ${itemClass} px-3 py-2 text-sm font-medium`}
					>
						<NavIcon name={option.icon} className="w-4 h-4" />
						{option.label}
						{theme === option.value && (
							<svg className="w-3.5 h-3.5 ml-auto text-(--chrome-accent)" fill="none" stroke="currentColor" viewBox="0 0 24 24">
								<path strokeLinecap="round" strokeLinejoin="round" strokeWidth="2.5" d="M5 13l4 4L19 7" />
							</svg>
						)}
					</button>
				))}
			</div>
		</Menu>
	);
}

interface UserMenuProps {
	user: User | null;
	onChangePassword: () => void;
	onLogout: () => void;
	onClose: () => void;
	className: string;
}

export function UserMenu({ user, onChangePassword, onLogout, onClose, className }: UserMenuProps) {
	return (
		<Menu className={className} onClose={onClose}>
			<div className="chrome-divider px-4 py-3 border-b">
				<p className="text-sm font-semibold text-(--chrome-ink)">{user?.username ?? ''}</p>
				<p className="text-xs text-(--chrome-dim) mt-0.5">{user?.is_admin ? 'Administrator' : 'Benutzer'}</p>
			</div>
			<div className="p-1.5">
				{user?.is_admin && (
					<PageLink href="/admin" onClick={onClose} className={ITEM}>
						<NavIcon name="admin" className="w-4 h-4" />
						Admin-Bereich
					</PageLink>
				)}
				<PageLink href="/modules" onClick={onClose} className={ITEM}>
					<NavIcon name="modules" className="w-4 h-4" />
					Modulauswahl
				</PageLink>
				<PageLink href="/benachrichtigungen" onClick={onClose} className={ITEM}>
					<NavIcon name="bell" className="w-4 h-4" />
					Benachrichtigungen
				</PageLink>
				<PageLink href="/ki" onClick={onClose} className={ITEM}>
					<NavIcon name="ai" className="w-4 h-4" />
					KI und deine Daten
				</PageLink>
				<button
					type="button"
					onClick={() => {
						onClose();
						onChangePassword();
					}}
					className={ITEM}
				>
					<NavIcon name="lock" className="w-4 h-4" />
					Passwort ändern
				</button>
				<PageLink href="/konto-loeschen" onClick={onClose} className={ITEM}>
					<NavIcon name="trash" className="w-4 h-4" />
					Konto löschen
				</PageLink>
			</div>
			<div className="chrome-divider border-t p-1.5">
				<button
					type="button"
					onClick={() => {
						onClose();
						onLogout();
					}}
					className={`chrome-menu-item chrome-menu-item-danger ${ITEM.replace('chrome-menu-item ', '')}`}
				>
					<NavIcon name="logout" className="w-4 h-4" />
					Abmelden
				</button>
			</div>
		</Menu>
	);
}
