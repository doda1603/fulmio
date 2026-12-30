import { t } from '@lingui/core/macro';
import { config } from './config';
import { authService } from './authService';
import { serverText } from './i18n/serverText';

export interface ModulePermissions {
  weather: boolean;
  courses: boolean;
  shopping_list: boolean;
  forex: boolean;
  consumption_tracker: boolean;
  finance_plan: boolean;
  crew: boolean;
}

export interface AdminUser {
  id: string;
  username: string;
  is_admin?: boolean;
  shares_default_list?: boolean;
  theme_preference?: string;
  module_permissions?: ModulePermissions;
  last_activity?: string | null;
  created_at: string;
  updated_at: string;
}

export interface AdminInviteUse {
  user_id: string;
  username: string;
  used_at: string;
}

export type AdminInviteStatus = 'active' | 'expired' | 'used_up' | 'revoked';

export interface AdminInvite {
  id: string;
  label: string;
  module_permissions: ModulePermissions;
  max_uses: number;
  use_count: number;
  expires_at: string | null;
  revoked_at: string | null;
  created_by: string;
  created_at: string;
  status: AdminInviteStatus;
  used_by: AdminInviteUse[];
}

export interface CreateInvitePayload {
  label?: string;
  module_permissions: Partial<ModulePermissions>;
  max_uses: number;
  expires_in_days: number;
}

export interface CountryVisitors {
  /** Two letters, XX if it is not known */
  country_code: string;
  count: number;
}

export interface VisitorStats {
  period: string;
  total: number;
  countries: CountryVisitors[];
}

export interface ModuleUsageRow {
  user_id: string;
  username: string;
  module: string;
  calls: number;
}

export interface ModuleTotalRow {
  module: string;
  calls: number;
}

export interface ModuleUsageStats {
  period: string;
  totals: ModuleTotalRow[];
  per_user: ModuleUsageRow[];
}

export interface SystemRuntime {
  heap_mb: number;
  sys_mb: number;
  memory_limit_mb?: number;
  goroutines: number;
  uptime_seconds: number;
  go_version: string;
}

export interface SystemStatus {
  database: 'ok' | 'error';
  details?: string;
  database_ping_ms?: number;
  user_count?: number;
  runtime?: SystemRuntime;
}

/** What the API says about an error. Anything but JSON comes from something in between and is no text for people. */
/** A password an admin chooses does not go to the server either. The account only gets its keys once somebody signs in with it. */
async function signInFor(password: string) {
  const { newSignIn } = await import('./account/secrets');
  return (await newSignIn(password)).signIn;
}

async function readError(res: Response, fallback: string): Promise<string> {
  return serverText(await res.json().catch(() => null), fallback);
}

