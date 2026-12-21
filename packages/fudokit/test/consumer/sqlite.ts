import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';

import type { Driver } from 'fudokit/testing';

import { billing } from './billing.ts';
import type { Handler, Receipt } from './billing.ts';
import { capabilities } from './payment.ts';
import type { Client } from './payment.ts';

export function sqlitePayments(handler: Handler): Driver<typeof Client> {
  return {
    ...capabilities,
    setup() {
      const dir = mkdtempSync(join(tmpdir(), 'payment-'));
      const file = join(dir, 'payments.sqlite');
      let db: DatabaseSync;
      function close() {
        try {
          if (db?.isOpen) {
            db.close();
          }
        } finally {
          rmSync(dir, { recursive: true, force: true });
        }
      }
      try {
        db = new DatabaseSync(file);
        db.exec(`CREATE TABLE ledger (request_id INTEGER NOT NULL, cents INTEGER NOT NULL);
          CREATE TABLE receipts (request_id INTEGER PRIMARY KEY, receipt_id TEXT UNIQUE NOT NULL, paid_at TEXT NOT NULL);`);
      } catch (error) {
        close();
        throw error;
      }

      // The same UUID always denotes the same token, across replies and database reopens.
      const tokens = new Map<string, 'r1' | 'r2'>();
      function token(id?: string) {
        if (id === undefined) {
          return 'none';
        }
        const known = tokens.get(id);
        if (known) {
          return known;
        }
        if (tokens.size >= 2) {
          throw new Error('Receipt identity outside model bounds');
        }
        const next = tokens.size === 0 ? 'r1' : 'r2';
        tokens.set(id, next);
        return next;
      }
      let reply: Receipt | undefined;
      return {
        commands: {
          Pay(requestId, context) {
            const service = billing(db);
            const stop = new Error('Interrupted after posting debit');
            reply = undefined;
            try {
              reply = handler(
                db,
                {
                  ...service,
                  charge(payment) {
                    service.charge(payment);
                    if (context.control === 'afterMutation') {
                      context.fired();
                      throw stop;
                    }
                  },
                },
                { requestId, cents: 500 },
              );
              if (reply.requestId !== requestId) {
                throw new Error('Unexpected reply');
              }
              if (context.control === 'dropReply') {
                reply = undefined;
                context.fired();
                return 'LostReply';
              }
              return 'Respond';
            } catch (error) {
              if (error !== stop) {
                throw error;
              }
              return 'Interrupted';
            } finally {
              db.close();
              db = new DatabaseSync(file);
            }
          },
        },
        observe() {
          const commits = db.prepare('SELECT count(*) AS n FROM ledger').get()?.n;
          if (typeof commits !== 'number') {
            throw new Error('Unreadable ledger');
          }
          const receipt = db.prepare('SELECT receipt_id FROM receipts WHERE request_id=42').get();
          if (receipt && typeof receipt.receipt_id !== 'string') {
            throw new Error('Invalid stored receipt');
          }
          return { commits, receipt: token(receipt ? String(receipt.receipt_id) : undefined), reply: token(reply?.id) };
        },
        close,
      };
    },
  };
}
