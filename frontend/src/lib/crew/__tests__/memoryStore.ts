import type { OwnIdentity } from '../identity';
import { tighter, type Bond, type IdentityStore, type Pin, type StoredAccount } from '../identityStore';

/** What lies in IndexedDB otherwise. A device keeps it when the page is loaded anew. */
export function memoryStore() {
	const accounts = new Map<string, StoredAccount>();
	const own = new Map<string, OwnIdentity[]>();
	const pins = new Map<string, Pin>();
	const bonds = new Map<string, Bond>();
	const names = new Map<string, string>();
	const store: IdentityStore = {
		account: async (id) => accounts.get(id) ?? null,
		saveAccount: async (id, account) => void accounts.set(id, account),
		own: async (id) => own.get(id) ?? [],
		saveOwn: async (one) => void own.set(one.user, [one, ...(own.get(one.user) ?? []).filter((o) => o.version !== one.version)].sort((a, b) => b.version - a.version)),
		pin: async (id, other) => pins.get(`${id}:${other}`) ?? null,
		savePin: async (id, other, pin) => void pins.set(`${id}:${other}`, pin),
		bond: async (id, channel) => bonds.get(`${id}:${channel}`) ?? null,
		bind: async (id, channel, more) => void bonds.set(`${id}:${channel}`, tighter(bonds.get(`${id}:${channel}`), more)),
		named: async (id, name) => names.get(`${id}:${name.toLowerCase()}`) ?? null,
		saveName: async (id, name, peer) => void names.set(`${id}:${name.toLowerCase()}`, peer)
	};
	return { store, accounts, own, pins, bonds, names };
}
