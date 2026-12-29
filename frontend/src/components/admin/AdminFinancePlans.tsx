import { t } from '@lingui/core/macro';
import { useState, useTransition } from 'react';
import { adminService, type AdminUser } from '$lib/adminService';
import { financePlanAdminService, type FinancePlanAdmin } from '$lib/financePlanService';
import { locale } from '$lib/i18n/language';
import { failureOf } from '$lib/react/errors';
import { ConfirmSheet } from './ConfirmSheet';
import { LineIcon, NewButton, PageHeader, Skeleton, StatusPill } from './parts';
import { PlanSheet } from './PlanSheet';
import { showError, showToast } from './toast';
import { btnDanger, btnSecondary, card, input, muted } from './ui';
import { useList } from './useList';

interface Data {
	plans: FinancePlanAdmin[];
	/** By name */
	users: AdminUser[];
}

interface Member {
	user_id: string;
	username: string;
}

async function loadAll(): Promise<Data> {
	const [plans, users] = await Promise.all([financePlanAdminService.listPlans(), adminService.listUsers()]);
	return { plans, users: users.toSorted((a, b) => a.username.localeCompare(b.username, locale)) };
}

function savedState(plan: FinancePlanAdmin): string {
	if (!plan.data_updated_at || plan.data_bytes === 0) return t`noch leer`;
	const kb = Math.max(1, Math.round(plan.data_bytes / 1024));
	const day = new Date(plan.data_updated_at).toLocaleDateString(locale);
	return t`zuletzt gespeichert ${day} · ${kb} KB verschlüsselt`;
}

export function AdminFinancePlans() {
	const { data, loading, reload } = useList<Data>(loadAll, { plans: [], users: [] }, t`Finanzpläne konnten nicht geladen werden`);
	const { plans, users } = data;

	/** plan null creates a new one */
	const [sheet, setSheet] = useState<{ open: boolean; plan: FinancePlanAdmin | null }>({ open: false, plan: null });
	const [toDelete, setToDelete] = useState<FinancePlanAdmin | null>(null);
	const [toRemove, setToRemove] = useState<{ plan: FinancePlanAdmin; member: Member } | null>(null);

	/** Each person belongs to at most one plan. */
	const planOf = new Map(plans.flatMap((p) => p.members.map((m) => [m.user_id, p] as const)));
	const closeSheet = () => setSheet({ ...sheet, open: false });

	async function confirmRemove(): Promise<void> {
		if (!toRemove) return;
		const { plan, member } = toRemove;
		const problem = await failureOf(() => financePlanAdminService.removeMember(plan.id, member.user_id), t`Entfernen fehlgeschlagen`);
		if (problem) {
			showError(problem);
			return;
		}
		showToast(t`${member.username} entfernt`);
		setToRemove(null);
		await reload();
	}

	async function confirmDelete(): Promise<void> {
		if (!toDelete) return;
		const problem = await failureOf(() => financePlanAdminService.deletePlan(toDelete.id), t`Löschen fehlgeschlagen`);
		if (problem) {
			showError(problem);
			return;
		}
		showToast(t`„${toDelete.name}“ gelöscht`);
		setToDelete(null);
		await reload();
	}

	return (
		<>
			<div className="space-y-4 sm:space-y-5">
				<PageHeader
					title={t`Finanzpläne`}
					subtitle={t`Wer welchen Finanzplan teilt. Die Pläne sind verschlüsselt, du siehst nur Namen, Mitglieder und Größe. Wer neu dazukommt, braucht das Finanzplan-Passwort der anderen.`}
				>
					<NewButton onClick={() => setSheet({ open: true, plan: null })} />
				</PageHeader>

				{loading ? (
					<Skeleton count={2} className="grid gap-3 lg:grid-cols-2" bar="h-44 rounded-2xl" />
				) : plans.length === 0 ? (
					<p className={`${card} ${muted} m-0 p-6 text-center`}>{t`Noch keine Finanzpläne. Ein Plan entsteht, sobald jemand das Modul zum ersten Mal öffnet, oder hier mit „Neu“.`}</p>
				) : (
					<ul className="m-0 grid list-none gap-3 p-0 lg:grid-cols-2 lg:gap-4">
						{plans.map((plan) => (
							<PlanCard
								key={plan.id}
								plan={plan}
								users={users}
								planOf={planOf}
								onChanged={reload}
								onRemove={(member) => setToRemove({ plan, member })}
								onEdit={() => setSheet({ open: true, plan })}
								onDelete={() => setToDelete(plan)}
							/>
						))}
					</ul>
				)}
			</div>

			<PlanSheet
				open={sheet.open}
				plan={sheet.plan}
				users={users.filter((u) => !planOf.has(u.id))}
				onClose={closeSheet}
				onSaved={(message) => {
					closeSheet();
					showToast(message);
					reload();
				}}
			/>

			<ConfirmSheet
				open={toRemove !== null}
				title={t`Mitglied entfernen?`}
				message={t`${toRemove?.member.username ?? ''} sieht „${toRemove?.plan.name ?? ''}“ dann nicht mehr. Der Plan selbst bleibt unverändert. Wer das Finanzplan-Passwort kennt, könnte eine früher heruntergeladene Kopie aber weiter lesen.`}
				confirmLabel={t`Entfernen`}
				onConfirm={confirmRemove}
				onClose={() => setToRemove(null)}
			/>

			<ConfirmSheet
				open={toDelete !== null}
				title={t`Finanzplan löschen?`}
				message={t`„${toDelete?.name ?? ''}“ wird mit allen Daten und Sicherungen endgültig gelöscht. Das lässt sich nicht rückgängig machen.`}
				confirmLabel={t`Endgültig löschen`}
				typeToConfirm={toDelete?.name}
				onConfirm={confirmDelete}
				onClose={() => setToDelete(null)}
			/>
		</>
	);
}

