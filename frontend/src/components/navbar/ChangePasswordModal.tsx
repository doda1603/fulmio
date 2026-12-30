import { t } from '@lingui/core/macro';
import { useEffect, useEffectEvent, useState, useTransition, type ReactNode } from 'react';
import { weakness } from '$lib/authForm';
import { authService, currentUser } from '$lib/authService';
import { PASSWORD_MIN } from '$lib/passwordRules';
import { failureOf } from '$lib/react/errors';
import { useStore } from '$lib/react/useStore';
import { NavIcon } from './NavIcon';

const FIELD =
	'rounded-lg border bg-gray-50 dark:bg-gray-700 text-sm text-gray-900 dark:text-gray-100 focus:outline-none focus:ring-2 focus:border-transparent transition-colors';
const FIELD_BORDER = 'border-gray-200 dark:border-gray-600';
const ICON_BUTTON = 'p-1 rounded text-gray-400 hover:text-gray-600 dark:hover:text-gray-300 transition-colors';

const COPIED_MS = 2000;

/** Copies and says so for a moment. */
function useCopy(onFail: (message: string) => void): [copied: boolean, copy: (text: string) => void] {
	const [copied, setCopied] = useState<object | null>(null);

	useEffect(() => {
		if (!copied) return;
		const timer = setTimeout(() => setCopied(null), COPIED_MS);
		return () => clearTimeout(timer);
	}, [copied]);

	function copy(text: string) {
		void failureOf(() => navigator.clipboard.writeText(text), '').then((failed) => {
			if (failed === null) setCopied({});
			else onFail(t`Kopieren fehlgeschlagen`);
		});
	}
	return [copied !== null, copy];
}

export function ChangePasswordModal({ onClose }: { onClose: () => void }) {
	const [changed, setChanged] = useState(false);

	const onKeydown = useEffectEvent((event: KeyboardEvent) => {
		if (event.key === 'Escape') onClose();
	});
	useEffect(() => {
		window.addEventListener('keydown', onKeydown);
		return () => window.removeEventListener('keydown', onKeydown);
	}, []);

	return (
		<div className="fixed inset-0 z-[60] bg-black/40 backdrop-blur-sm flex items-center justify-center p-4">
			<div
				className="w-full max-w-sm rounded-2xl bg-white dark:bg-gray-800 shadow-2xl border border-gray-200/60 dark:border-gray-700/60 overflow-hidden animate-fade-in"
				role="dialog"
				aria-modal="true"
				aria-labelledby="change-password-title"
			>
				<div className="flex items-center justify-between px-5 py-4 border-b border-gray-100 dark:border-gray-700">
					<h2 id="change-password-title" className="text-base font-semibold text-gray-900 dark:text-gray-100">
						{t`Konto & Sicherheit`}
					</h2>
					<button
						type="button"
						onClick={onClose}
						className="p-1.5 rounded-lg text-gray-400 hover:text-gray-600 dark:hover:text-gray-300 hover:bg-gray-100 dark:hover:bg-gray-700 transition-colors"
						aria-label={t`Schließen`}
					>
						<NavIcon name="close" className="w-4 h-4" />
					</button>
				</div>

				{changed ? (
					<Changed onClose={onClose} />
				) : (
					<>
						<PasswordForm onChanged={() => setChanged(true)} onClose={onClose} />
						<RecoveryCode />
					</>
				)}
			</div>
		</div>
	);
}

function Changed({ onClose }: { onClose: () => void }) {
	return (
		<div className="px-5 py-8 text-center">
			<div className="w-12 h-12 mx-auto mb-3 rounded-full bg-green-100 dark:bg-green-900/30 flex items-center justify-center">
				<svg className="w-6 h-6 text-green-600 dark:text-green-400" fill="none" stroke="currentColor" viewBox="0 0 24 24">
					<path strokeLinecap="round" strokeLinejoin="round" strokeWidth="2" d="M5 13l4 4L19 7" />
				</svg>
			</div>
			<p className="text-sm font-medium text-gray-900 dark:text-gray-100">{t`Passwort erfolgreich geändert`}</p>
			<p className="text-xs text-gray-500 dark:text-gray-400 mt-1">{t`Hier bleibst du angemeldet, alle anderen Geräte nicht. Ein Wetter-Widget braucht einen neuen Token.`}</p>
			<button type="button" onClick={onClose} className="mt-4 px-4 py-2 rounded-lg bg-blue-600 hover:bg-blue-700 text-white text-sm font-medium transition-colors">
				{t`Schließen`}
			</button>
		</div>
	);
}

