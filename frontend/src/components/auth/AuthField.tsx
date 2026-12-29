import { t } from '@lingui/core/macro';
import { useState, type ReactNode } from 'react';
import type { FieldHint } from '$lib/authForm';
import { Icon } from '../ui/Icon';

interface Props {
	id: string;
	label: string;
	value: string;
	onChange: (value: string) => void;
	type?: 'text' | 'password';
	autoComplete: string;
	placeholder?: string;
	disabled?: boolean;
	hint?: FieldHint;
	/** Monospace and capitals, for the recovery code */
	code?: boolean;
	onBlur?: () => void;
	/** Right end of the label row, e.g. "Vergessen?" */
	action?: ReactNode;
}

export function AuthField({ id, label, value, onChange, type = 'text', autoComplete, placeholder, disabled = false, hint, code = false, onBlur, action }: Props) {
	const [revealed, setRevealed] = useState(false);
	const isPassword = type === 'password';
	const isError = hint?.tone === 'error';

	return (
		<div className="flex flex-col gap-1.5">
			<div className="flex items-baseline justify-between gap-3">
				<label htmlFor={id} className="text-sm font-semibold text-(--au-ink-2)">
					{label}
				</label>
				{action}
			</div>

			<div className={`au-field relative flex items-center rounded-2xl ${isError ? 'au-field-error' : ''}`}>
				<input
					id={id}
					value={value}
					onChange={(event) => onChange(event.target.value)}
					type={isPassword && !revealed ? 'password' : 'text'}
					autoComplete={autoComplete}
					placeholder={placeholder}
					disabled={disabled}
					onBlur={onBlur}
					autoCapitalize={code ? 'characters' : 'none'}
					autoCorrect="off"
					spellCheck={false}
					aria-invalid={isError || undefined}
					aria-describedby={hint ? `${id}-hint` : undefined}
					className={`min-h-12 w-full min-w-0 rounded-2xl bg-transparent px-4 text-base text-(--au-ink) outline-none placeholder:text-(--au-ink-4) disabled:cursor-not-allowed disabled:opacity-60 ${
						isPassword ? 'pr-12' : ''
					} ${code ? 'font-mono tracking-[0.08em] uppercase placeholder:normal-case placeholder:tracking-normal' : ''}`}
				/>
				{isPassword && (
					<button
						type="button"
						className="au-icon-btn absolute right-1.5 flex h-9 w-9 items-center justify-center rounded-xl text-(--au-ink-3)"
						aria-label={revealed ? t`Passwort verbergen` : t`Passwort anzeigen`}
						aria-pressed={revealed}
						aria-controls={id}
						onClick={() => setRevealed(!revealed)}
						disabled={disabled}
					>
						<Icon name={revealed ? 'eye-slash' : 'eye'} className="h-5 w-5" />
					</button>
				)}
			</div>

			{hint && <Hint id={`${id}-hint`} hint={hint} />}
		</div>
	);
}

const HINT_COLORS: Record<FieldHint['tone'], string> = {
	ok: 'text-(--au-ok)',
	error: 'text-(--au-err)',
	muted: 'text-(--au-ink-3)'
};

function Hint({ id, hint }: { id: string; hint: FieldHint }) {
	return (
		<p id={id} className={`m-0 flex items-start gap-1.5 text-[13px] leading-snug ${HINT_COLORS[hint.tone]}`}>
			{hint.tone !== 'muted' && <Icon name={hint.tone === 'ok' ? 'check-circle' : 'warning-circle'} duotone className="mt-px h-4 w-4" />}
			<span>{hint.text}</span>
		</p>
	);
}
