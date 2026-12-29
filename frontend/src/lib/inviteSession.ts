import { writable } from './store';

// Invite link mode (/?invite=<token>). The token is kept in sessionStorage so it survives reloads.
export const INVITE_STORAGE_KEY = 'invite_token';

function peekInviteToken(): string {
    if (typeof window === 'undefined') return '';
    return new URLSearchParams(window.location.search).get('invite') || sessionStorage.getItem(INVITE_STORAGE_KEY) || '';
}

/** Reads the token from the URL (and remembers it) or from sessionStorage. */
export function readInviteToken(): string {
    if (typeof window === 'undefined') return '';
    const fromUrl = new URLSearchParams(window.location.search).get('invite');
    if (fromUrl) {
        sessionStorage.setItem(INVITE_STORAGE_KEY, fromUrl);
        return fromUrl;
    }
    return sessionStorage.getItem(INVITE_STORAGE_KEY) || '';
}

export function clearInviteToken(): void {
    if (typeof window !== 'undefined') sessionStorage.removeItem(INVITE_STORAGE_KEY);
}

/**
 * True while an invite link is being used (until registration succeeds). Global page content
 * that lists all modules (title, meta tags, JSON-LD) must not be rendered while this is true.
 */
export const inviteActive = writable<boolean>(peekInviteToken() !== '');

/** Takes the token out of the address bar. sessionStorage still has it for reloads. */
export function hideInviteToken(): void {
    const url = new URL(window.location.href);
    if (!url.searchParams.has('invite')) return;
    url.searchParams.delete('invite');
    history.replaceState(history.state, '', url.pathname + url.search + url.hash);
}

/** Ends invite mode for an already authenticated user (login with an existing account, or link opened while logged in). */
export function endInviteMode(): void {
    if (typeof window === 'undefined') return;
    clearInviteToken();
    hideInviteToken();
    inviteActive.set(false);
}
