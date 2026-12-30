import { hash } from 'bcryptjs';
import { memoryStore } from '../../crew/__tests__/memoryStore';
import { openWithCrewCode, type StoredIdentity } from '../../crew/identity';
import type { StoredAccount } from '../../crew/identityStore';
import { createAccountKeys, Moved, type AccountApi, type KeysAnswer, type ServerKey } from '../accountKeys';
import { accountKeyFrom, type SignIn } from '../secrets';

const ITER = 1000; // fast in the tests

interface Account {
	login: SignIn | null;
	/** Before December 30, 2026: a hash of the password itself */
	old: string;
	/** What the device makes of a recovery code, or an old one as it is */
	code: string;
	key: (ServerKey & { proof: string }) | null;
	crewOnly: boolean;
	identity: StoredIdentity | null;
}

const refuse = (what: string): never => {
	throw new Error(what);
};

/** The server as in backend/internal/repository/account_key_repository.go, and as many devices as wanted */
export function world() {
	const accounts = new Map<string, Account>();
	/** Everything that has ever gone to the server */
	const sent: string[] = [];

	const answer = ({ key, crewOnly }: Account): KeysAnswer => ({ key: key && { id: key.id, password: key.password, recovery: key.recovery }, crew_only: !key && crewOnly });
	const check = (account: Account, proof: string) => void (proof === (account.login?.proof ?? account.old) || refuse('password_wrong'));
	const has = (account: Account, id: string, proof: string) => void ((account.key?.id === id && account.key.proof === proof) || refuse('keys_moved'));

	function device(user: string) {
		const memory = memoryStore();
		const mine = () => accounts.get(user)!;
		const byName = (name: string) => accounts.get(name) ?? refuse('recovery_wrong');
		const withCode = (body: Parameters<AccountApi['openRecovery']>[0]) => {
			const account = byName(body.username);
			return account.code === ('code' in body ? body.code : body.recovery_code) ? account : refuse('recovery_wrong');
		};
		const real: AccountApi = {
			salt: async (name) => (byName(name).login ? { salt: byName(name).login!.salt } : { old: byName(name).old.slice(0, 29) }),
			open: async (proof, next) => {
				check(mine(), proof);
				if (!mine().login && next) mine().login = next;
				return answer(mine());
			},
			put: async ({ proof, was, key, code }) => {
				check(mine(), proof);
				if ((mine().key?.id ?? '') !== was) throw new Moved();
				mine().key = { ...key, recovery: key.recovery ?? null };
				if (code) mine().code = code;
			},
			rewrap: async ({ proof, id, key_proof, slot }) => {
				check(mine(), proof);
				has(mine(), id, key_proof);
				mine().key!.password = slot;
			},
			setCode: async ({ proof, code, key }) => {
				check(mine(), proof);
				if (key) has(mine(), key.id, key.proof);
				if (mine().key) mine().key!.recovery = key?.recovery ?? null;
				mine().code = code;
			},
			changePassword: async ({ proof, login, key }) => {
				check(mine(), proof);
				if (key) has(mine(), key.id, key.proof);
				if (mine().key) mine().key!.password = key?.password ?? null;
				mine().login = login;
				return { token: 'neu' };
			},
			openRecovery: async (body) => {
				const { key, crew_only } = answer(withCode(body));
				return { key: key && { ...key, password: null }, crew_only };
			},
			recover: async (body) => {
				const account = withCode(body);
				if (body.key && account.key) has(account, body.key.id, body.key.proof);
				if (body.key) account.key = { ...body.key, recovery: body.key.recovery ?? null };
				else if (account.key) Object.assign(account.key, { password: null, recovery: null });
				Object.assign(account, { login: body.login, code: body.new_code });
			}
		};
		// Tests of a server that lies replace single answers
		const api = { ...real };
		const heard = new Proxy(api, {
			get:
				(all, path: keyof AccountApi) =>
				(...args: unknown[]) => {
					sent.push(JSON.stringify(args));
					return (all[path] as (...a: unknown[]) => unknown)(...args);
				}
		});
		const here = { signedIn: true };
		/** What another key has to be told to, such as the finance plan: from which one to which */
		const moved: [string, string][] = [];
		const keys = createAccountKeys({
			api: heard,
			store: {
				// As in here.ts
				async account(id): Promise<StoredAccount | null> {
					const root = memory.own.get(id)?.[0]?.root;
					return memory.accounts.get(id) ?? (root ? { ...(await accountKeyFrom(root)), coded: false } : null);
				},
				saveAccount: memory.store.saveAccount
			},
			openCrew: async (code) => openWithCrewCode(mine().identity, code),
			moved: async (before, now) => void moved.push([before.id, now.id]),
			signedIn: () => here.signedIn,
			iter: ITER
		});
		return {
			keys,
			api,
			real,
			who: { id: user, username: user },
			memory,
			here,
			moved,
			/** What the sign-in form does */
			async signIn(password: string): Promise<boolean> {
				const shown = await keys.show(user, password);
				check(mine(), shown.proof);
				if (!mine().login && shown.next) mine().login = shown.next;
				return keys.settle(user, shown, answer(mine()));
			},
			key: () => memory.accounts.get(user)?.id ?? null,
			coded: () => memory.accounts.get(user)?.coded ?? false
		};
	}

	return {
		accounts,
		sent,
		device,
		/** Somebody with an account from before */
		async old(user: string, password: string) {
			accounts.set(user, { login: null, old: await hash(password, '$2a$10$abcdefghijklmnopqrstuu'), code: 'SUPER-ABCD-EFGH-JKLM', key: null, crewOnly: false, identity: null });
		},
		/** The registration, gives back the code */
		async register(user: string, password: string) {
			const made = device(user);
			const { login, code, key, recoveryCode, keep } = await made.keys.make(password);
			sent.push(JSON.stringify({ login, code, key }));
			accounts.set(user, { login, old: '', code, key: { ...key, recovery: key.recovery! }, crewOnly: false, identity: null });
			await keep(user);
			return { device: made, code: recoveryCode };
		}
	};
}
