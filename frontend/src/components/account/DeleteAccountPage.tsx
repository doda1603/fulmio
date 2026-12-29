import { t } from '@lingui/core/macro';
import { Trans } from '@lingui/react/macro';
import { useActionState, useState } from 'react';
import { lossesFor } from '$lib/accountDeletion';
import { authService, type User } from '$lib/authService';
import { failureOf } from '$lib/react/errors';
import { submitTo } from '$lib/react/submitTo';
import { Icon } from '../ui/Icon';
import { PageLink } from '../ui/PageLink';
import s from './DeleteAccountPage.module.css';

const CONTACT = 'superapp93@protonmail.com';

interface Props {
	/** Null for somebody who only looks, then the page says how to go on */
	user: User | null;
	onSignIn: () => void;
	/** The account is gone, what is on this device follows */
	onDeleted: () => void;
}

/** Everything about deleting an account. Also open to people without the app, the stores ask for that. */
export function DeleteAccountPage({ user, onSignIn, onDeleted }: Props) {
	return (
		<main className={s.page}>
			<header className={s.head}>
				<h1>{user ? t`Konto löschen` : t`Fulmio-Konto löschen`}</h1>
				<p>{t`Sofort und endgültig, das lässt sich nicht rückgängig machen.`}</p>
			</header>
			<div className={s.columns}>
				<section>
					<h2 className={s.heading}>{t`Das wird gelöscht`}</h2>
					<ul className={s.card}>
						{lossesFor(user).map((loss) => (
							<li key={loss.title} className={s.row}>
								<span className={s.icon} aria-hidden="true">
									<Icon name={loss.icon} duotone className="h-5 w-5" />
								</span>
								<div className="min-w-0 flex-1">
									<h3>{loss.title}</h3>
									<p>{loss.text}</p>
								</div>
							</li>
						))}
					</ul>
					<h2 className={`${s.heading} ${s.next}`}>{t`Das bleibt`}</h2>
					<p className={s.stays}>
						{t`Was andere geschrieben haben, auch wenn sie dich darin nennen. Wo in Crew steht, dass jemand gekommen oder gegangen ist, heißt du „Gelöschtes Konto“. Was KI-Antworten gekostet haben, zählt ohne Verbindung zu dir weiter.`}
					</p>
				</section>
				{user ? <Confirm user={user} onDeleted={onDeleted} /> : <SignInFirst onSignIn={onSignIn} />}
			</div>
		</main>
	);
}

function Confirm({ user, onDeleted }: { user: User; onDeleted: () => void }) {
	const [password, setPassword] = useState('');
	const [shown, setShown] = useState(false);
	const [problem, remove, removing] = useActionState(
		() =>
			failureOf(async () => {
				await authService.deleteAccount(password);
				onDeleted();
				await authService.leaveDeletedAccount(user.id);
			}, t`Das hat nicht geklappt. Dein Konto ist noch da.`),
		null
	);

	return (
		<form className={s.confirm} onSubmit={submitTo(remove)} aria-label={t`Löschen bestätigen`}>
			<p className={s.who}>
				<Trans>
					Angemeldet als <strong>{user.username}</strong>
				</Trans>
			</p>
			{/* Tells password managers whose password this is */}
			<input type="text" name="username" autoComplete="username" value={user.username} readOnly hidden />
			<label htmlFor="delete-password">{t`Dein Passwort`}</label>
			<div className={s.field}>
				<input
					id="delete-password"
					type={shown ? 'text' : 'password'}
					autoComplete="current-password"
					value={password}
					onChange={(event) => setPassword(event.target.value)}
					disabled={removing}
					aria-invalid={problem ? true : undefined}
					aria-describedby={problem ? 'delete-problem' : undefined}
				/>
				<button type="button" onClick={() => setShown(!shown)} aria-label={shown ? t`Passwort verbergen` : t`Passwort anzeigen`}>
					<Icon name={shown ? 'eye-slash' : 'eye'} className="h-5 w-5" />
				</button>
			</div>
			{problem && (
				<p id="delete-problem" className={s.problem} role="alert">
					{problem}
				</p>
			)}
			<button type="submit" className={s.delete} disabled={password === '' || removing}>
				{removing ? t`Wird gelöscht…` : t`Konto endgültig löschen`}
			</button>
			<PageLink href="/" className={s.back}>
				{t`Doch behalten`}
			</PageLink>
			<p className={s.hint}>
				<Trans>
					Passwort vergessen? Melde dich ab und setz es mit deinem Wiederherstellungscode zurück. Ohne Code hilft dir <a href={`mailto:${CONTACT}`}>{CONTACT}</a>.
				</Trans>
			</p>
		</form>
	);
}

function SignInFirst({ onSignIn }: { onSignIn: () => void }) {
	return (
		<section className={`${s.confirm} ${s.first}`} aria-label={t`So geht es`}>
			<h2 className={s.heading}>{t`So geht es`}</h2>
			<p>{t`Melde dich an und bestätige mit deinem Passwort. Das geht hier im Browser, die App brauchst du dafür nicht.`}</p>
			<button type="button" className={s.delete} data-calm onClick={onSignIn}>
				{t`Anmelden und löschen`}
			</button>
			<p className={s.hint}>
				<Trans>
					In der App findest du es im Menü unter deinem Namen. Kommst du nicht mehr in dein Konto, schreib mit deinem Benutzernamen an <a href={`mailto:${CONTACT}`}>{CONTACT}</a>.
				</Trans>
			</p>
		</section>
	);
}

export function AccountDeleted() {
	return (
		<main className={`${s.page} ${s.done}`}>
			<Icon name="check-circle" duotone className="h-14 w-14" />
			<h1>{t`Dein Konto ist gelöscht`}</h1>
			<p>{t`Auch auf diesem Gerät ist nichts mehr davon. Danke, dass du dabei warst.`}</p>
			<PageLink href="/" className={s.back}>
				{t`Zur Anmeldung`}
			</PageLink>
		</main>
	);
}
