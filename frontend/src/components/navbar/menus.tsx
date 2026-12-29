import { t } from '@lingui/core/macro';
import type { ReactNode } from 'react';
import type { ThemePreference, User } from '$lib/authService';
import { mayChooseLanguage } from '$lib/i18n/language';
import { PageLink } from '../ui/PageLink';
import { NavIcon } from './NavIcon';
import { THEMES } from './themes';

const ITEM = 'chrome-menu-item w-full flex items-center gap-2.5 px-3 py-2 text-sm font-medium';

/** Menu below a button of the navigation. A tap anywhere else closes it. */
function Menu({ className, onClose, children }: { className: string; onClose: () => void; children: ReactNode }) {
	return (
		<>
			<button type="button" className="fixed inset-0 z-40" onClick={onClose} aria-label={t`Menü schließen`} />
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
				<p className="text-xs text-(--chrome-dim) mt-0.5">{user?.is_admin ? t`Administrator` : t`Benutzer`}</p>
			</div>
			<div className="p-1.5">
				{user?.is_admin && (
					<PageLink href="/admin" onClick={onClose} className={ITEM}>
						<NavIcon name="admin" className="w-4 h-4" />
						{t`Admin-Bereich`}
					</PageLink>
				)}
				<PageLink href="/modules" onClick={onClose} className={ITEM}>
					<NavIcon name="modules" className="w-4 h-4" />
					{t`Modulauswahl`}
				</PageLink>
				{mayChooseLanguage(user?.is_admin) && (
					<PageLink href="/einstellungen" onClick={onClose} className={ITEM}>
						<NavIcon name="settings" className="w-4 h-4" />
						{t`Einstellungen`}
					</PageLink>
				)}
				<PageLink href="/benachrichtigungen" onClick={onClose} className={ITEM}>
					<NavIcon name="bell" className="w-4 h-4" />
					{t`Benachrichtigungen`}
				</PageLink>
				<PageLink href="/ki" onClick={onClose} className={ITEM}>
					<NavIcon name="ai" className="w-4 h-4" />
					{t`KI und deine Daten`}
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
					{t`Passwort ändern`}
				</button>
				<PageLink href="/konto-loeschen" onClick={onClose} className={ITEM}>
					<NavIcon name="trash" className="w-4 h-4" />
					{t`Konto löschen`}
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
					{t`Abmelden`}
				</button>
			</div>
		</Menu>
	);
}
