import { t } from '@lingui/core/macro';
import { authService } from './authService';
import { config } from './config';
import { serverText } from './i18n/serverText';

/** Admin access to the finance plans. The page itself and the device: see financePlanDevice.ts. */

export interface FinancePlanMember {
	user_id: string;
	username: string;
	joined_at: string;
}

/** What admins see: names, members, size. Never the plan itself, which is encrypted anyway. */
export interface FinancePlanAdmin {
	id: string;
	name: string;
	icon: string;
	version: number;
	data_bytes: number;
	data_updated_at: string | null;
	created_at: string;
	members: FinancePlanMember[];
}

const adminUrl = () => `${config.apiBaseUrl}/admin/finance-plans`;

async function request<T>(url: string, method = 'GET', body?: unknown): Promise<T> {
	const headers: Record<string, string> = { ...authService.getAuthHeaders(), Accept: 'application/json' };
	if (body !== undefined) headers['Content-Type'] = 'application/json';
	const response = await fetch(url, { method, headers, body: body === undefined ? undefined : JSON.stringify(body) });
	if (!response.ok) {
		let message = t`Unbekannter Fehler`;
		try {
			message = serverText(await response.json(), message);
		} catch {
			// keep the generic message
		}
		throw new Error(message);
	}
	return response.json() as Promise<T>;
}

/** Who shares which finance plan – admins only. */
export const financePlanAdminService = {
	async listPlans(): Promise<FinancePlanAdmin[]> {
		const data = await request<{ plans: FinancePlanAdmin[] }>(adminUrl());
		return data.plans ?? [];
	},

	createPlan(name: string, icon: string, memberIds: string[]): Promise<FinancePlanAdmin> {
		return request(adminUrl(), 'POST', { name, icon, member_ids: memberIds });
	},

	updatePlan(id: string, updates: { name?: string; icon?: string }): Promise<FinancePlanAdmin> {
		return request(`${adminUrl()}/${id}`, 'PUT', updates);
	},

	async deletePlan(id: string): Promise<void> {
		await request(`${adminUrl()}/${id}`, 'DELETE');
	},

	addMember(id: string, userId: string): Promise<FinancePlanAdmin> {
		return request(`${adminUrl()}/${id}/members`, 'POST', { user_id: userId });
	},

	async removeMember(id: string, userId: string): Promise<void> {
		await request(`${adminUrl()}/${id}/members/${userId}`, 'DELETE');
	}
};
