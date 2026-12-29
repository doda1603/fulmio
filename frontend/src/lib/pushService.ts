import { t } from '@lingui/core/macro';
import { config } from './config';
import { authService, isAuthenticated } from './authService';
import { get } from './store';
import type { PushPreferences } from './weather/pushPreferences';
import { forgetInFlight, shareInFlight } from './inFlight';

const PREFERENCES_REQUEST = 'push/preferences';

export interface QuietHours {
  enabled: boolean;
  /** HH:MM */
  start: string;
  end: string;
}

/** Settings of the account. The device itself is in lib/push/pushHere.ts. */
export const pushService = {
  async getPreferences(): Promise<PushPreferences | null> {
    if (!get(isAuthenticated)) return null;
    const prefs = await shareInFlight(PREFERENCES_REQUEST, async () => {
      try {
        const res = await fetch(`${config.apiBaseUrl}/push/preferences`, {
          headers: authService.getAuthHeaders(),
        });
        if (!res.ok) return null;
        return (await res.json()) as PushPreferences;
      } catch (e) {
        console.warn('[push] loading preferences failed', e);
        return null;
      }
    });
    // A separate copy per caller: forms change the values directly
    return prefs ? (JSON.parse(JSON.stringify(prefs)) as PushPreferences) : null;
  },

  /** Without the quiet hours: they apply to all modules and have their own place (saveQuietHours). */
  async savePreferences(prefs: PushPreferences): Promise<boolean> {
    try {
      const res = await fetch(`${config.apiBaseUrl}/push/preferences`, {
        method: 'PUT',
        headers: { ...authService.getAuthHeaders(), 'Content-Type': 'application/json' },
        body: JSON.stringify({ ...prefs, quiet_enabled: undefined, quiet_start: undefined, quiet_end: undefined }),
      });
      forgetInFlight(PREFERENCES_REQUEST);
      return res.ok;
    } catch (e) {
      console.warn('[push] saving preferences failed', e);
      return false;
    }
  },

  async saveQuietHours(quiet: QuietHours): Promise<void> {
    const res = await fetch(`${config.apiBaseUrl}/push/quiet-hours`, {
      method: 'PUT',
      headers: { ...authService.getAuthHeaders(), 'Content-Type': 'application/json' },
      body: JSON.stringify(quiet),
    });
    forgetInFlight(PREFERENCES_REQUEST);
    if (!res.ok) throw new Error(t`Die Ruhezeit ließ sich nicht speichern.`);
  },

  async hasWidgetToken(): Promise<boolean> {
    if (!get(isAuthenticated)) return false;
    try {
      const res = await fetch(`${config.apiBaseUrl}/push/widget-token`, { headers: authService.getAuthHeaders() });
      if (!res.ok) return false;
      return ((await res.json()) as { exists?: boolean }).exists === true;
    } catch {
      return false;
    }
  },

  /** Creates the access anew; this invalidates the old one. */
  async createWidgetToken(): Promise<string | null> {
    try {
      const res = await fetch(`${config.apiBaseUrl}/push/widget-token`, {
        method: 'POST',
        headers: authService.getAuthHeaders(),
      });
      if (!res.ok) return null;
      return ((await res.json()) as { token?: string }).token ?? null;
    } catch {
      return null;
    }
  },

  async deleteWidgetToken(): Promise<boolean> {
    try {
      const res = await fetch(`${config.apiBaseUrl}/push/widget-token`, {
        method: 'DELETE',
        headers: authService.getAuthHeaders(),
      });
      return res.ok;
    } catch {
      return false;
    }
  },
};
