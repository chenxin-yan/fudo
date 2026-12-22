import { TlaTs } from 'fudokit/checker';
import { describe } from 'vitest';

import { workflow } from './workflow.ts';

describe('TLA-ts: implementation testing', () => {
  workflow(TlaTs.checker());
});
