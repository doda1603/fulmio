import { t } from '@lingui/core/macro';
import type { KeysAnswer } from './account/accountKeys';
import { writable } from './store';
import { config } from './config';
import type { Language } from './i18n/languages';
import { serverText } from './i18n/serverText';
import { whyNot } from './net/whyNot';
import { followAccountLanguage, takeAccountLanguage } from './i18n/switchLanguage';
import { shareInFlight } from './inFlight';
import { trackBackendContact } from './net/backendWake';
import { themeManager } from './stores/theme';
import { clearFinancePlanDevice } from './financePlanDevice';
import { claimDeviceFor, forgetAccount, releaseDevice } from './pwa/accountData';

// Types
export type ThemePreference = 'light' | 'dark' | 'system';

export interface ModulePermissions {
    weather: boolean;
    courses: boolean;
    shopping_list: boolean;
    forex: boolean;
    consumption_tracker: boolean;
    finance_plan: boolean;
    crew: boolean;
}

export interface User {
    id: string;
    username: string;
    is_admin?: boolean;
    shares_default_list?: boolean;
    theme_preference?: ThemePreference;
    language?: string;
    weather_model?: string;
    use_gps_default?: boolean;
    dashboard_widget_order?: string;
    module_permissions?: ModulePermissions;
    enabled_modules?: ModulePermissions;
    effective_modules?: ModulePermissions;
    last_activity?: string | null;
}

export interface LoginRequest {
    username: string;
    password: string;
}

export interface RegisterRequest {
    username: string;
    password: string;
    enabled_modules: ModulePermissions;
    challenge: string;
    nonce: number;
    language: Language;
    invite_token?: string;
}

export interface InviteInfo {
    valid: boolean;
    modules: (keyof ModulePermissions)[];
}

export interface LoginResponse {
    token: string;
    user: User;
}

export interface RegisterResponse extends LoginResponse {
    recovery_code: string;
}

export interface RecoverRequest {
    username: string;
    recovery_code: string;
    new_password: string;
}

export interface RecoverResponse {
    new_recovery_code: string;
}

/** Only needed where somebody types a password, so not every page loads it. */
const accountTools = async () => {
    const [{ accountKeys }, { askAccount, Refused }, { WrongCode }] = await Promise.all([import('./account/here'), import('./account/accountApi'), import('./account/accountKeys')]);
    return { accountKeys, askAccount, Refused, WrongCode };
};

const KEYS_MS = 10_000;

/** Nobody waits at the door for the keys. If something goes wrong with them, Crew asks for the password later. */
const inTime = (work: Promise<unknown>) =>
    Promise.race([work.catch((error) => console.error('Account key:', error)), new Promise((resolve) => setTimeout(resolve, KEYS_MS))]);

// Stores
export const isAuthenticated = writable<boolean>(false);
export const currentUser = writable<User | null>(null);
export const authToken = writable<string | null>(null);

class AuthService {
    private token: string | null = null;
    private currentTheme: ThemePreference = 'system';

    constructor() {
        // Initialize from localStorage on startup
        this.initializeFromStorage();
    }

    private initializeFromStorage() {
        if (typeof window !== 'undefined') {
            const token = localStorage.getItem('auth_token');
            const userStr = localStorage.getItem('current_user');

            if (token && userStr) {
                try {
                    const user = JSON.parse(userStr);
                    this.setAuthState(token, user);
                } catch (error) {
                    console.error('Error parsing stored user data:', error);
                    this.clearAuthState();
                }
            }
        }
    }

    private getStoredUser(): User | null {
        if (typeof window === 'undefined') return null;
        const userStr = localStorage.getItem('current_user');
        if (!userStr) return null;
        try {
            return JSON.parse(userStr) as User;
        } catch {
            return null;
        }
    }

    private setAuthState(token: string, user: User) {
        this.token = token;

        // Update stores
        authToken.set(token);
        currentUser.set(user);
        isAuthenticated.set(true);

        this.store(token, user);

        this.applyThemePreference(user.theme_preference);
    }

    private store(token: string, user: User) {
        if (typeof window !== 'undefined') {
            localStorage.setItem('auth_token', token);
            localStorage.setItem('current_user', JSON.stringify(user));
        }
    }

    private async clearAuthState() {
        this.token = null;

        // Update stores
        authToken.set(null);
        currentUser.set(null);
        isAuthenticated.set(false);

        // Clear localStorage
        if (typeof window !== 'undefined') {
            localStorage.removeItem('auth_token');
            localStorage.removeItem('current_user');
        }
    }