function PasswordForm({ onChanged, onClose }: { onChanged: () => void; onClose: () => void }) {
	const [current, setCurrent] = useState('');
	const [next, setNext] = useState('');
	const [repeat, setRepeat] = useState('');
	const [error, setError] = useState<string | null>(null);
	const [saving, startSaving] = useTransition();
	const [copied, copy] = useCopy(setError);

	const matches = next === repeat;
	const weak = weakness(next, useStore(currentUser)?.username);
	const canSubmit = current.length > 0 && !weak && matches && !saving;

	function submit() {
		setError(null);
		startSaving(async () => {
			const failed = await failureOf(() => authService.changePassword(current, next), t`Fehler beim Ändern des Passworts`);
			if (failed) setError(failed);
			else onChanged();
		});
	}

	return (
		<form
			onSubmit={(event) => {
				event.preventDefault();
				if (canSubmit) submit();
			}}
			className="px-5 py-4 space-y-3"
		>
			<PasswordField id="old-pw" label={t`Aktuelles Passwort`} value={current} onChange={setCurrent} autoComplete="current-password" placeholder={t`Aktuelles Passwort`} />

			<PasswordField
				id="new-pw"
				label={t`Neues Passwort`}
				value={next}
				onChange={setNext}
				autoComplete="new-password"
				placeholder={t`Mindestens ${PASSWORD_MIN} Zeichen`}
				extra={
					next.length > 0 && (
						<button
							type="button"
							onClick={() => copy(next)}
							className="p-1 rounded text-gray-400 hover:text-blue-600 dark:hover:text-blue-400 transition-colors"
							aria-label={t`Neues Passwort kopieren`}
							title={t`Kopieren`}
						>
							<svg className={`w-4 h-4 ${copied ? 'text-green-500' : ''}`} fill="none" stroke="currentColor" viewBox="0 0 24 24">
								<path
									strokeLinecap="round"
									strokeLinejoin="round"
									strokeWidth="2"
									d={copied ? 'M5 13l4 4L19 7' : 'M8 16H6a2 2 0 01-2-2V6a2 2 0 012-2h8a2 2 0 012 2v2m-6 12h8a2 2 0 002-2v-8a2 2 0 00-2-2h-8a2 2 0 00-2 2v8a2 2 0 002 2z'}
								/>
							</svg>
						</button>
					)
				}
			>
				{next.length > 0 && weak && <p className="text-xs text-amber-600 dark:text-amber-400 mt-1">{weak}</p>}
			</PasswordField>

			<PasswordField
				id="confirm-pw"
				label={t`Neues Passwort bestätigen`}
				value={repeat}
				onChange={setRepeat}
				autoComplete="new-password"
				placeholder={t`Passwort wiederholen`}
				invalid={repeat.length > 0 && !matches}
			>
				{repeat.length > 0 && !matches && <p className="text-xs text-red-500 dark:text-red-400 mt-1">{t`Passwörter stimmen nicht überein`}</p>}
			</PasswordField>

			{error && <Problem text={error} />}

			<div className="flex gap-2 pt-1">
				<button
					type="button"
					onClick={onClose}
					className="flex-1 px-4 py-2 rounded-lg border border-gray-200 dark:border-gray-600 text-sm font-medium text-gray-700 dark:text-gray-300 hover:bg-gray-50 dark:hover:bg-gray-700 transition-colors"
				>
					{t`Abbrechen`}
				</button>
				<button
					type="submit"
					disabled={!canSubmit}
					className={`flex-1 px-4 py-2 rounded-lg text-sm font-medium text-white transition-colors ${
						canSubmit ? 'bg-blue-600 hover:bg-blue-700' : 'bg-gray-300 dark:bg-gray-600 cursor-not-allowed'
					}`}
				>
					{saving ? (
						<span className="flex items-center justify-center gap-1.5">
							<Spinner />
							{t`Speichern...`}
						</span>
					) : (
						t`Speichern`
					)}
				</button>
			</div>
		</form>
	);
}

