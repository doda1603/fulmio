import { t } from '@lingui/core/macro';
import { useState, useTransition } from 'react';
import { BottomSheet, SheetBody, SheetFooter, SheetHeader } from '../ui/BottomSheet';
import { btnSecondary, btnSolidDanger, input, label } from './ui';

interface Props {
	open: boolean;
	title: string;
	message: string;
	confirmLabel: string;
	/** The exact text to type before the action is unlocked */
	typeToConfirm?: string;
	onConfirm: () => Promise<void>;
	onClose: () => void;
}

export function ConfirmSheet({ open, ...question }: Props) {
	return (
		<BottomSheet open={open} onClose={question.onClose}>
			<Question {...question} />
		</BottomSheet>
	);
}

function Question({ title, message, confirmLabel, typeToConfirm, onConfirm, onClose }: Omit<Props, 'open'>) {
	const [typed, setTyped] = useState('');
	const [busy, start] = useTransition();
	const unlocked = !typeToConfirm || typed.trim() === typeToConfirm;
	return (
		<>
			<SheetHeader title={title} />
			<SheetBody>
				<p className="m-0 text-sm text-gray-700 dark:text-gray-300">{message}</p>
				{typeToConfirm && (
					<div className="mt-3">
						<label htmlFor="confirm-text" className={label}>
							{t`Zum Bestätigen „${typeToConfirm}“ eintippen`}
						</label>
						<input id="confirm-text" className={input} value={typed} onChange={(e) => setTyped(e.target.value)} autoComplete="off" />
					</div>
				)}
			</SheetBody>
			<SheetFooter>
				<button type="button" className={btnSecondary} onClick={onClose}>
					{t`Abbrechen`}
				</button>
				<button type="button" className={btnSolidDanger} disabled={busy || !unlocked} onClick={() => start(onConfirm)}>
					{confirmLabel}
				</button>
			</SheetFooter>
		</>
	);
}
