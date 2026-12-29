import { t } from '@lingui/core/macro';
import { startTransition, useActionState, useState } from 'react';
import type { AdminUser } from '$lib/adminService';
import { financePlanAdminService, type FinancePlanAdmin } from '$lib/financePlanService';
import { failureOf } from '$lib/react/errors';
import { BottomSheet, SheetBody, SheetFooter, SheetHeader } from '../ui/BottomSheet';
import { SheetError } from './parts';
import { btnPrimary, btnSecondary, input, label } from './ui';

interface Props {
	open: boolean;
	/** null creates a new one */
	plan: FinancePlanAdmin | null;
	/** Who can still join a plan */
	users: AdminUser[];
	onClose: () => void;
	onSaved: (message: string) => void;
}

const ICONS = ['🏡', '👫', '💑', '👨‍👩‍👧', '🏖️', '🐶', '🌿', '💞'];

export function PlanSheet({ open, ...form }: Props) {
	return (
		<BottomSheet open={open} onClose={form.onClose}>
			<PlanForm {...form} />
		</BottomSheet>
	);
}

function PlanForm({ plan, users, onClose, onSaved }: Omit<Props, 'open'>) {
	const [name, setName] = useState(plan?.name ?? t({ message: 'Gemeinsam', context: 'name of a finance plan' }));
	const [icon, setIcon] = useState(plan?.icon || ICONS[0]);
	const [members, setMembers] = useState<string[]>([]);
	const canSave = !!name.trim() && (plan !== null || members.length > 0);

	async function send(): Promise<void> {
		if (plan) {
			await financePlanAdminService.updatePlan(plan.id, { name: name.trim(), icon });
			onSaved(t`Finanzplan gespeichert`);
		} else {
			await financePlanAdminService.createPlan(name.trim(), icon, members);
			onSaved(t`„${name.trim()}“ angelegt`);
		}
	}

	const [error, save, saving] = useActionState(() => failureOf(send, t`Speichern fehlgeschlagen`), null);

	return (
		<>
			<SheetHeader title={plan ? t`Finanzplan bearbeiten` : t`Neuer Finanzplan`} />
			<SheetBody>
				<SheetError message={saving ? null : error} />
				<div className="space-y-3">
					<div>
						<label htmlFor="household-name" className={label}>
							{t`Name`}
						</label>
						<input id="household-name" className={input} maxLength={100} value={name} onChange={(e) => setName(e.target.value)} autoComplete="off" />
					</div>
					<fieldset className="m-0 border-0 p-0">
						<legend className={`${label} p-0`}>{t`Symbol`}</legend>
						<div className="flex flex-wrap gap-1.5">
							{ICONS.map((option) => (
								<button
									key={option}
									type="button"
									aria-pressed={icon === option}
									aria-label={t`Symbol ${option}`}
									onClick={() => setIcon(option)}
									className={`flex h-11 w-11 items-center justify-center rounded-xl border text-xl transition ${
										icon === option ? 'border-blue-500 bg-blue-50 dark:bg-blue-500/15' : 'border-gray-200 hover:border-gray-300 dark:border-gray-700 dark:hover:border-gray-600'
									}`}
								>
									{option}
								</button>
							))}
						</div>
					</fieldset>
					{!plan && (
						<fieldset className="m-0 border-0 p-0">
							<legend className={`${label} p-0`}>{t`Mitglieder`}</legend>
							<div className="flex flex-wrap gap-1.5">
								{users.map((user) => {
									const on = members.includes(user.id);
									return (
										<button
											key={user.id}
											type="button"
											aria-pressed={on}
											onClick={() => setMembers(on ? members.filter((id) => id !== user.id) : [...members, user.id])}
											className={`rounded-full border px-3 py-1.5 text-sm font-medium transition ${
												on
													? 'border-blue-500 bg-blue-50 text-blue-900 dark:bg-blue-500/15 dark:text-blue-100'
													: 'border-gray-200 text-gray-700 hover:border-gray-300 dark:border-gray-700 dark:text-gray-300 dark:hover:border-gray-600'
											}`}
										>
											{user.username}
										</button>
									);
								})}
							</div>
						</fieldset>
					)}
				</div>
			</SheetBody>
			<SheetFooter>
				<button type="button" className={btnSecondary} onClick={onClose}>
					{t`Abbrechen`}
				</button>
				<button type="button" className={btnPrimary} onClick={() => startTransition(save)} disabled={saving || !canSave}>
					{saving ? t`Speichert …` : plan ? t`Speichern` : t`Anlegen`}
				</button>
			</SheetFooter>
		</>
	);
}
