import { t } from '@lingui/core/macro';
import { startTransition, useActionState, useState } from 'react';
import { formatLastActivity } from '$lib/adminInsights';
import { adminService, type AdminUser, type ModulePermissions } from '$lib/adminService';
import { USERNAME_MIN, weakness } from '$lib/authForm';
import { SELECTABLE_MODULES } from '$lib/moduleCatalog';
import { locale } from '$lib/i18n/language';
import { failureOf } from '$lib/react/errors';
import { BottomSheet, SheetBody, SheetFooter, SheetHeader } from '../ui/BottomSheet';
import { AllOrNone, Segmented, SheetError, SwitchRow } from './parts';
import { btnDanger, btnPrimary, btnSecondary, input, label } from './ui';

interface Props {
	open: boolean;
	/** null creates a new user */
	user: AdminUser | null;
	isSelf: boolean;
	onClose: () => void;
	onSaved: (message: string) => Promise<void>;
	/** A save that stopped halfway: some of it may have got through */
	onFailed: () => Promise<void>;
	onDelete: (user: AdminUser) => void;
}

type Tab = 'account' | 'modules';

const TABS: { value: Tab; label: string }[] = [
	{ value: 'account', label: t`Konto` },
	{ value: 'modules', label: t`Module` }
];

interface Fields {
	username: string;
	password: string;
	isAdmin: boolean;
	isShared: boolean;
	permissions: ModulePermissions;
}

function withAllModules(permissions: ModulePermissions | undefined, on: boolean): ModulePermissions {
	const next = { ...permissions } as ModulePermissions;
	for (const m of SELECTABLE_MODULES) next[m.key] = on;
	return next;
}

function fieldsOf(user: AdminUser | null): Fields {
	return {
		username: user?.username ?? '',
		password: '',
		isAdmin: user?.is_admin ?? false,
		isShared: user?.shares_default_list ?? false,
		permissions: user?.module_permissions ?? withAllModules(undefined, true)
	};
}

function mistakeIn({ username, password }: Fields, creating: boolean): string | null {
	if (username.trim().length < USERNAME_MIN) return t`Der Benutzername braucht mindestens ${USERNAME_MIN} Zeichen.`;
	if (creating && !password) return t`Bitte ein Passwort vergeben.`;
	return password ? weakness(password, username) : null;
}

/** Sends only what is different, one request each. Returns whether there was anything. */
async function saveChanges(user: AdminUser, { username, password, isAdmin, isShared, permissions }: Fields): Promise<boolean> {
	const renamed = username.trim() !== user.username;
	const before = user.module_permissions;
	const steps: (() => Promise<unknown>)[] = [];
	if (renamed || password) steps.push(() => adminService.updateUser(user.id, { ...(renamed && { username: username.trim() }), ...(password && { password }) }));
	if (isAdmin !== !!user.is_admin) steps.push(() => adminService.setUserAdmin(user.id, isAdmin));
	if (isShared !== !!user.shares_default_list) steps.push(() => adminService.setUserSharesDefaultList(user.id, isShared));
	if (SELECTABLE_MODULES.some((m) => !!permissions[m.key] !== (before ? !!before[m.key] : true))) steps.push(() => adminService.setModulePermissions(user.id, permissions));
	for (const step of steps) await step();
	return steps.length > 0;
}

export function UserSheet({ open, ...form }: Props) {
	return (
		<BottomSheet open={open} onClose={form.onClose}>
			<UserForm {...form} />
		</BottomSheet>
	);
}

