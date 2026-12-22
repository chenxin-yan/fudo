import { Tlc } from 'fudokit/checker';
import { external } from 'fudokit/testing';

import { bounds, capabilities, Client, Payment } from './payment.ts';

export default external(Payment(), {
  projection: Client,
  driver: capabilities,
  generate: bounds,
  checker: Tlc.checker(),
  timeoutMs: 30_000,
});