interface FieldProps {
	id: string;
	label: string;
	value: string;
	onChange: (value: string) => void;
	autoComplete: string;
	placeholder: string;
	invalid?: boolean;
	/** Another button left of the eye */
	extra?: ReactNode;
	/** Below the field */
	children?: ReactNode;
}

function PasswordField({ id, label, value, onChange, autoComplete, placeholder, invalid = false, extra, children }: FieldProps) {
	const [shown, setShown] = useState(false);
	return (
		<div>
			<label htmlFor={id} className="block text-xs font-medium text-gray-600 dark:text-gray-400 mb-1">
				{label}
			</label>
			<div className="relative">
				<input
					id={id}
					type={shown ? 'text' : 'password'}
					value={value}
					onChange={(event) => onChange(event.target.value)}
					autoComplete={autoComplete}
					aria-invalid={invalid || undefined}
					className={`w-full px-3 py-2 pr-16 ${FIELD} ${invalid ? 'border-red-300 dark:border-red-600 focus:ring-red-500' : `${FIELD_BORDER} focus:ring-blue-500`}`}
					placeholder={placeholder}
				/>
				<div className="absolute right-1.5 top-1/2 -translate-y-1/2 flex items-center gap-0.5">
					{extra}
					<button type="button" onClick={() => setShown(!shown)} className={ICON_BUTTON} aria-label={shown ? t`Passwort verbergen` : t`Passwort anzeigen`}>
						<svg className="w-4 h-4" fill="none" stroke="currentColor" viewBox="0 0 24 24">
							{(shown ? EYE_OFF : EYE).map((d) => (
								<path key={d} strokeLinecap="round" strokeLinejoin="round" strokeWidth="2" d={d} />
							))}
						</svg>
					</button>
				</div>
			</div>
			{children}
		</div>
	);
}

const EYE = [
	'M15 12a3 3 0 11-6 0 3 3 0 016 0z',
	'M2.458 12C3.732 7.943 7.523 5 12 5c4.478 0 8.268 2.943 9.542 7-1.274 4.057-5.064 7-9.542 7-4.477 0-8.268-2.943-9.542-7z'
];
const EYE_OFF = [
	'M13.875 18.825A10.05 10.05 0 0112 19c-4.478 0-8.268-2.943-9.543-7a9.97 9.97 0 011.563-3.029m5.858.908a3 3 0 114.243 4.243M9.878 9.878l4.242 4.242M9.88 9.88l-3.29-3.29m7.532 7.532l3.29 3.29M3 3l3.59 3.59m0 0A9.953 9.953 0 0112 5c4.478 0 8.268 2.943 9.543 7a10.025 10.025 0 01-4.132 5.411m0 0L21 21'
];

