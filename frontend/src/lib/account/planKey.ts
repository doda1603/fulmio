import { fromKey, hex, keyProof, sealed, unsealed, type AccountKey } from './secrets';
import { deriveKey, KDF_ITER, newCode, newSalt, readCode, unwrapSlot, wrapSlot } from '../crypto/keySlots';

/**
 * How a member gets at the plan. The plan is encrypted with a random data key (financePlan/envelope.ts), and the server
 * keeps that key once per member, wrapped with their account key (accountKeys.ts): the Fulmio password
 * opens it on every device. Somebody new gets it with a code that a member shows them. The server never sees
 * that code, so it cannot let anybody in by itself.
 */

/** The data key for one member, as it lies on the server */
export interface PlanKey {
	key_id: string;
	data_id: string;
	iv: string;
	wk: string;
}
/** With the proof that this device has the account key: a stolen session must not lock anybody out */
export type PlanKeyShown = PlanKey & { proof: string };

/** The data key wrapped with a code, for whoever comes in next */
export interface Pass {
	iter: number;
	salt: string;
	iv: string;
	wk: string;
}

type Raw = Uint8Array<ArrayBuffer>;

/* eslint-disable no-restricted-syntax -- nobody sees these, and all versions of the app have to write them alike */
const DATA_ID = 'fulmio finance data id 1';
const boundTo = (key: string, data: string) => `fulmio finance key 1|${key}|${data}`;
/* eslint-enable no-restricted-syntax */

/** Which data key it is, says nothing about the key itself */
export const dataId = async (raw: Raw): Promise<string> => hex(await fromKey(raw, DATA_ID, 16));

export async function planKeyFor(raw: Raw, key: AccountKey): Promise<PlanKeyShown> {
	const data_id = await dataId(raw);
	return { key_id: key.id, data_id, ...(await sealed(key, boundTo(key.id, data_id), raw)), proof: await keyProof(key) };
}

/** null if none of these account keys opens it, or if there is something else inside than what it says */
export async function openPlanKey(slot: PlanKey, keys: readonly AccountKey[]): Promise<Raw | null> {
	const key = keys.find((k) => k.id === slot.key_id);
	const raw = key && (await unsealed(key, boundTo(key.id, slot.data_id), slot));
	return raw && (await dataId(raw)) === slot.data_id ? raw : null;
}

/** 60 bits: together with the rounds far beyond guessing, even for the server that keeps it */
const PASS_LENGTH = 12;

export async function newPass(raw: Raw, iter = KDF_ITER): Promise<{ code: string; pass: Pass }> {
	const code = newCode(PASS_LENGTH), salt = newSalt();
	const { type: _, ...pass } = await wrapSlot(raw, await deriveKey(readCode(code)!, salt, iter), 'pass', salt, iter);
	return { code, pass };
}

export async function openPass(pass: Pass, typed: string): Promise<Raw | null> {
	const code = readCode(typed);
	if (code?.length !== PASS_LENGTH) return null;
	try {
		return await unwrapSlot({ type: 'pass', ...pass }, await deriveKey(code, pass.salt, pass.iter));
	} catch (e) {
		if ((e as Error).name === 'OperationError') return null;
		throw e;
	}
}

/** Sends to /finance-plan/key. Without the module, or without a plan, there is nothing to do. */
export interface PlanKeyApi {
	get(): Promise<{ plan_id: string; key: PlanKey | null }>;
	put(plan: string, key: PlanKeyShown): Promise<unknown>;
}

/** Another account key counts now: whoever still has the one before takes the plan along. */
export async function movePlanKey(api: PlanKeyApi, before: AccountKey, now: AccountKey): Promise<void> {
	const { plan_id, key } = await api.get();
	const raw = key && (await openPlanKey(key, [before]));
	if (raw) await api.put(plan_id, await planKeyFor(raw, now));
}
