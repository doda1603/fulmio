import { t } from '@lingui/core/macro';
import { useEffect, useState, useTransition } from 'react';
import { fetchTripNotifications, saveTripNotifications } from '$lib/shoppingListService';
import { PushHere } from '../push/PushHere';
import { DialogContent, ShoppingDialog } from './ShoppingDialog';

interface Props {
	open: boolean;
	onClose: () => void;
}

/** A TypeError is a request that never got through, its English text helps nobody. */
async function problemOf(action: () => Promise<void>, fallback: string): Promise<string | null> {
	try {
		await action();
		return null;
	} catch (error) {
		return error instanceof Error && error.message && !(error instanceof TypeError) ? error.message : fallback;
	}
}

export function ShoppingNotifySheet({ open, onClose }: Props) {
	// Kept while the sheet is closed, so it does not start empty the next time
	const [trips, setTrips] = useState<boolean | null>(null);
	const [error, setError] = useState<string | null>(null);
	const [busy, startTransition] = useTransition();

	useEffect(() => {
		if (!open) return;
		fetchTripNotifications().then(setTrips, () => setError(t`Die Einstellungen sind gerade nicht erreichbar.`));
	}, [open]);

	/** The next time it starts without the problem of this time. */
	function close() {
		setError(null);
		onClose();
	}

	function run(action: () => Promise<void>, fallback: string) {
		setError(null);
		startTransition(async () => setError(await problemOf(action, fallback)));
	}

	const toggle = () =>
		run(async () => {
			await saveTripNotifications(!trips);
			setTrips(!trips);
		}, t`Das ließ sich nicht speichern.`);

	return (
		<ShoppingDialog open={open} onClose={close}>
			<DialogContent title={t`Benachrichtigungen`}>
				<div className="flex flex-col gap-3 pt-1">
					<button
						type="button"
						role="switch"
						aria-checked={trips === true}
						className="sl-option flex w-full items-center gap-3 rounded-2xl px-4 py-3 text-left disabled:opacity-60"
						disabled={trips === null || busy}
						onClick={toggle}
					>
						<span className="min-w-0 flex-1">
							<span className="block text-[15px] font-semibold text-(--sl-ink)">{t`Wenn jemand einkaufen geht`}</span>
							<span className="mt-0.5 block text-[13px] leading-snug text-(--sl-ink-3)">
								{t`Du bekommst eine Nachricht und kannst noch etwas auf die Liste setzen. Gilt für alle geteilten Listen, in deiner Ruhezeit bleibt es still.`}
							</span>
						</span>
						<span className={`sl-switch ${trips ? 'sl-switch-on' : ''}`} aria-hidden="true">
							<span />
						</span>
					</button>

					{trips && <PushHere className="sl-push" />}
					{error && (
						<p className="m-0 px-1 text-[13px] leading-snug text-(--sl-down)" role="alert">
							{error}
						</p>
					)}
				</div>
			</DialogContent>
		</ShoppingDialog>
	);
}