    /**
     * The password stays on the device, see account/secrets.ts. Signing in also brings the key for
     * encrypted conversations here.
     */
    async login({ username, password }: LoginRequest): Promise<LoginResponse> {
        try {
            await this.signingOut;
            const { accountKeys, askAccount } = await accountTools();
            const shown = await accountKeys.show(username, password);
            const data = await askAccount<LoginResponse & { keys: KeysAnswer }>('login', 'POST', { username, proof: shown.proof, next: shown.next }, {}, t`Anmeldung fehlgeschlagen`);

            // Caches of another account must be gone before the first request of this one
            await claimDeviceFor(data.user.id);
            this.store(data.token, data.user);
            this.token = data.token;
            if (typeof window !== 'undefined') {
                localStorage.removeItem('auth_info');
            }
            await inTime(accountKeys.settle(data.user.id, shown, data.keys));
            // The page is about to load anew in the language of the account, signed in. Until then
            // the form stays as it is.
            if (takeAccountLanguage(data.user.language)) await new Promise(() => {});
            this.setAuthState(data.token, data.user);

            return data;
        } catch (error) {
            console.error('Login error:', error);
            throw error;
        }
    }

    async register({ password, ...data }: RegisterRequest): Promise<RegisterResponse> {
        try {
            const { accountKeys, askAccount } = await accountTools();
            const { login, code, key, recoveryCode, keep } = await accountKeys.make(password);
            const result = await askAccount<LoginResponse>('register', 'POST', { ...data, login, code, key }, {}, t`Registrierung fehlgeschlagen`);

            await claimDeviceFor(result.user.id);
            this.setAuthState(result.token, result.user);
            if (typeof window !== 'undefined') {
                localStorage.removeItem('auth_info');
            }
            await inTime(keep(result.user.id));

            return { ...result, recovery_code: recoveryCode };
        } catch (error) {
            console.error('Register error:', error);
            throw error;
        }
    }

    async recoverPassword({ username, recovery_code, new_password }: RecoverRequest): Promise<RecoverResponse> {
        const { accountKeys, WrongCode } = await accountTools();
        try {
            return { new_recovery_code: await accountKeys.recover(username, recovery_code, new_password) };
        } catch (error) {
            throw error instanceof WrongCode ? new Error(serverText({ code: 'recovery_wrong' }, '')) : error;
        }
    }

    /** Who is signed in, for everything that asks for the password once more */
    private who(): { id: string; username: string } {
        const user = this.getStoredUser();
        if (!this.token || !user) throw new Error(t`Nicht authentifiziert`);
        return user;
    }

    async generateRecoveryCode(password: string): Promise<{ recovery_code: string }> {
        const { accountKeys } = await accountTools();
        const code = accountKeys.newCode();
        await accountKeys.setCode(this.who(), password, code);
        return { recovery_code: code };
    }

    // Returns the invited modules, or null if the invite link is invalid/expired
    async getInvite(token: string): Promise<InviteInfo | null> {
        const response = await fetch(`${config.apiBaseUrl}/auth/invite/${encodeURIComponent(token)}`);
        if (response.status === 404) {
            return null;
        }
        if (!response.ok) {
            const errorData = await response.json().catch(() => ({}));
            throw new Error(serverText(errorData, t`Einladung konnte nicht geprüft werden`));
        }
        const data: InviteInfo = await response.json();
        return data.valid ? data : null;
    }

    async fetchPowChallenge(): Promise<{ challenge: string; difficulty: number }> {
        const response = await fetch(`${config.apiBaseUrl}/auth/pow-challenge`);
        if (!response.ok) {
            throw new Error(t`Challenge konnte nicht geladen werden`);
        }
        return response.json();
    }

    /** Runs before signing out, while the session still counts. Set in start.ts, so that not every page loads push. */
    beforeLogout: (() => Promise<unknown>) | null = null;

    async logout(): Promise<void> {
        // Finance plan: delete keys and plaintext data first, not only after the server's response.
        // If the backend is just waking up or the request hangs, they would otherwise be left behind when
        // someone closes the tab. (It is there once more in the finally block to be safe.)
        try {
            clearFinancePlanDevice();
        } catch (error) {
            console.error('Finanzplan cleanup failed:', error);
        }
        const token = this.token;
        if (token) {
            // Without it this device would go on showing messages of the account. A sleeping
            // server must not hold up signing out.
            await Promise.race([
                this.beforeLogout?.().catch((error) => console.error('Cleanup before logout failed:', error)),
                new Promise((resolve) => setTimeout(resolve, 3000)),
            ]);
            // Ends the session on the server. The device does not wait for the answer: that can take
            // a minute, and whoever closes the tab meanwhile would leave everything behind.
            this.signingOut = fetch(`${config.apiBaseUrl}/auth/logout`, {
                method: 'POST',
                headers: { 'Authorization': `Bearer ${token}`, 'Content-Type': 'application/json' },
                keepalive: true,
            }).catch((error) => console.error('Logout API error:', error));
        }
        await this.clearDevice();
    }

