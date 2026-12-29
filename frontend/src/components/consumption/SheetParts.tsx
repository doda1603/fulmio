// Error line and buttons that all sheets of the Verbrauchstracker share.
import { t } from '@lingui/core/macro';
import { SheetFooter } from '../ui/BottomSheet';
import { btnPrimary, btnSecondary } from './ui';

export function SheetError({ message }: { message: string | null }) {
	if (!message) return null;
	return (
		<p className="rounded-xl bg-red-50 p-3 text-sm text-red-700 dark:bg-red-900/20 dark:text-red-400" role="alert">
			{message}
		</p>
	);
}

interface SheetButtonsProps {
	/** id of the form in the sheet, the submit button stands outside of it. */
	form: string;
	saving: boolean;
	/** Something is missing or wrong in the form. */
	disabled: boolean;
	submitText: string;
	deleteText?: string;
	/** Without it there is nothing to delete yet. */
	onDelete?: () => void;
	onClose: () => void;
}

export function SheetButtons({ form, saving, disabled, submitText, deleteText, onDelete, onClose }: SheetButtonsProps) {
	return (
		<SheetFooter>
			{onDelete && (
				<button
					type="button"
					className="mr-auto rounded-xl px-3 py-2.5 text-sm font-medium text-red-600 transition hover:bg-red-50 dark:text-red-400 dark:hover:bg-red-900/20"
					onClick={onDelete}
					disabled={saving}
				>
					{deleteText}
				</button>
			)}
			<button type="button" className={btnSecondary} onClick={onClose}>
				{t`Abbrechen`}
			</button>
			<button type="submit" form={form} className={btnPrimary} disabled={saving || disabled}>
				{saving ? t`Speichere…` : submitText}
			</button>
		</SheetFooter>
	);
}
