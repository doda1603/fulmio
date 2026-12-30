import { authService } from '../authService';
import { config } from '../config';
import { keysApi } from '../crew/api';
import { openWithCrewCode } from '../crew/identity';
import { identityStore, type StoredAccount } from '../crew/identityStore';
import { mayUse } from '../moduleAccess';
import { holdsSession } from '../pwa/accountData';
import { accountApi } from './accountApi';
import { createAccountKeys } from './accountKeys';
import { movePlanKey, type PlanKeyApi } from './planKey';
import { accountKeyFrom } from './secrets';

/**
 * The account key on this device. Loaded with import() where somebody signs in or types a password,
 * otherwise every page would bring it along.
 */

/** A device from before December 30, 2026 only has the root key of Crew. That one becomes the account key. */
async function account(user: string): Promise<StoredAccount | null> {
	const found = await identityStore.account(user);
	if (found) return found;
	const root = (await identityStore.own(user)).at(0)?.root;
	return root ? { ...(await accountKeyFrom(root)), coded: false } : null;
}

/** The key that counts here, null if this device has not seen the password since then */
export const accountHere = (user: string): Promise<StoredAccount | null> => identityStore.account(user);

async function askPlan<T>(body?: object): Promise<T> {
	const response = await fetch(`${config.apiBaseUrl}/finance-plan/key`, { method: body ? 'PUT' : 'GET', headers: authService.getAuthHeaders(), ...(body && { body: JSON.stringify(body) }) });
	if (!response.ok) throw new Error(`finance-plan/key ${response.status}`);
	return response.json() as Promise<T>;
}
const planKeyApi: PlanKeyApi = { get: () => askPlan(), put: (plan_id, key) => askPlan({ plan_id, key }) };

export const accountKeys = createAccountKeys({
	api: accountApi(() => authService.getAuthHeaders()),
	store: { account, saveAccount: identityStore.saveAccount },
	openCrew: async (code) => openWithCrewCode((await keysApi('').get()).identity, code),
	moved: async (before, now) => {
		if (mayUse(authService.getUser(), 'finance_plan')) await movePlanKey(planKeyApi, before, now);
	},
	signedIn: holdsSession
});
