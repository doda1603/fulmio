import { t } from '@lingui/core/macro';
import { newUsernameAutoComplete, passwordHint, repeatHint } from '$lib/authForm';
import { AuthField } from './AuthField';
import { BackButton, Heading, Problem, Spinner } from './parts';
import { primaryButton } from './ui';

export interface Recovery {
	username: string;
	code: string;
	password: string;
	repeat: string;
}

export const EMPTY_RECOVERY: Recovery = { username: '', code: '', password: '', repeat: '' };

interface Props {
	value: Recovery;
	onChange: (change: Partial<Recovery>) => void;
	busy: boolean;
	problem: string | null;
	onSubmit: () => void;
	onBack: () => void;
}

export function RecoverView({ value, onChange, busy, problem, onSubmit, onBack }: Props) {
	return (
		<>
			<BackButton label={t`Anmelden`} disabled={busy} onClick={onBack} />
			<Heading text={t`Passwort zurücksetzen`}>{t`Mit deinem Recovery-Code. Er bringt auch deinen Finanzplan und deine verschlüsselten Nachrichten zurück.`}</Heading>

			<form
				data-au-form
				className="mt-7 flex flex-col gap-5"
				onSubmit={(event) => {
					event.preventDefault();
					onSubmit();
				}}
			>
				<Problem text={problem} />
				<AuthField
					id="recover-username"
					label={t`Benutzername`}
					value={value.username}
					onChange={(username) => onChange({ username })}
					autoComplete={newUsernameAutoComplete()}
					disabled={busy}
				/>
				<AuthField
					id="recover-code"
					label={t`Recovery-Code`}
					value={value.code}
					onChange={(code) => onChange({ code })}
					autoComplete="off"
					placeholder="FULMIO-XXXX-XXXX-XXXX-XXXX"
					code
					disabled={busy}
				/>
				<AuthField
					id="recover-new-password"
					label={t`Neues Passwort`}
					type="password"
					value={value.password}
					onChange={(password) => onChange({ password })}
					autoComplete="new-password"
					disabled={busy}
					hint={passwordHint(value.password, false, value.username)}
				/>
				<AuthField
					id="recover-new-password-confirm"
					label={t`Neues Passwort wiederholen`}
					type="password"
					value={value.repeat}
					onChange={(repeat) => onChange({ repeat })}
					autoComplete="new-password"
					disabled={busy}
					hint={repeatHint(value.password, value.repeat, false)}
				/>

				<button type="submit" className={`${primaryButton} mt-1`} disabled={busy} aria-busy={busy}>
					{busy ? (
						<>
							<Spinner />{' '}{t`Wird zurückgesetzt…`}
						</>
					) : (
						t`Passwort zurücksetzen`
					)}
				</button>
			</form>
		</>
	);
}