export const adminService = {
  async listUsers(): Promise<AdminUser[]> {
    const res = await fetch(`${config.apiBaseUrl}/admin/users`, {
      headers: authService.getAuthHeaders(),
    });
    if (!res.ok) throw new Error(t`Fehler beim Laden der Benutzer`);
    const data = await res.json();
    return data.users as AdminUser[];
  },

  async updateUser(id: string, { password, ...payload }: { username?: string; password?: string; theme_preference?: string }): Promise<AdminUser> {
    const login = password ? await signInFor(password) : undefined;
    const res = await fetch(`${config.apiBaseUrl}/admin/users/${id}`, {
      method: 'PUT',
      headers: authService.getAuthHeaders(),
      body: JSON.stringify({ ...payload, login }),
    });
    if (!res.ok) {
      throw new Error(await readError(res, t`Fehler beim Aktualisieren des Benutzers`));
    }
    const data = await res.json();
    return data.user as AdminUser;
  },

  async deleteUser(id: string): Promise<void> {
    const res = await fetch(`${config.apiBaseUrl}/admin/users/${id}`, {
      method: 'DELETE',
      headers: authService.getAuthHeaders(),
    });
    if (!res.ok) {
      throw new Error(await readError(res, t`Fehler beim Löschen des Benutzers`));
    }
  },

  async createUser(username: string, password: string, is_admin: boolean, flags?: { shares_default_list?: boolean }): Promise<AdminUser> {
    const res = await fetch(`${config.apiBaseUrl}/admin/users`, {
      method: 'POST',
      headers: authService.getAuthHeaders(),
      body: JSON.stringify({ username, login: await signInFor(password), is_admin, shares_default_list: flags?.shares_default_list ?? false }),
    });
    if (!res.ok) {
      throw new Error(await readError(res, t`Fehler beim Erstellen des Benutzers`));
    }
    const data = await res.json();
    return data.user as AdminUser;
  },

  async setUserAdmin(id: string, is_admin: boolean): Promise<void> {
    const res = await fetch(`${config.apiBaseUrl}/admin/users/${id}/admin`, {
      method: 'PUT',
      headers: authService.getAuthHeaders(),
      body: JSON.stringify({ is_admin }),
    });
    if (!res.ok) {
      throw new Error(await readError(res, t`Fehler beim Aktualisieren des Admin-Status`));
    }
  },



  async setUserSharesDefaultList(id: string, shares_default_list: boolean): Promise<void> {
    const res = await fetch(`${config.apiBaseUrl}/admin/users/${id}/shared-list`, {
      method: 'PUT',
      headers: authService.getAuthHeaders(),
      body: JSON.stringify({ shares_default_list }),
    });
    if (!res.ok) {
      throw new Error(await readError(res, t`Fehler beim Aktualisieren der gemeinsamen Liste`));
    }
  },

  async setModulePermissions(id: string, permissions: ModulePermissions): Promise<void> {
    const res = await fetch(`${config.apiBaseUrl}/admin/users/${id}/permissions`, {
      method: 'PUT',
      headers: authService.getAuthHeaders(),
      body: JSON.stringify(permissions),
    });
    if (!res.ok) {
      throw new Error(await readError(res, t`Fehler beim Aktualisieren der Modul-Berechtigungen`));
    }
  },

  async listInvites(): Promise<AdminInvite[]> {
    const res = await fetch(`${config.apiBaseUrl}/admin/invites`, {
      headers: authService.getAuthHeaders(),
    });
    if (!res.ok) throw new Error(t`Fehler beim Laden der Einladungen`);
    const data = await res.json();
    return data.invites as AdminInvite[];
  },

  async createInvite(payload: CreateInvitePayload): Promise<{ invite: AdminInvite; token: string }> {
    const res = await fetch(`${config.apiBaseUrl}/admin/invites`, {
      method: 'POST',
      headers: authService.getAuthHeaders(),
      body: JSON.stringify(payload),
    });
    if (!res.ok) {
      throw new Error(await readError(res, t`Fehler beim Erstellen der Einladung`));
    }
    return res.json();
  },

  async revokeInvite(id: string): Promise<void> {
    const res = await fetch(`${config.apiBaseUrl}/admin/invites/${id}`, {
      method: 'DELETE',
      headers: authService.getAuthHeaders(),
    });
    if (!res.ok) {
      throw new Error(await readError(res, t`Fehler beim Widerrufen der Einladung`));
    }
  },

  async getStatus(): Promise<SystemStatus> {
    const res = await fetch(`${config.apiBaseUrl}/admin/status`, {
      headers: authService.getAuthHeaders(),
    });
    if (!res.ok) throw new Error(t`Fehler beim Laden des Systemstatus`);
    return res.json();
  },

  async getVisitorStats(period: 'today' | 'yesterday' | '7days' = 'today'): Promise<VisitorStats> {
    const res = await fetch(`${config.apiBaseUrl}/admin/analytics/visitors?period=${period}`, {
      headers: authService.getAuthHeaders(),
    });
    if (!res.ok) throw new Error(t`Fehler beim Laden der Besucherstatistiken`);
    return res.json();
  },

  async getModuleUsage(period: 'today' | 'yesterday' | '7days' | '30days' = '7days'): Promise<ModuleUsageStats> {
    const res = await fetch(`${config.apiBaseUrl}/admin/analytics/modules?period=${period}`, {
      headers: authService.getAuthHeaders(),
    });
    if (!res.ok) throw new Error(t`Fehler beim Laden der Modulnutzung`);
    return res.json();
  },
};
