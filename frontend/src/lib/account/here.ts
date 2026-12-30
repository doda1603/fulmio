import { authService } from '../authService';
import { keysApi } from '../crew/api';
import { openWithCrewCode } from '../crew/identity';
import { identityStore, type StoredAccount } from '../crew/identityStore';
import { holdsSession } from '../pwa/accountData';
import { accountApi } from './accountApi';
import { createAccountKeys } from './accountKeys';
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

export const accountKeys = createAccountKeys({
	api: accountApi(() => authService.getAuthHeaders()),
	store: { account, saveAccount: identityStore.saveAccount },
	openCrew: async (code) => openWithCrewCode((await keysApi('').get()).identity, code),
	signedIn: holdsSession
});
