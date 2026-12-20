import { fileURLToPath } from 'node:url';

import { Effect } from 'effect';
import { Checker, Expr, Spec } from 'fudokit';
import { Checker as CheckerService } from 'fudokit/checker';
import { eq } from 'fudokit/expr';
import { define } from 'fudokit/spec';
import { build } from 'vite-plus';
import { expect, expectTypeOf, it } from 'vite-plus/test';

import { Flag } from './authoring.ts';

it('shares the same declarations and runtime between the root and named entry points', () => {
  expect(CheckerService).toBe(Checker);
  expect(define).toBe(Spec.define);
  expect(eq).toBe(Expr.eq);
  expectTypeOf<Spec.Observation<typeof Flag>>().toEqualTypeOf<{ readonly on: boolean }>();
  expect(Effect.runSync(Flag()).name).toBe('Flag');
});

it('drops unused operators and verification when bundling a model for the browser', async () => {
  const result = await build({
    configFile: false,
    logLevel: 'silent',
    build: {
      lib: { entry: fileURLToPath(new URL('./authoring.ts', import.meta.url)), formats: ['es'], fileName: 'authoring' },
      write: false,
      minify: false,
      rolldownOptions: { external: ['effect'] },
    },
  });
  const js = [result]
    .flat()
    .flatMap(bundle => ('output' in bundle ? bundle.output : []))
    .flatMap(file => (file.type === 'chunk' ? [file.code] : []))
    .join('\n');
  expect(js).toContain('Flag');
  expect(js).not.toContain('Implies');
  expect(js).not.toContain('MODULE Model');
  expect(js).not.toContain('fudokit/Checker');
  expect(js).not.toContain('node:child_process');
});
