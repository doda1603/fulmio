import { t } from '@lingui/core/macro';
import { useEffect, useEffectEvent, useRef, useState, useTransition } from 'react';
import { forgetDraft, isDraftView, keepDraft, readDraft, type DraftView } from '$lib/authDraft';
import { authProblem, enabledModulesFrom, initialSelection, installPlatform, newPasswordError, normalizeRecoveryCode, solveProofOfWork, type InstallPromptEvent } from '$lib/authForm';
import { authService, type InviteInfo, type RegisterRequest } from '$lib/authService';
import { listOf } from '$lib/i18n/format';
import { language } from '$lib/i18n/language';
import type { Language } from '$lib/i18n/languages';
import { switchLanguage } from '$lib/i18n/switchLanguage';
import { clearInviteToken, endInviteMode, hideInviteToken, inviteActive } from '$lib/inviteSession';
import { SELECTABLE_MODULES } from '$lib/moduleCatalog';
import { runsAsApp } from '$lib/native/shell';
import { AuthAbout } from './AuthAbout';
import { AuthSky } from './AuthSky';
import { DoneView } from './DoneView';
import { LanguageSelect } from './LanguageSelect';
import { LoginView } from './LoginView';
import { ModulesView } from './ModulesView';
import { Callout, Spinner } from './parts';
import { EMPTY_RECOVERY, RecoverView } from './RecoverView';
import { RecoveredView } from './RecoveredView';
import { EMPTY_SIGN_UP, RegisterView } from './RegisterView';
import './auth.css';

type View = 'login' | 'register' | 'modules' | 'done' | 'recover' | 'recovered';

/** Invite link (?invite=<token>): only invited modules may appear in the DOM */
type Invite = { state: 'none' | 'loading' | 'invalid' } | { state: 'valid'; modules: string[] };

interface Props {
	/** Message from the last session, e.g. that it expired */
	notice: string | null;
	/** Empty without an invite link */
	inviteToken: string;
	onLoginSuccess: () => void;
	/** Before the account is created: the guard keeps this screen although somebody is signed in then */
	onShowInstallGuide: () => void;
}

