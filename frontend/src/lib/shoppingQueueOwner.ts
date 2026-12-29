/**
 * Account that queued an offline change of the shopping list. The queue outlives a
 * session: if another account signs in on this device, its token must not carry
 * these changes into its own list. Changes from before this field count for whoever
 * syncs first, as they always did.
 */
export type Owned = { owner?: string };

/** The queued changes the given account may see and send. Signed out, none. */
export function opsOf<T extends Owned>(ops: T[], owner: string | undefined): T[] {
  if (!owner) return [];
  return ops.filter((op) => op.owner === undefined || op.owner === owner);
}
