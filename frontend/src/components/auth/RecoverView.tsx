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
			<BackButton label="Anmelden" disabled={busy} onClick={onBack} />
			<Heading text="Passwort zurücksetzen">Mit dem Recovery-Code, den du bei der Registrierung bekommen hast.</Heading>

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
					label="Benutzername"
					value={value.username}
					onChange={(username) => onChange({ username })}
					autoComplete={newUsernameAutoComplete()}
					disabled={busy}
				/>
				<AuthField
					id="recover-code"
					label="Recovery-Code"
					value={value.code}
					onChange={(code) => onChange({ code })}
					autoComplete="off"
					placeholder="SUPER-XXXX-XXXX-XXXX"
					code
					disabled={busy}
				/>
				<AuthField
					id="recover-new-password"
					label="Neues Passwort"
					type="password"
					value={value.password}
					onChange={(password) => onChange({ password })}
					autoComplete="new-password"
					disabled={busy}
					hint={passwordHint(value.password, false)}
				/>
				<AuthField
					id="recover-new-password-confirm"
					label="Neues Passwort wiederholen"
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
							<Spinner /> Wird zurückgesetzt…
						</>
					) : (
						'Passwort zurücksetzen'
					)}
				</button>
			</form>
		</>
	);
}
