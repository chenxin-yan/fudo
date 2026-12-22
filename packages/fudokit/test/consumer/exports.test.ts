import { fileURLToPath } from 'node:url';

import { Expr, Schema, Spec } from 'fudokit';
import type { Checker } from 'fudokit';
import type { Checker as Provider } from 'fudokit/checker';
import { value } from 'fudokit/expr';
import { boolean } from 'fudokit/schema';
import { define } from 'fudokit/spec';
import { build } from 'vite-plus';
import { expect, expectTypeOf, it } from 'vite-plus/test';

import { Flag } from './authoring.ts';

it('shares the same declarations and runtime between the root and named entry points', async () => {
  expectTypeOf<Provider>().toEqualTypeOf<Checker>();
  expect(boolean).toBe(Schema.boolean);
  expect(define).toBe(Spec.define);
  expect(value).toBe(Expr.value);
  expectTypeOf<Spec.StateOf<typeof Flag>>().toExtend<{ readonly on: boolean }>();
  expect((await Spec.build(Flag())).name).toBe('Flag');
});

async function bundle(entry: string) {
  const result = await build({
    configFile: false,
    logLevel: 'silent',
    build: {
      lib: { entry, formats: ['es'], fileName: 'authoring' },
      write: false,
      minify: false,
    },
  });
  return [result]
    .flat()
    .flatMap(bundle => ('output' in bundle ? bundle.output : []))
    .flatMap(file => (file.type === 'chunk' ? [file.code] : []))
    .join('\n');
}

it('drops symbolic operators from a schema-only browser bundle', async () => {
  const js = await bundle(fileURLToPath(import.meta.resolve('fudokit/schema')));
  expect(js).not.toContain('Lte');
});

it('drops unused logical helpers and verification when bundling a model for the browser', async () => {
  const js = await bundle(fileURLToPath(new URL('./authoring.ts', import.meta.url)));
  expect(js).toContain('Flag');
  expect(js).not.toContain('Implies');
  expect(js).not.toContain('MODULE Model');
  expect(js).not.toContain('node:crypto');
  expect(js).not.toContain('node:child_process');
});