    /** The end of the last session. It ends all of the account, so a new one has to begin after it. */
    private signingOut: Promise<unknown> = Promise.resolve();

    /** Nothing of the account stays on this device, whatever the server said. */
    private async clearDevice(): Promise<void> {
        // Finanzplan: key and cached plan on this device
        try {
            clearFinancePlanDevice();
        } catch (error) {
            console.error('Finanzplan cleanup failed:', error);
        }
        // Service-worker caches and local copies of this account (lib/pwa/accountData.ts)
        await releaseDevice();
        // Always clear local auth state
        await this.clearAuthState();
        // Once more: up to here the account counted as signed in, and what was still on its way may just have been put away
        await releaseDevice();
    }

    /** Deletes the account for good, on the server. This device follows with leaveDeletedAccount(). */
    async deleteAccount(password: string): Promise<void> {
        let response: Response;
        try {
            const { proof } = await (await accountTools()).accountKeys.show(this.who().username, password);
            response = await fetch(`${config.apiBaseUrl}/auth/delete-account`, {
                method: 'POST',
                headers: this.getAuthHeaders(),
                body: JSON.stringify({ proof }),
            });
        } catch {
            throw new Error(t`Keine Antwort vom Server. Lade die Seite neu: Bist du dann noch angemeldet, ist dein Konto noch da.`);
        }
        if (response.ok) return;
        if (response.status === 401) throw new Error(t`Deine Sitzung ist abgelaufen. Bitte lade die Seite neu und melde dich an.`);
        const body = await response.json().catch(() => ({}));
        if (body.error === 'offline') throw new Error(t`Keine Internetverbindung. Dein Konto ist noch da.`);
        throw new Error(serverText(body, t`Das hat nicht geklappt. Dein Konto ist noch da.`));
    }

    /** After deleteAccount(): signs out here and leaves nothing behind, not even what outlives signing out. */
    async leaveDeletedAccount(userId: string): Promise<void> {
        await Promise.race([
            this.beforeLogout?.().catch((error) => console.error('Cleanup after deletion failed:', error)),
            new Promise((resolve) => setTimeout(resolve, 3000)),
        ]);
        await this.clearDevice();
        forgetAccount(userId);
        // Changes to shopping lists that were still waiting to be sent
        await import('./shoppingOfflineQueue').then(({ forgetQueueOf }) => forgetQueueOf(userId)).catch(() => {});
    }

    /**
     * Checks the session. AuthGuard and the page itself ask at the same time while loading,
     * both get the response of the same request.
     */
    getCurrentUser(): Promise<User | null> {
        return shareInFlight(`auth/me:${this.token ?? ''}`, () => this.loadCurrentUser());
    }

    private async loadCurrentUser(): Promise<User | null> {
        if (!this.token) {
            return null;
        }

        // If offline, don't attempt network and don't clear auth; return stored user if available
        if (typeof navigator !== 'undefined' && !navigator.onLine) {
            const stored = this.getStoredUser();
            if (stored) {
                currentUser.set(stored);
                return stored;
            }
            return null;
        }

        try {
            const request = fetch(`${config.apiBaseUrl}/auth/me`, {
                headers: {
                    'Authorization': `Bearer ${this.token}`,
                },
            });
            trackBackendContact(request);
            const response = await request;

            if (!response.ok) {
                // Only clear auth on 401 or explicit revocation messages; otherwise keep session
                let shouldClear = false;
                let info = '';
                try {
                    const err = await response.json();
                    const msg = (err && (err.error || err.message)) || '';
                    if (msg.toLowerCase().includes('revoked')) {
                        info = t`Deine Sitzung wurde beendet. Bitte melde dich erneut an.`;
                        shouldClear = true;
                    }
                } catch { }
                if (response.status === 401) {
                    info = info || t`Deine Sitzung ist abgelaufen. Bitte melde dich erneut an.`;
                    shouldClear = true;
                }
                if (typeof window !== 'undefined' && info) {
                    localStorage.setItem('auth_info', info);
                }
                if (shouldClear) {
                    this.clearAuthState();
                    return null;
                }
                const stored = this.getStoredUser();
                if (stored) {
                    currentUser.set(stored);
                    return stored;
                }
                return null;
            }

            const user: User = await response.json();
            currentUser.set(user);
            if (typeof window !== 'undefined') {
                localStorage.setItem('current_user', JSON.stringify(user));
            }
            this.applyThemePreference(user.theme_preference);
            followAccountLanguage(user.language);
            return user;
        } catch (error) {
            // Network failure or CORS/transient issues: do not clear auth; use stored user if any
            console.error('Get current user error:', error);
            const stored = this.getStoredUser();
            if (stored) {
                currentUser.set(stored);
                return stored;
            }
            return null;
        }
    }

