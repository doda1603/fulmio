import { t } from '@lingui/core/macro';
import { useState } from 'react';
import { activeModuleCount, formatLastActivity, MODULE_TOTAL, selectUsers, summarizeUsers, type UserFilter, type UserSort } from '$lib/adminInsights';
import { adminService, type AdminUser } from '$lib/adminService';
import { failureOf } from '$lib/react/errors';
import { ConfirmSheet } from './ConfirmSheet';
import { LineIcon, NewButton, PageHeader, Segmented, Skeleton, StatTile } from './parts';
import { showError, showToast } from './toast';
import { card, input, muted } from './ui';
import { useList } from './useList';
import { UserSheet } from './UserSheet';

const FILTERS: { value: UserFilter; label: string }[] = [
	{ value: 'all', label: t`Alle` },
	{ value: 'admins', label: t`Admins` },
	{ value: 'inactive', label: t`Inaktiv` }
];
const SORTS: { value: UserSort; label: string }[] = [
	{ value: 'activity', label: t`Zuletzt aktiv` },
	{ value: 'name', label: t`Name` }
];

const DAY_MS = 24 * 60 * 60 * 1000;

function recentlyActive(user: AdminUser): boolean {
	return !!user.last_activity && Date.now() - new Date(user.last_activity).getTime() < DAY_MS;
}

export function AdminUsers({ ownId }: { ownId: string }) {
	const { data: users, loading, reload } = useList<AdminUser[]>(adminService.listUsers, [], t`Benutzer konnten nicht geladen werden`);
	const [search, setSearch] = useState('');
	const [filter, setFilter] = useState<UserFilter>('all');
	const [sort, setSort] = useState<UserSort>('activity');

	/** user null creates a new one */
	const [sheet, setSheet] = useState<{ open: boolean; user: AdminUser | null }>({ open: false, user: null });
	const [toDelete, setToDelete] = useState<AdminUser | null>(null);

	const summary = summarizeUsers(users);
	const visible = selectUsers(users, { search, filter, sort });
	const closeSheet = () => setSheet({ ...sheet, open: false });

	async function onSaved(message: string): Promise<void> {
		await reload();
		closeSheet();
		showToast(message);
	}

	async function confirmDelete(): Promise<void> {
		if (!toDelete) return;
		const problem = await failureOf(() => adminService.deleteUser(toDelete.id), t`Löschen fehlgeschlagen`);
		if (problem) {
			showError(problem);
			return;
		}
		showToast(t`${toDelete.username} gelöscht`);
		setToDelete(null);
		await reload();
	}

	return (
		<>
			<div className="space-y-4 sm:space-y-5">
				<PageHeader title={t({ message: 'Benutzer', context: 'several' })} subtitle={t`Konten, Rechte und Module verwalten`}>
					<NewButton onClick={() => setSheet({ open: true, user: null })} />
				</PageHeader>

				<div className="grid grid-cols-2 gap-3 lg:grid-cols-4 lg:gap-4">
					<StatTile label={t({ message: 'Benutzer', context: 'several' })} value={summary.total} loading={loading} />
					<StatTile label={t`Aktiv, 24 Std.`} value={summary.activeToday} loading={loading} />
					<StatTile label={t`Aktiv, 7 Tage`} value={summary.activeWeek} loading={loading} />
					<StatTile label={t`Admins`} value={summary.admins} loading={loading} />
				</div>

				<div className="flex flex-col gap-2 md:flex-row md:items-center md:justify-between">
					<div className="relative md:w-72">
						<LineIcon className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-gray-400" path="M21 21l-6-6m2-5a7 7 0 11-14 0 7 7 0 0114 0z" />
						<input type="search" className={`${input} !pl-9`} placeholder={t`Benutzer suchen`} aria-label={t`Benutzer suchen`} value={search} onChange={(e) => setSearch(e.target.value)} />
					</div>
					<div className="flex flex-wrap items-center gap-2">
						<Segmented label={t`Filter`} options={FILTERS} value={filter} onChange={setFilter} />
						<Segmented label={t`Sortierung`} options={SORTS} value={sort} onChange={setSort} />
					</div>
				</div>

				<section className={`${card} overflow-hidden`} aria-label={t`Benutzerliste`}>
					<div
						className="hidden grid-cols-[minmax(0,2fr)_minmax(0,1fr)_minmax(0,1fr)_1.25rem] gap-4 border-b border-slate-200 px-4 py-2 text-xs font-medium text-gray-600 md:grid dark:border-[#1a2230] dark:text-gray-400"
						aria-hidden="true"
					>
						<span>{t`Benutzer`}</span>
						<span>{t`Zuletzt aktiv`}</span>
						<span>{t`Module`}</span>
					</div>

					{loading ? (
						<Skeleton count={5} className="space-y-2 p-4" bar="h-11 rounded-xl" />
					) : visible.length === 0 ? (
						<p className={`${muted} m-0 p-6 text-center`}>{users.length === 0 ? t`Noch keine Benutzer.` : t`Niemand passt zu dieser Auswahl.`}</p>
					) : (
						<ul className="m-0 list-none divide-y divide-slate-100 p-0 dark:divide-[#1a2230]">
							{visible.map((user) => (
								<UserRow key={user.id} user={user} isSelf={user.id === ownId} onOpen={() => setSheet({ open: true, user })} />
							))}
						</ul>
					)}
				</section>
			</div>

			<UserSheet
				open={sheet.open}
				user={sheet.user}
				isSelf={sheet.user?.id === ownId}
				onClose={closeSheet}
				onSaved={onSaved}
				onFailed={reload}
				onDelete={(user) => {
					closeSheet();
					setToDelete(user);
				}}
			/>

			<ConfirmSheet
				open={toDelete !== null}
				title={t`Benutzer löschen?`}
				message={t`${toDelete?.username ?? ''} und alle zugehörigen Daten werden endgültig gelöscht.`}
				confirmLabel={t`Endgültig löschen`}
				onConfirm={confirmDelete}
				onClose={() => setToDelete(null)}
			/>
		</>
	);
}