function RecoveryCode() {
	const [password, setPassword] = useState('');
	const [code, setCode] = useState('');
	const [error, setError] = useState<string | null>(null);
	const [creating, startCreating] = useTransition();
	const [copied, copy] = useCopy(setError);
	const canCreate = !creating && password.trim() !== '';

	function create() {
		setError(null);
		startCreating(async () => {
			const failed = await failureOf(async () => {
				const { recovery_code } = await authService.generateRecoveryCode(password);
				setCode(recovery_code);
				setPassword('');
			}, t`Fehler beim Erstellen des Recovery-Codes`);
			if (failed) setError(failed);
		});
	}

	return (
		<div className="border-t border-gray-100 dark:border-gray-700 px-5 py-4">
			<div className="flex items-center gap-2 mb-3">
				<svg className="w-4 h-4 text-amber-500" fill="none" stroke="currentColor" strokeWidth="1.5" viewBox="0 0 24 24">
					<path
						strokeLinecap="round"
						strokeLinejoin="round"
						d="M15.75 5.25a3 3 0 013 3m3 0a6 6 0 01-7.029 5.912c-.563-.097-1.159.026-1.563.43L10.5 17.25H8.25v2.25H6v2.25H2.25v-2.818c0-.597.237-1.17.659-1.591l6.499-6.499c.404-.404.527-1 .43-1.563A6 6 0 1121.75 8.25z"
					/>
				</svg>
				<h3 className="text-sm font-semibold text-gray-900 dark:text-gray-100">{t`Recovery-Code`}</h3>
			</div>
			<p className="text-xs text-gray-500 dark:text-gray-400 mb-3 leading-relaxed">
				{t`Falls du dein Passwort vergisst, bringt er dein Konto zurück, samt Finanzplan und verschlüsselten Nachrichten. Ein neuer ersetzt den alten.`}
			</p>

			{code ? (
				<div className="rounded-xl border-2 border-amber-300 dark:border-amber-600 bg-amber-50 dark:bg-amber-900/20 p-3 mb-2">
					<p className="font-mono text-[13px] font-bold text-amber-900 dark:text-amber-200 text-center select-all bg-white dark:bg-gray-800 rounded-lg py-2 px-3 border border-amber-200 dark:border-amber-700">
						{code}
					</p>
					<div className="flex items-center justify-center gap-2 mt-2">
						<button
							type="button"
							onClick={() => copy(code)}
							className={`text-xs font-medium px-3 py-1.5 rounded-lg transition-colors ${
								copied
									? 'bg-green-100 dark:bg-green-900/30 text-green-700 dark:text-green-400'
									: 'bg-amber-100 dark:bg-amber-800/30 text-amber-700 dark:text-amber-300 hover:bg-amber-200 dark:hover:bg-amber-800/50'
							}`}
						>
							{copied ? t`Kopiert!` : t`Code kopieren`}
						</button>
					</div>
					<p className="text-[11px] text-amber-600 dark:text-amber-400 mt-2 text-center leading-relaxed">
						{t`Schreib ihn auf Papier oder leg ihn in einen Passwortmanager. Er wird nach dem Schließen nicht noch einmal angezeigt.`}
					</p>
				</div>
			) : (
				<form
					className="flex gap-2"
					onSubmit={(event) => {
						event.preventDefault();
						if (canCreate) create();
					}}
				>
					<input
						type="password"
						value={password}
						onChange={(event) => setPassword(event.target.value)}
						placeholder={t`Passwort bestätigen`}
						aria-label={t`Passwort bestätigen`}
						autoComplete="current-password"
						className={`flex-1 px-3 py-2 ${FIELD} ${FIELD_BORDER} focus:ring-amber-500`}
					/>
					<button
						type="submit"
						disabled={!canCreate}
						className={`px-3 py-2 rounded-lg text-sm font-medium text-white transition-colors whitespace-nowrap ${
							canCreate ? 'bg-amber-500 hover:bg-amber-600' : 'bg-gray-300 dark:bg-gray-600 cursor-not-allowed'
						}`}
					>
						{creating ? <Spinner /> : t`Erstellen`}
					</button>
				</form>
			)}
			{error && (
				<div className="mt-2">
					<Problem text={error} />
				</div>
			)}
		</div>
	);
}

function Problem({ text }: { text: string }) {
	return (
		<div className="px-3 py-2 rounded-lg bg-red-50 dark:bg-red-900/20 border border-red-200 dark:border-red-800" role="alert">
			<p className="text-xs text-red-600 dark:text-red-400">{text}</p>
		</div>
	);
}

function Spinner() {
	return (
		<svg className="w-4 h-4 animate-spin" fill="none" viewBox="0 0 24 24">
			<circle className="opacity-25" cx="12" cy="12" r="10" stroke="currentColor" strokeWidth="4" />
			<path className="opacity-75" fill="currentColor" d="M4 12a8 8 0 018-8V0C5.373 0 0 5.373 0 12h4z" />
		</svg>
	);
}