interface PlanCardProps {
	plan: FinancePlanAdmin;
	users: AdminUser[];
	planOf: Map<string, FinancePlanAdmin>;
	onChanged: () => Promise<void>;
	onRemove: (member: Member) => void;
	onEdit: () => void;
	onDelete: () => void;
}

function PlanCard({ plan, users, planOf, onChanged, onRemove, onEdit, onDelete }: PlanCardProps) {
	const [chosen, setChosen] = useState('');
	const [adding, startAdding] = useTransition();

	/** Anyone without the module never sees the plan. */
	const locked = plan.members.filter((m) => {
		const permissions = users.find((u) => u.id === m.user_id)?.module_permissions;
		return permissions && !permissions.finance_plan;
	});

	async function addMember(): Promise<void> {
		const problem = await failureOf(() => financePlanAdminService.addMember(plan.id, chosen), t`Hinzufügen fehlgeschlagen`);
		if (problem) {
			showError(problem);
			return;
		}
		setChosen('');
		showToast(t`Mitglied hinzugefügt`);
		await onChanged();
	}

	return (
		<li className={`${card} flex flex-col gap-3 p-4`}>
			<div className="flex items-start gap-3">
				<span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-gray-100 text-xl dark:bg-gray-800" aria-hidden="true">
					{plan.icon || '🧭'}
				</span>
				<div className="min-w-0 flex-1">
					<h2 className="m-0 truncate text-sm font-semibold text-gray-900 dark:text-gray-100">{plan.name}</h2>
					<p className={`${muted} m-0`}>{savedState(plan)}</p>
				</div>
			</div>

			{plan.members.length === 0 ? (
				<div>
					<StatusPill tone="warning" label={t`Niemand sieht diesen Plan`} />
				</div>
			) : (
				<>
					<ul className="m-0 flex list-none flex-wrap gap-1.5 p-0" aria-label={t`Mitglieder`}>
						{plan.members.map((member) => (
							<li key={member.user_id} className="inline-flex items-center gap-1 rounded-full bg-gray-100 py-0.5 pl-3 pr-0.5 text-sm text-gray-800 dark:bg-gray-800 dark:text-gray-200">
								{member.username}
								<button
									type="button"
									className="flex h-7 w-7 items-center justify-center rounded-full text-gray-500 transition hover:bg-red-100 hover:text-red-700 dark:text-gray-400 dark:hover:bg-red-500/20 dark:hover:text-red-300"
									aria-label={t`${member.username} entfernen`}
									disabled={adding}
									onClick={() => onRemove(member)}
								>
									<LineIcon className="h-3.5 w-3.5" width={2.5} path="M6 18L18 6M6 6l12 12" />
								</button>
							</li>
						))}
					</ul>
					{locked.map((member) => (
						<div key={member.user_id}>
							<StatusPill tone="warning" label={t`${member.username}: Modul Finanzplan noch nicht freigeschaltet`} />
						</div>
					))}
				</>
			)}

			<div className="flex gap-2">
				<select className={`${input} min-w-0 flex-1`} aria-label={t`Person hinzufügen`} value={chosen} onChange={(e) => setChosen(e.target.value)}>
					<option value="">{t`Person hinzufügen …`}</option>
					{users
						.filter((user) => planOf.get(user.id)?.id !== plan.id)
						.map((user) => {
							const other = planOf.get(user.id);
							return <option key={user.id} value={user.id} disabled={!!other}>{other ? t`${user.username} (in „${other.name}“)` : user.username}</option>;
						})}
				</select>
				<button type="button" className={btnSecondary} disabled={!chosen || adding} onClick={() => startAdding(addMember)}>
					{t`Hinzufügen`}
				</button>
			</div>

			<div className="-mb-1.5 mt-auto flex justify-end gap-1">
				<button type="button" className={`${btnSecondary} !border-0 !bg-transparent !py-1.5`} disabled={adding} onClick={onEdit}>
					{t`Bearbeiten`}
				</button>
				<button type="button" className={`${btnDanger} !py-1.5`} disabled={adding} onClick={onDelete}>
					{t`Löschen`}
				</button>
			</div>
		</li>
	);
}
