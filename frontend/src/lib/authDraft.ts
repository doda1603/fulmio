// What was typed on the sign-in screen, kept over the reload that switches the language: the view
// and the username, never a password.

const VIEWS = ['welcome', 'login', 'register', 'recover'] as const;
export type DraftView = (typeof VIEWS)[number];
export interface AuthDraft {
	view: DraftView;
	username: string;
}

const KEY = 'auth_draft';

/** The language can be switched there. Further on somebody would lose the password they chose, or the code. */
export const isDraftView = (view: unknown): view is DraftView => VIEWS.includes(view as DraftView);

export function keepDraft(draft: AuthDraft): void {
	sessionStorage.setItem(KEY, JSON.stringify(draft));
}

/** `first`: where it begins if nothing was kept */
export function readDraft(first: DraftView): AuthDraft {
	const none: AuthDraft = { view: first, username: '' };
	try {
		const { view, username } = JSON.parse(sessionStorage.getItem(KEY) ?? '{}') as Partial<AuthDraft>;
		return { view: isDraftView(view) ? view : none.view, username: typeof username === 'string' ? username : none.username };
	} catch {
		return none;
	}
}

export function forgetDraft(): void {
	sessionStorage.removeItem(KEY);
}
