// What was typed on the sign-in screen, kept over the reload that switches the language: the view
// and the username, never a password.

const VIEWS = ['login', 'register', 'recover'] as const;
export type DraftView = (typeof VIEWS)[number];
export interface AuthDraft {
	view: DraftView;
	username: string;
}

const KEY = 'auth_draft';
const NONE: AuthDraft = { view: 'login', username: '' };

/** The language can be switched there. Further on somebody would lose the password they chose, or the code. */
export const isDraftView = (view: unknown): view is DraftView => VIEWS.includes(view as DraftView);

export function keepDraft(draft: AuthDraft): void {
	sessionStorage.setItem(KEY, JSON.stringify(draft));
}

export function readDraft(): AuthDraft {
	try {
		const { view, username } = JSON.parse(sessionStorage.getItem(KEY) ?? '{}') as Partial<AuthDraft>;
		return { view: isDraftView(view) ? view : NONE.view, username: typeof username === 'string' ? username : NONE.username };
	} catch {
		return NONE;
	}
}

export function forgetDraft(): void {
	sessionStorage.removeItem(KEY);
}
