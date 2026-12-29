import { t } from '@lingui/core/macro';
import { useState, useTransition } from 'react';
import { toast } from '$lib/ui/toast';
import { DialogContent, ShoppingDialog } from './ShoppingDialog';
import { btnDanger, btnPrimary, btnText, input, label } from './ui';

/** A list is about to get a name: a new one, or the one that is open. */
export interface Naming {
	mode: 'create' | 'rename';
	name: string;
	/** False when it did not work, the dialog stays open then. */
	onSubmit: (name: string) => Promise<boolean>;
}

export function NameDialog({ naming, onClose }: { naming: Naming | null; onClose: () => void }) {
	return (
		<ShoppingDialog open={naming !== null} onClose={onClose}>
			{naming && <NameForm naming={naming} onClose={onClose} />}
		</ShoppingDialog>
	);
}

function NameForm({ naming: { mode, name, onSubmit }, onClose }: { naming: Naming; onClose: () => void }) {
	const [value, setValue] = useState(name);
	const [saving, startTransition] = useTransition();
	const isNew = mode === 'create';

	function submit() {
		const trimmed = value.trim();
		if (!trimmed) return toast.error(t`Bitte gib einen Namen ein`);
		startTransition(async () => {
			if (await onSubmit(trimmed)) onClose();
		});
	}

	return (
		<DialogContent
			title={isNew ? t`Neue Liste` : t`Liste umbenennen`}
			description={isNew ? t`Eine eigene Liste, die du mit anderen teilen kannst.` : undefined}
			footer={
				<>
					<button type="button" className={btnText} onClick={onClose}>
						{t`Abbrechen`}
					</button>
					<button type="submit" form="list-name-form" className={btnPrimary} disabled={saving}>
						{isNew ? t`Erstellen` : t`Speichern`}
					</button>
				</>
			}
		>
			<form
				id="list-name-form"
				className="pt-1"
				onSubmit={(event) => {
					event.preventDefault();
					submit();
				}}
			>
				<label htmlFor="list-name" className={label}>
					{t`Name der Liste`}
				</label>
				<input
					id="list-name"
					type="text"
					placeholder={t`z.B. Wocheneinkauf`}
					autoComplete="off"
					autoCapitalize="sentences"
					enterKeyHint="done"
					// The dialog is this one field, opened by a tap on "Neue Liste"
					// eslint-disable-next-line jsx-a11y/no-autofocus
					autoFocus
					className={input}
					value={value}
					onChange={(event) => setValue(event.target.value)}
				/>
			</form>
		</DialogContent>
	);
}

/** Something that cannot be taken back, asked before it happens. */
export interface Question {
	title: string;
	message: string;
	confirmLabel: string;
	onConfirm: () => void;
}

export function ConfirmDialog({ question, onClose }: { question: Question | null; onClose: () => void }) {
	return (
		<ShoppingDialog open={question !== null} onClose={onClose}>
			{question && (
				<DialogContent
					title={question.title}
					description={question.message}
					footer={
						<>
							<button type="button" className={btnText} onClick={onClose}>
								{t`Abbrechen`}
							</button>
							<button
								type="button"
								className={btnDanger}
								onClick={() => {
									onClose();
									question.onConfirm();
								}}
							>
								{question.confirmLabel}
							</button>
						</>
					}
				/>
			)}
		</ShoppingDialog>
	);
}
