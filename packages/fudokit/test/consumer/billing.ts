import { randomUUID } from 'node:crypto';
import type { DatabaseSync } from 'node:sqlite';

type Payment = { requestId: number; cents: number };
export type Receipt = { id: string; requestId: number; paidAt: string };
export type Billing = {
  charge: (p: Payment) => void;
  find: (requestId: number) => Receipt | undefined;
  save: (r: Receipt) => void;
};
export type Handler = (db: DatabaseSync, store: Billing, input: Payment) => Receipt;

export function billing(db: DatabaseSync): Billing {
  return {
    charge(p) {
      db.prepare('INSERT INTO ledger(request_id,cents) VALUES (?,?)').run(p.requestId, p.cents);
    },
    find(id) {
      const r = db.prepare('SELECT receipt_id,paid_at FROM receipts WHERE request_id=?').get(id);
      if (!r) {
        return;
      }
      if (typeof r.receipt_id !== 'string' || typeof r.paid_at !== 'string') {
        throw Error('Corrupt receipt');
      }
      return { id: r.receipt_id, requestId: id, paidAt: r.paid_at };
    },
    save(r) {
      db.prepare(
        'INSERT INTO receipts VALUES (?,?,?) ON CONFLICT(request_id) DO UPDATE SET receipt_id=excluded.receipt_id,paid_at=excluded.paid_at',
      ).run(r.requestId, r.id, r.paidAt);
    },
  };
}

export const pay: Handler = (_db, store, p) => {
  if (p.cents <= 0) {
    throw new Error('Payment must be positive');
  }
  const prior = store.find(p.requestId);
  if (prior) {
    return prior;
  }
  store.charge(p);
  const receipt = { id: randomUUID(), requestId: p.requestId, paidAt: new Date().toISOString() };
  store.save(receipt);
  return receipt;
};
export const transactional: Handler = (db, store, p) => {
  db.exec('BEGIN IMMEDIATE');
  try {
    const receipt = pay(db, store, p);
    db.exec('COMMIT');
    return receipt;
  } catch (error) {
    if (db.isTransaction) {
      db.exec('ROLLBACK');
    }
    throw error;
  }
};