    /** Stores a setting of the account and takes over what the server made of it. */
    private async saveSetting(path: string, setting: object, fallback: string): Promise<User> {
        if (!this.token) {
            throw new Error(t`Nicht authentifiziert`);
        }

        const response = await fetch(`${config.apiBaseUrl}/auth/${path}`, {
            method: 'PUT',
            headers: {
                ...this.getAuthHeaders(),
                'Authorization': `Bearer ${this.token}`,
            },
            body: JSON.stringify(setting),
        }).catch(() => null);
        if (!response?.ok) throw new Error(await whyNot(response, fallback));

        const data = await response.json();
        const updatedUser = data.user as User;
        // Keep the token, but refresh the stores and the theme
        this.setAuthState(this.token, updatedUser);
        return updatedUser;
    }

    updateThemePreference(theme: ThemePreference): Promise<User> {
        return this.saveSetting('theme', { theme }, t`Theme konnte nicht gespeichert werden`);
    }

    /** Only stores it, switching is up to switchLanguage() */
    async updateLanguage(next: Language): Promise<void> {
        // Without a connection fetch throws in the words of the browser
        const response = await fetch(`${config.apiBaseUrl}/auth/language`, {
            method: 'PUT',
            headers: this.getAuthHeaders(),
            body: JSON.stringify({ language: next }),
        }).catch(() => null);
        if (!response?.ok) throw new Error(t`Die Sprache ließ sich nicht speichern. Bitte versuch es noch einmal.`);
    }

    updateWeatherModel(model: string): Promise<User> {
        return this.saveSetting('weather-model', { model }, t`Wettermodell konnte nicht gespeichert werden`);
    }

    updateUseGpsDefault(useGpsDefault: boolean): Promise<User> {
        return this.saveSetting('gps-default', { use_gps_default: useGpsDefault }, t`GPS-Einstellung konnte nicht gespeichert werden`);
    }

    updateDashboardOrder(order: string): Promise<User> {
        return this.saveSetting('dashboard-order', { order }, t`Dashboard-Reihenfolge konnte nicht gespeichert werden`);
    }

    updateEnabledModules(modules: ModulePermissions): Promise<User> {
        return this.saveSetting('enabled-modules', modules, t`Module konnten nicht gespeichert werden`);
    }

    async changePassword(oldPassword: string, newPassword: string): Promise<void> {
        const { accountKeys, Refused } = await accountTools();
        const token = await accountKeys.changePassword(this.who(), oldPassword, newPassword).catch((error) => {
            throw error instanceof Refused && error.code === 'password_wrong' ? new Error(t`Das alte Passwort stimmt nicht.`) : error;
        });
        // Update token in local state (old tokens were revoked)
        this.token = token;
        authToken.set(token);
        if (typeof window !== 'undefined') {
            localStorage.setItem('auth_token', token);
        }
    }

    getAuthHeaders(): Record<string, string> {
        const headers: Record<string, string> = {
            'Content-Type': 'application/json; charset=utf-8',
        };

        if (this.token) {
            headers['Authorization'] = `Bearer ${this.token}`;
        }

        return headers;
    }

    getToken(): string | null {
        return this.token;
    }

    isLoggedIn(): boolean {
        return this.token !== null;
    }

    getUser(): User | null {
        return this.getStoredUser();
    }

    private normalizeTheme(theme?: string | null): ThemePreference {
        if (theme === 'dark' || theme === 'light') {
            return theme;
        }
        return 'system';
    }

    private applyThemePreference(theme?: ThemePreference | null) {
        if (typeof window === 'undefined') {
            return;
        }

        const normalized = this.normalizeTheme(theme ?? null);
        this.currentTheme = normalized;

        // Use themeManager to apply theme
        themeManager.setTheme(normalized);
    }
}

// Export singleton instance
export const authService = new AuthService();