function UserRow({ user, isSelf, onOpen }: { user: AdminUser; isSelf: boolean; onOpen: () => void }) {
	const modules = activeModuleCount(user.module_permissions);
	const lastActivity = formatLastActivity(user.last_activity);
	return (
		<li>
			<button
				type="button"
				onClick={onOpen}
				className="grid w-full grid-cols-[minmax(0,1fr)_auto_1.25rem] items-center gap-3 px-4 py-2.5 text-left transition hover:bg-gray-50 md:grid-cols-[minmax(0,2fr)_minmax(0,1fr)_minmax(0,1fr)_1.25rem] md:gap-4 dark:hover:bg-white/5"
			>
				<span className="flex min-w-0 items-center gap-3">
					<span
						className={`relative flex h-9 w-9 shrink-0 items-center justify-center rounded-full text-sm font-semibold ${
							user.is_admin ? 'bg-indigo-100 text-indigo-800 dark:bg-indigo-500/20 dark:text-indigo-200' : 'bg-gray-100 text-gray-700 dark:bg-gray-700/60 dark:text-gray-200'
						}`}
						aria-hidden="true"
					>
						{user.username.charAt(0).toUpperCase()}
						{recentlyActive(user) && <span className="absolute -bottom-0.5 -right-0.5 h-3 w-3 rounded-full bg-emerald-500 ring-2 ring-white dark:ring-[#0c1118]" />}
					</span>
					<span className="min-w-0">
						<span className="flex items-center gap-1.5">
							<span className="truncate text-sm font-medium text-gray-900 dark:text-gray-100">{user.username}</span>
							{isSelf && <span className={`${muted} shrink-0`}>{t`(du)`}</span>}
						</span>
						<span className={`${muted} flex flex-wrap gap-x-2`}>
							{user.is_admin && <span className="font-medium text-indigo-700 dark:text-indigo-300">{t`Admin`}</span>}
							{user.shares_default_list && <span>{t`Gemeinsame Liste`}</span>}
							<span className="md:hidden">{lastActivity}</span>
						</span>
					</span>
				</span>
				<span className="hidden text-sm text-gray-700 md:block dark:text-gray-300">{lastActivity}</span>
				<span className="flex items-center gap-2 text-xs text-gray-700 dark:text-gray-300" aria-label={t`${modules} von ${MODULE_TOTAL} Modulen`}>
					<span className="hidden h-1.5 flex-1 overflow-hidden rounded-full bg-indigo-100 md:block dark:bg-indigo-500/15" aria-hidden="true">
						<span className="block h-full rounded-full bg-indigo-500" style={{ width: `${(modules / MODULE_TOTAL) * 100}%` }} />
					</span>
					<span className="tabular-nums">
						{modules}/{MODULE_TOTAL}
					</span>
				</span>
				<LineIcon className="h-4 w-4 text-gray-400" path="M9 5l7 7-7 7" />
			</button>
		</li>
	);
}