export function AuthPage({ notice, inviteToken, onLoginSuccess, onShowInstallGuide }: Props) {
	const root = useRef<HTMLDivElement>(null);
	const [device] = useState(readDevice);
	const [installPrompt, setInstallPrompt] = useState<InstallPromptEvent | null>(null);

	const [invite, setInvite] = useState<Invite>({ state: inviteToken ? 'loading' : 'none' });
	/** From before the language was switched */
	const [draft] = useState(readDraft);
	useEffect(forgetDraft, []);
	// Touch devices get no automatic focus: the keyboard would cover the screen at once.
	const [screen, setScreen] = useState<{ view: View; moveFocus: boolean }>({ view: draft.view, moveFocus: !inviteToken && device.finePointer });
	const { view } = screen;

	// What was typed stays while somebody looks at another view
	const [signIn, setSignIn] = useState({ username: draft.username, password: '' });
	const [signUp, setSignUp] = useState({ ...EMPTY_SIGN_UP, username: draft.username });
	const [selected, setSelected] = useState<Record<string, boolean>>(initialSelection);
	const [recovery, setRecovery] = useState({ ...EMPTY_RECOVERY, username: draft.username });
	const [recoveryCode, setRecoveryCode] = useState('');

	const [busy, startRequest] = useTransition();
	const [solving, setSolving] = useState(false);
	const [problem, setProblem] = useState<string | null>(null);

	const inviteMode = invite.state !== 'none';
	const modules = inviteMode ? SELECTABLE_MODULES.filter((mod) => invite.state === 'valid' && invite.modules.includes(mod.key)) : SELECTABLE_MODULES;
	const invitedNames = listOf(modules.map((mod) => mod.name));

	function go(next: View, moveFocus = true) {
		setScreen({ view: next, moveFocus });
		setProblem(null);
		window.scrollTo({ top: 0 });
	}

	// With a mouse to the first field, else to the heading
	useEffect(() => {
		if (!screen.moveFocus) return;
		const field = root.current?.querySelector<HTMLInputElement>('[data-au-form] input');
		if (device.finePointer && field) field.focus();
		else root.current?.querySelector<HTMLElement>('[data-au-title]')?.focus();
	}, [screen, device]);

	const receiveInvite = useEffectEvent((answer: InviteInfo | null) => {
		if (answer && answer.modules.length > 0) {
			setInvite({ state: 'valid', modules: answer.modules });
			setSelected(initialSelection(answer.modules));
			go('register', false);
		} else {
			clearInviteToken();
			setInvite({ state: 'invalid' });
			go('login', false);
		}
	});

	const missInvite = useEffectEvent((error: unknown) => {
		console.error('Invite check failed:', error);
		// The token stays: after a reload the server may answer
		setInvite({ state: 'invalid' });
		go('login', false);
	});

	useEffect(() => {
		if (!inviteToken) return;
		let current = true;
		hideInviteToken();
		authService.getInvite(inviteToken).then(
			(answer) => {
				if (current) receiveInvite(answer);
			},
			(error: unknown) => {
				if (current) missInvite(error);
			}
		);
		return () => {
			current = false;
		};
	}, [inviteToken]);

	// Neutral tab title, the titles of other routes may name modules. On `/` it is already
	// gated by inviteActive; meta tags are not rendered at all (routes/Root.tsx).
	useEffect(() => {
		if (!inviteMode) return;
		const neutral = t`Fulmio – Einladung`;
		const before = document.title;
		document.title = neutral;
		return () => {
			if (document.title === neutral && before !== neutral) document.title = before;
		};
	}, [inviteMode]);

	useEffect(() => {
		const keepPrompt = (event: Event) => {
			event.preventDefault();
			setInstallPrompt(event as InstallPromptEvent);
		};
		window.addEventListener('beforeinstallprompt', keepPrompt);
		return () => window.removeEventListener('beforeinstallprompt', keepPrompt);
	}, []);

	function send(request: () => Promise<void>, fallback: string) {
		setProblem(null);
		startRequest(async () => {
			const failed = await authProblem(request, fallback);
			if (failed) setProblem(failed);
		});
	}

	function login() {
		const username = signIn.username.trim();
		const { password } = signIn;
		if (!username || !password) return setProblem(t`Bitte Benutzername und Passwort eingeben.`);
		send(async () => {
			await authService.login({ username, password });
			setSignIn({ username: '', password: '' });
			// Login with an existing account ends the invite mode
			endInviteMode();
			onLoginSuccess();
		}, t`Anmeldung fehlgeschlagen`);
	}

	function register() {
		setSolving(true);
		send(async () => {
			const { challenge, difficulty } = await authService.fetchPowChallenge();
			const nonce = await solveProofOfWork(challenge, difficulty);
			setSolving(false);

			const data: RegisterRequest = {
				username: signUp.username.trim(),
				password: signUp.password,
				enabled_modules: enabledModulesFrom(selected),
				challenge,
				nonce,
				language,
				...(invite.state === 'valid' && { invite_token: inviteToken })
			};
			// Before register() signs in: that is what the guard reacts to
			onShowInstallGuide();
			const result = await authService.register(data);
			clearInviteToken();
			setRecoveryCode(result.recovery_code || '');
			setSignUp(EMPTY_SIGN_UP);
			go('done');
		}, t`Registrierung fehlgeschlagen`);
	}

	function recover() {
		const username = recovery.username.trim();
		if (!username || !recovery.code.trim()) return setProblem(t`Bitte Benutzername und Recovery-Code eingeben.`);
		const invalid = newPasswordError(recovery.password, recovery.repeat);
		if (invalid) return setProblem(invalid);
		send(async () => {
			const result = await authService.recoverPassword({ username, recovery_code: normalizeRecoveryCode(recovery.code), new_password: recovery.password });
			setRecoveryCode(result.new_recovery_code || '');
			setSignIn((last) => ({ ...last, username }));
			setRecovery(EMPTY_RECOVERY);
			go('recovered');
		}, t`Wiederherstellung fehlgeschlagen`);
	}

	/** Everything else is typed again, a password is never stored */
	function changeLanguage(from: DraftView, next: Language) {
		keepDraft({ view: from, username: { login: signIn, register: signUp, recover: recovery }[from].username });
		switchLanguage(next);
	}
	// Later on there is more to lose: the password that was chosen, or the code
	const languageOf = (tone: 'sky' | 'page') => isDraftView(view) && invite.state !== 'loading' && <LanguageSelect tone={tone} onChoose={(next) => changeLanguage(view, next)} />;

	function finish() {
		inviteActive.set(false);
		onLoginSuccess();
	}

	return (
		<div ref={root} className="au-root min-h-dvh md:grid md:grid-cols-[minmax(0,1.05fr)_minmax(0,1fr)] md:gap-3 md:p-3 lg:grid-cols-[minmax(0,1.2fr)_minmax(0,1fr)]">
			<div className="md:sticky md:top-3 md:flex md:h-[calc(100dvh-1.5rem)] md:flex-col">
				<AuthSky pitch={pitchFor(invite, invitedNames)}>
					<div className="md:hidden">{languageOf('sky')}</div>
				</AuthSky>
			</div>

			<main className="au-sheet relative -mt-7 rounded-t-[1.75rem] md:mt-0 md:flex md:min-h-[calc(100dvh-1.5rem)] md:flex-col md:rounded-none">
				<div className="absolute top-3 right-3 z-10 hidden md:block">{languageOf('page')}</div>
				<div className="mx-auto flex w-full max-w-[26rem] flex-1 flex-col justify-center px-5 pt-8 pb-10 sm:px-6 md:py-14">
					{invite.state === 'loading' ? (
						<div key="invite" className="au-enter">
							<div className="flex items-center justify-center gap-2.5 py-16 text-sm font-medium text-(--au-ink-3)" role="status">
								<Spinner />
								{t`Einladung wird geprüft…`}
							</div>
						</div>
					) : (
						<div key={view} className="au-enter">
							{view === 'login' && (
								<LoginView
									value={signIn}
									onChange={(change) => setSignIn((last) => ({ ...last, ...change }))}
									busy={busy}
									problem={problem}
									onSubmit={login}
									onForgot={() => go('recover')}
									onRegister={invite.state === 'invalid' ? undefined : () => go('register')}
								>
									{invite.state === 'invalid' && (
										<Callout tone="warn" icon="link-simple">
											{t`Der Einladungslink ist ungültig oder abgelaufen. Bitte frag nach einem neuen.`}
										</Callout>
									)}
									{notice && (
										<Callout tone="info" icon="info">
											{notice}
										</Callout>
									)}
								</LoginView>
							)}
							{view === 'register' && (
								<RegisterView
									value={signUp}
									onChange={(change) => setSignUp((last) => ({ ...last, ...change }))}
									problem={problem}
									onNext={() => go('modules')}
									onLogin={() => go('login')}
								>
									{invite.state === 'valid' && (
										<Callout tone="info" icon="sparkle">
											{t`Du wurdest eingeladen. Freigeschaltet: ${invitedNames}.`}
										</Callout>
									)}
								</RegisterView>
							)}
							{view === 'modules' && (
								<ModulesView
									modules={modules}
									selected={selected}
									onChange={setSelected}
									busy={busy}
									solving={solving}
									problem={problem}
									onBack={() => go('register')}
									onSubmit={register}
								/>
							)}
							{view === 'done' && (
								<DoneView code={recoveryCode} platform={device.platform} prompt={installPrompt} onPromptUsed={() => setInstallPrompt(null)} onFinish={finish} />
							)}
							{view === 'recover' && (
								<RecoverView
									value={recovery}
									onChange={(change) => setRecovery((last) => ({ ...last, ...change }))}
									busy={busy}
									problem={problem}
									onSubmit={recover}
									onBack={() => go('login')}
								/>
							)}
							{view === 'recovered' && <RecoveredView code={recoveryCode} onLogin={() => go('login')} />}
						</div>
					)}
				</div>

				{(view === 'login' || view === 'register' || view === 'recover') && (
					<div className="mx-auto w-full max-w-[26rem] border-t border-(--au-line) px-5 pt-8 pb-[max(2.5rem,env(safe-area-inset-bottom))] sm:px-6 md:hidden">
						<AuthAbout tone="page" />
					</div>
				)}
			</main>
		</div>
	);
}

function readDevice() {
	return {
		/** null: already installed, nothing to explain */
		platform: runsAsApp() ? null : installPlatform(navigator.userAgent, navigator.maxTouchPoints),
		finePointer: window.matchMedia('(pointer: fine)').matches
	};
}

function pitchFor(invite: Invite, invitedNames: string): string {
	if (invite.state === 'none') return t`Wetter, Einkaufsliste, Finanzplan und mehr unter einem Login. Du nimmst nur, was du brauchst.`;
	if (invite.state === 'valid' && invitedNames) return t`Du bist eingeladen. Für dich freigeschaltet: ${invitedNames}.`;
	return t`Deine Werkzeuge für den Alltag unter einem Login.`;
}
