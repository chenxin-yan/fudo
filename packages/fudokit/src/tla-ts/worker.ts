import { parentPort } from 'node:worker_threads';

import { check } from 'tla';
import type { CheckOptions } from 'tla';

// One invocation per isolate: check() uses process-local search state and can
// run synchronously for the entire exploration. A timer here cannot interrupt it.
if (!parentPort) {
  throw new Error('Expected a TLA-ts worker');
}
const port = parentPort;
const options = await new Promise<CheckOptions>(resolve => {
  port.once('message', resolve);
});
port.postMessage(await check(options));
