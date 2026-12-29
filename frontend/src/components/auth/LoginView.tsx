import type { ReactNode } from 'react';
import { Icon } from '../ui/Icon';
import { AuthField } from './AuthField';
import { Heading, Problem, Spinner } from './parts';
import { primaryButton, secondaryButton, textLink } from './ui';

export interface SignIn {
	username: string;
	password: string;
}

interface Props {
	value: SignIn;
	onChange: (change: Partial<SignIn>) => void;
	busy: boolean;
	problem: string | null;
	/** Callouts above the fields: invite no longer valid, session ended */
	children: ReactNode;
	onSubmit: () => void;
	onForgot: () => void;
	/** Missing with an invite that is not valid: nobody can register then */
	onRegister?: () => void;
}

export function LoginView({ value, onChange, busy, problem, children, onSubmit, onForgot, onRegister }: Props) {
	return (
		<>
			<Heading text="Anmelden">Schön, dass du wieder da bist.</Heading>

			<form
				data-au-form
				className="mt-7 flex flex-col gap-4"
				onSubmit={(event) => {
					event.preventDefault();
					onSubmit();
				}}
			>
				{children}
				<Problem text={problem} />

				<AuthField
					id="login-username"
					label="Benutzername"
					value={value.username}
					onChange={(username) => onChange({ username })}
					autoComplete="username"
					disabled={busy}
				/>
				<AuthField
					id="login-password"
					label="Passwort"
					type="password"
					value={value.password}
					onChange={(password) => onChange({ password })}
					autoComplete="current-password"
					disabled={busy}
					action={
						<button type="button" className={`${textLink} text-sm`} onClick={onForgot}>
							Vergessen?
						</button>
					}
				/>

				<button type="submit" className={`${primaryButton} mt-2`} disabled={busy} aria-busy={busy}>
					{busy ? (
						<>
							<Spinner /> Anmelden…
						</>
					) : (
						<>
							Anmelden <Icon name="arrow-right" className="h-[18px] w-[18px]" />
						</>
					)}
				</button>
			</form>

			{onRegister && (
				<div className="mt-8 flex flex-col gap-3 border-t border-(--au-line) pt-7">
					<p className="m-0 text-center text-sm text-(--au-ink-3)">Neu bei Fulmio?</p>
					<button type="button" className={secondaryButton} onClick={onRegister}>
						Konto erstellen
					</button>
				</div>
			)}
		</>
	);
}
