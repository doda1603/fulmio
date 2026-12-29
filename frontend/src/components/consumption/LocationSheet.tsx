import { t } from '@lingui/core/macro';
import { startTransition, useActionState, useState } from 'react';
import { createLocation, deleteLocation, updateLocation, type ConsumptionLocation } from '$lib/consumptionService';
import { failureOf } from '$lib/react/errors';
import { submitTo } from '$lib/react/submitTo';
import { BottomSheet, SheetBody, SheetHeader } from '../ui/BottomSheet';
import { SheetButtons, SheetError } from './SheetParts';
import { input, label } from './ui';

interface Props {
	open: boolean;
	location: ConsumptionLocation | null;
	onClose: () => void;
	onSaved: (location: ConsumptionLocation, message: string) => void;
	onDeleted: (id: string) => void;
}

const ICONS = ['🏠', '🏡', '🏢', '🏘️', '🏖️', '🏔️', '🛖', '🏭', '🚐', '⛺'];

export function LocationSheet({ open, ...form }: Props) {
	return (
		<BottomSheet open={open} onClose={form.onClose}>
			<LocationForm {...form} />
		</BottomSheet>
	);
}

function LocationForm({ location, onClose, onSaved, onDeleted }: Omit<Props, 'open'>) {
	const [name, setName] = useState(location?.name ?? '');
	const [icon, setIcon] = useState(location?.icon ?? '🏠');
	const [confirmDelete, setConfirmDelete] = useState(false);

	async function send(): Promise<void> {
		const req = { name: name.trim(), icon };
		const saved = location ? await updateLocation(location.id, req) : await createLocation(req);
		onSaved(saved, location ? t`Standort gespeichert` : t`${saved.name} angelegt`);
	}

	async function sendDelete(): Promise<void> {
		if (!location) return;
		await deleteLocation(location.id);
		onDeleted(location.id);
	}

	const [saveError, save, saving] = useActionState(() => failureOf(send, t`Speichern fehlgeschlagen`), null);
	const [deleteError, remove, deleting] = useActionState(() => failureOf(sendDelete, t`Löschen fehlgeschlagen`), null);

	const busy = saving || deleting;

	return (
		<>
			<SheetHeader title={location ? t`Standort bearbeiten` : t`Neuer Standort`} description={location ? undefined : t`Ein Standort bündelt Zähler, z.B. „Zuhause" oder „Ferienwohnung".`} />
			<SheetBody>
				<form id="location-form" className="space-y-4 pt-1" onSubmit={submitTo(save)}>
					<div>
						<span className={label}>{t`Symbol`}</span>
						<div className="flex flex-wrap gap-1.5" role="radiogroup" aria-label={t`Symbol`}>
							{ICONS.map((i) => (
								<button
									key={i}
									type="button"
									role="radio"
									aria-checked={icon === i}
									aria-label={i}
									onClick={() => setIcon(i)}
									className={`flex h-11 w-11 items-center justify-center rounded-xl border text-xl transition ${
										icon === i ? 'border-amber-400 bg-amber-50 dark:border-amber-500/60 dark:bg-amber-500/10' : 'border-gray-200 hover:bg-gray-50 dark:border-gray-700 dark:hover:bg-gray-800'
									}`}
								>
									{i}
								</button>
							))}
						</div>
					</div>
					<div>
						<label htmlFor="loc-name" className={label}>{t`Name`}</label>
						<input id="loc-name" type="text" value={name} onChange={(e) => setName(e.target.value)} placeholder={t`z.B. Zuhause`} required className={input} />
					</div>
					<SheetError message={busy ? null : (deleteError ?? saveError)} />
				</form>
			</SheetBody>
			<SheetButtons
				form="location-form"
				saving={busy}
				disabled={!name.trim()}
				submitText={location ? t`Speichern` : t`Anlegen`}
				deleteText={confirmDelete ? t`Inkl. aller Zähler löschen?` : t`Löschen`}
				onDelete={location ? () => (confirmDelete ? startTransition(remove) : setConfirmDelete(true)) : undefined}
				onClose={onClose}
			/>
		</>
	);
}
