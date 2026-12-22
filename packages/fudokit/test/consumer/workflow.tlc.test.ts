import { Tlc } from 'fudokit/checker';
import { describe } from 'vitest';

import { workflow } from './workflow.ts';

const jar = process.env.TLA2TOOLS_JAR;
if (process.env.CI && !jar) {
  throw new Error('CI requires TLA2TOOLS_JAR for the TLC implementation tests');
}

describe.skipIf(!jar)('TLC: implementation testing', () => {
  workflow(Tlc.checker());
});