function UserForm({ user, isSelf, onClose, onSaved, onFailed, onDelete }: Omit<Props, 'open'>) {
	const [tab, setTab] = useState<Tab>('account');
	const [fields, setFields] = useState(() => fieldsOf(user));
	const set = (change: Partial<Fields>) => setFields({ ...fields, ...change });

	async function send(): Promise<void> {
		if (user) {
			const changed = await saveChanges(user, fields);
			await onSaved(changed ? t`Änderungen gespeichert` : t`Keine Änderungen`);
		} else {
			await adminService.createUser(fields.username.trim(), fields.password, fields.isAdmin, { shares_default_list: fields.isShared });
			await onSaved(t`Benutzer angelegt`);
		}
	}

	const [error, save, saving] = useActionState(async () => {
		const mistake = mistakeIn(fields, user === null);
		if (mistake) {
			setTab('account');
			return mistake;
		}
		const problem = await failureOf(send, t`Speichern fehlgeschlagen`);
		if (problem) onFailed();
		return problem;
	}, null);

	return (
		<>
			<SheetHeader
				title={user ? user.username : t`Neuer Benutzer`}
				description={user ? `${t`Dabei seit ${new Date(user.created_at).toLocaleDateString(locale)}`} · ${formatLastActivity(user.last_activity)}` : undefined}
			/>
			<SheetBody>
				{user && (
					<div className="mb-3">
						<Segmented label={t`Bereich`} options={TABS} value={tab} onChange={setTab} />
					</div>
				)}

				<SheetError message={saving ? null : error} />

				{tab === 'account' ? (
					<div className="space-y-3">
						<div>
							<label htmlFor="user-name" className={label}>
								{t`Benutzername`}
							</label>
							<input id="user-name" className={input} value={fields.username} onChange={(e) => set({ username: e.target.value })} autoComplete="off" autoCapitalize="none" spellCheck={false} />
						</div>
						<div>
							<label htmlFor="user-password" className={label}>
								{user ? t`Neues Passwort (leer = unverändert)` : t`Passwort`}
							</label>
							<input id="user-password" className={input} type="password" value={fields.password} onChange={(e) => set({ password: e.target.value })} autoComplete="new-password" />
							{user && fields.password && <p className="mt-1.5 text-xs text-gray-500 dark:text-gray-400">{t`Verschlüsselte Nachrichten gehen danach erst wieder auf, wenn die Person ihren Recovery-Code eingibt oder sich an einem Gerät anmeldet, das sie noch lesen kann.`}</p>}
						</div>
						<div className="-mx-3">
							<SwitchRow
								title={t`Administrator`}
								hint={isSelf ? t`Du kannst dir die Rechte nicht selbst nehmen` : t`Voller Zugriff auf diesen Bereich`}
								checked={fields.isAdmin}
								disabled={isSelf}
								onChange={(isAdmin) => set({ isAdmin })}
							/>
							<SwitchRow title={t`Gemeinsame Einkaufsliste`} hint={t`Sieht die geteilte Hauptliste wie ein Admin`} checked={fields.isShared} onChange={(isShared) => set({ isShared })} />
						</div>
						{user && !isSelf && (
							<button type="button" className={`${btnDanger} -ml-3.5`} onClick={() => onDelete(user)}>
								{t`Benutzer löschen`}
							</button>
						)}
					</div>
				) : (
					<>
						<div className="flex items-center justify-between gap-3 pb-1">
							<p className="m-0 text-sm text-gray-600 dark:text-gray-400">{t`Vom Admin erlaubte Module`}</p>
							<div className="flex shrink-0 gap-1">
								<AllOrNone onPick={(all) => set({ permissions: withAllModules(fields.permissions, all) })} />
							</div>
						</div>
						<div className="-mx-3">
							{SELECTABLE_MODULES.map((module) => (
								<SwitchRow
									key={module.key}
									title={module.name}
									icon={module.icon}
									checked={!!fields.permissions[module.key]}
									onChange={(on) => set({ permissions: { ...fields.permissions, [module.key]: on } })}
								/>
							))}
						</div>
					</>
				)}
			</SheetBody>
			<SheetFooter>
				<button type="button" className={btnSecondary} onClick={onClose}>
					{t`Abbrechen`}
				</button>
				<button type="button" className={btnPrimary} onClick={() => startTransition(save)} disabled={saving}>
					{saving ? t`Speichert …` : user ? t`Speichern` : t`Anlegen`}
				</button>
			</SheetFooter>
		</>
	);
}
