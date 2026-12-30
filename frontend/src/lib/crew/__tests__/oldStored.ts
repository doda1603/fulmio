import { accountKeyFrom } from '../../account/secrets';
import { deriveKey, newCode, newSalt, readCode, wrapSlot } from '../../crypto/keySlots';
import { createIdentity, type OwnIdentity, type StoredIdentity } from '../identity';

/**
 * Keys as Crew made them for a few days in December 2026: a root key of their own, wrapped for a code
 * that began with CREW. `own` is what lies on a device from then.
 */
export async function oldStored(user: string): Promise<{ stored: StoredIdentity; own: OwnIdentity; root: Uint8Array<ArrayBuffer>; code: string }> {
	const root = crypto.getRandomValues(new Uint8Array(32));
	const { secret, ...own } = await createIdentity(user, 1, await accountKeyFrom(root));
	const [code, salt, iter] = [readCode(newCode(16))!, newSalt(), 1000];
	const recovery = await wrapSlot(root, await deriveKey(code, salt, iter), 'recovery', salt, iter);
	return { stored: { user, version: 1, public: own.public, secret: secret!, key_id: '', recovery }, own, root, code };
}
