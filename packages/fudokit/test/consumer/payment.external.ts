import { createTlcChecker } from 'fudokit/checker/tlc';
import { external } from 'fudokit/testing';

import { bounds, capabilities, Client, Payment } from './payment.ts';

export default external(Payment(), {
  projection: Client,
  driver: capabilities,
  generate: bounds,
  checker: createTlcChecker({ java: process.env.TLC_JAVA ?? 'java', jar: process.env.TLA2TOOLS_JAR ?? '' }),
  timeoutMs: 30_000,
});
