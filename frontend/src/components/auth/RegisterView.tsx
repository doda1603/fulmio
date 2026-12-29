import { t } from '@lingui/core/macro';
import { Trans } from '@lingui/react/macro';
import type { ReactNode } from 'react';
import { newPasswordError, newUsernameAutoComplete, passwordHint, passwordState, repeatHint, usernameHint, usernameIssue } from '$lib/authForm';
import { legalReady, MIN_AGE } from '$lib/legal/operator';
import { Icon } from '../ui/Icon';
import { AuthField } from './AuthField';
import { Heading, Problem, Steps } from './parts';
import { primaryButton, textLink } from './ui';

export interface SignUp {
	username: string;
	password: string;
	repeat: string;
	/** Fields that were left with something in them, or all once the form was sent: only they show errors */
	asked: { username: boolean; password: boolean; repeat: boolean };
	/** Old enough and agrees to the terms */
	terms: boolean;
}

export const EMPTY_SIGN_UP: SignUp = { username: '', password: '', repeat: '', asked: { username: false, password: false, repeat: false }, terms: false };

interface Props {
	value: SignUp;
	onChange: (change: Partial<SignUp>) => void;
	/** From a sign-in that was still running when this view was opened */
	problem: string | null;
	/** Callout above the fields: what the invite grants */
	children: ReactNode;
	onNext: () => void;
	onLogin: () => void;
}

/** Step 1 of 3: name and password, with hints that follow the typing */
export function RegisterView({ value, onChange, problem, children, onNext, onLogin }: Props) {
	const { username, password, repeat, asked, terms } = value;
	/** Stands here only once the terms count */
	const open = legalReady && !terms;

	function leave(field: keyof SignUp['asked']) {
		if (value[field]) onChange({ asked: { ...asked, [field]: true } });
	}

	function next() {
		onChange({ asked: { username: true, password: true, repeat: true } });
		if (usernameIssue(username)) focusField('reg-username');
		else if (!passwordState(password, repeat).longEnough) focusField('reg-password');
		else if (newPasswordError(password, repeat)) focusField('reg-password-confirm');
		else if (open) focusField('reg-terms');
		else onNext();
	}

	return (
		<>
			<Steps current={1} />
			<Heading text={t`Konto erstellen`}>{t`Benutzername und Passwort genügen, eine E-Mail-Adresse brauchst du nicht.`}</Heading>

			<form
				data-au-form
				className="mt-7 flex flex-col gap-5"
				noValidate
				onSubmit={(event) => {
					event.preventDefault();
					next();
				}}
			>
				{children}
				<Problem text={problem} />

				<AuthField
					id="reg-username"
					label={t`Benutzername`}
					value={username}
					onChange={(username) => onChange({ username })}
					autoComplete={newUsernameAutoComplete()}
					hint={usernameHint(username, asked.username)}
					onBlur={() => leave('username')}
				/>
				<AuthField
					id="reg-password"
					label={t`Passwort`}
					type="password"
					value={password}
					onChange={(password) => onChange({ password })}
					autoComplete="new-password"
					hint={passwordHint(password, asked.password)}
					onBlur={() => leave('password')}
				/>
				<AuthField
					id="reg-password-confirm"
					label={t`Passwort wiederholen`}
					type="password"
					value={repeat}
					onChange={(repeat) => onChange({ repeat })}
					autoComplete="new-password"
					hint={repeatHint(password, repeat, asked.repeat)}
					onBlur={() => leave('repeat')}
				/>

				{legalReady && (
					<div>
						<label className="flex cursor-pointer items-start gap-3 text-sm leading-relaxed text-(--au-ink-2)">
							<input
								id="reg-terms"
								type="checkbox"
								className="mt-1 h-5 w-5 shrink-0 accent-(--au-ink)"
								checked={terms}
								aria-invalid={(open && asked.repeat) || undefined}
								aria-describedby={open && asked.repeat ? 'reg-terms-hint' : undefined}
								onChange={(event) => onChange({ terms: event.target.checked })}
							/>
							<span>
								<Trans>
									Ich bin mindestens {MIN_AGE} Jahre alt und stimme den{' '}
									<a href="/nutzungsbedingungen" target="_blank" className={textLink}>
										Nutzungsbedingungen
									</a>{' '}
									zu. Was mit meinen Daten passiert, steht in der{' '}
									<a href="/datenschutz" target="_blank" className={textLink}>
										Datenschutzerklärung
									</a>
									.
								</Trans>
							</span>
						</label>
						{open && asked.repeat && (
							<p id="reg-terms-hint" className="m-0 mt-1.5 text-sm font-medium text-(--au-err)">
								{t`Ohne Haken lässt sich kein Konto anlegen.`}
							</p>
						)}
					</div>
				)}

				<button type="submit" className={`${primaryButton} mt-1`}>
					{t`Weiter`}{' '}<Icon name="arrow-right" className="h-[18px] w-[18px]" />
				</button>
			</form>

			<p className="m-0 mt-7 text-center text-sm text-(--au-ink-3)">
				{t`Schon ein Konto?`}{' '}
				<button type="button" className={`${textLink} ml-1`} onClick={onLogin}>
					{t`Anmelden`}
				</button>
			</p>
		</>
	);
}

function focusField(id: string) {
	document.getElementById(id)?.focus();
}
