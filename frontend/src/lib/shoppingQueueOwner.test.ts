import { describe, expect, it } from 'vitest';
import type { SetPurchasedOp } from './shoppingOps';
import { opsOf } from './shoppingQueueOwner';

const op = (id: string, owner?: string): SetPurchasedOp => ({
  type: 'setPurchased',
  id,
  is_purchased: true,
  queued_at: Number(id.replace(/\D/g, '')) || 1,
  owner
});

describe('opsOf', () => {
  const queue = [op('a1', 'anna'), op('b2', 'ben'), op('x3')];

  it('gibt einem Konto nur seine eigenen Einträge und die alten ohne Konto', () => {
    expect(opsOf(queue, 'anna').map((o) => o.id)).toEqual(['a1', 'x3']);
    expect(opsOf(queue, 'ben').map((o) => o.id)).toEqual(['b2', 'x3']);
  });

  it('gibt abgemeldet nichts heraus', () => {
    expect(opsOf(queue, undefined)).toEqual([]);
  });
});
