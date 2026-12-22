import type { Boundary, Command, Conformance, Encoded, Observation, Outcomes } from '../model/projection.ts';
import { bindCallback } from '../model/validate.ts';
import type { Attempt, Capabilities, Control, History, Observation as Snapshot, Prepared, Request } from './types.ts';
import { scenarioId } from './wire.ts';

type Result<T> = T | Promise<T>;

export interface Context {
  readonly signal: AbortSignal;
  /** One-based position in this case, not a per-command counter. */
  readonly attempt: number;
  readonly control: string | null;
  /** Call at the actual injection point, not when selecting the control. */
  readonly fired: () => void;
}

interface Session<Commands = Readonly<Record<string, (...args: Array<never>) => Result<string>>>, State = unknown> {
  readonly commands: Commands;
  /** Return one coherent snapshot at the projected boundary. null denotes the initial read. */
  readonly observe: (completion: { readonly outcome: string; readonly attempt: number } | null) => Result<State>;
  readonly close: () => Result<void>;
}

type Payloads<P extends Conformance> = Extract<Encoded<P>, { name: string; payload: unknown }>;
type Inputs<P extends Conformance> = [Payloads<P>] extends [never]
  ? { readonly inputs?: Readonly<Record<string, never>> }
  : { readonly inputs: { readonly [C in Payloads<P> as C['name']]: ReadonlyArray<C['payload']> } };

export type Outcome<Name extends string, O> = O extends 'atomic'
  ? Name
  : O extends ReadonlyArray<string>
    ? O[number]
    : never;
type Names<P extends Conformance> = Command<P>['name'];
// Computed names have no guaranteed outcome key. Binding and invocation still check them.
type Reply<P extends Conformance, K extends string> = K extends keyof Outcomes<P> ? Outcome<K, Outcomes<P>[K]> : string;
type Intervention<P extends Conformance> = Omit<Control, 'command' | 'aim'> &
  {
    [K in Names<P>]: { readonly command: K; readonly aim?: Reply<P, K> };
  }[Names<P>];

type Handler<C, Reply> = C extends { payload: infer Payload }
  ? (payload: Payload, context: Context) => Result<Reply>
  : (context: Context) => Result<Reply>;

type Handlers<P extends Conformance> = {
  readonly [C in Command<P> as C['name']]: Handler<C, Reply<P, C['name']>>;
};

/** Setup owns partial acquisitions. Once it succeeds, we await in-flight work and close exactly once. */
export type CapabilitiesOf<P extends Conformance> = Pick<Capabilities, 'revision' | 'supportedControls'> &
  Inputs<P> & {
    readonly controls?: Readonly<Record<string, Intervention<P>>>;
  };
export type Driver<P extends Conformance> = CapabilitiesOf<P> & {
  readonly setup: (options: { readonly signal: AbortSignal }) => Result<Session<Handlers<P>, Observation<P>>>;
};

export interface RuntimeDriver {
  readonly setup: (options: { readonly signal: AbortSignal }) => Result<Session>;
}

async function call<T>(label: string, run: () => Result<T>): Promise<T> {
  let returned = false;
  try {
    const pending = run();
    returned = true;
    return await pending;
  } catch (error) {
    throw new Error(`${label} ${returned ? 'rejected' : 'threw'}`, { cause: error });
  }
}

function isSnapshot(value: unknown): value is Snapshot {
  return (
    typeof value === 'object' &&
    value !== null &&
    !Array.isArray(value) &&
    Object.values(value).every(
      field => typeof field === 'string' || typeof field === 'number' || typeof field === 'boolean',
    )
  );
}

async function observe(
  session: Session,
  boundary: Boundary,
  signal: AbortSignal,
  completion: Parameters<Session['observe']>[0],
) {
  signal.throwIfAborted();
  const label = `Observation ${completion?.attempt ?? 0}`;
  const value = await call(label, () => session.observe(completion));
  signal.throwIfAborted();
  const decoded = await boundary.decodeObservation(value);
  if (!isSnapshot(decoded)) {
    throw new Error(`${label} is not a scalar record`);
  }
  return decoded;
}

function isHandler(value: unknown): value is (...args: Array<unknown>) => Result<string> {
  return typeof value === 'function';
}

async function invoke(
  commands: Session['commands'],
  request: Request,
  boundary: Boundary,
  context: Context,
  complete: () => void,
) {
  const { name } = request;
  // Class methods live on the prototype. Never supply a default Object method as a handler.
  let owner: object | null = commands;
  while (owner && owner !== Object.prototype && !Object.hasOwn(owner, name)) {
    owner = Reflect.getPrototypeOf(owner);
  }
  const run = owner && owner !== Object.prototype ? commands[name] : undefined;
  if (!isHandler(run)) {
    throw new Error(`Missing command handler: ${name}`);
  }
  context.signal.throwIfAborted();
  const label = `Handler ${name} at attempt ${context.attempt}`;
  const handler = bindCallback(run, commands, label);
  const outcome = await call(label, () => {
    const result = Object.hasOwn(request, 'payload') ? handler(request.payload, context) : handler(context);
    // Close before yielding for a sync handler, or in our first reaction to its promise.
    if (typeof result === 'string') {
      complete();
      return result;
    }
    return Promise.resolve(result).finally(complete);
  });
  const allowed = boundary.outcomes[name];
  if (typeof outcome !== 'string' || !(allowed === 'atomic' ? outcome === name : allowed?.includes(outcome))) {
    throw new Error(`${label} returned an invalid outcome`);
  }
  return outcome;
}

/** Run only a preflighted case. Handlers never receive the encoded data retained for replay. */
export async function execute(
  driver: RuntimeDriver,
  { scenario, commands }: Prepared,
  boundary: Boundary,
  signal: AbortSignal,
): Promise<History> {
  signal.throwIfAborted();
  const id = scenarioId(scenario);
  const attempts: Array<Attempt> = [];
  let initial: Snapshot | undefined;
  let session: Session | undefined;
  let pending: { attempt: number; control: string | null; calls: number } | undefined;
  let failure: Error | undefined;
  let cleanup: Error | undefined;
  try {
    session = await call('Setup', () => driver.setup({ signal }));
    initial = await observe(session, boundary, signal, null);
    for (const [index, { command, control }] of scenario.steps.entries()) {
      signal.throwIfAborted();
      const attempt = index + 1;
      const decoded = commands[index];
      const { name } = command;
      if (decoded?.name !== name) {
        throw new Error(`Invalid dispatch for ${name} at attempt ${attempt}`);
      }
      const hook = { attempt, control, calls: 0 };
      pending = hook;
      let completed = false;
      const context: Context = {
        signal,
        attempt,
        control,
        fired: () => {
          hook.calls++;
          if (completed) {
            failure ??= new Error(`Late control at attempt ${attempt}`);
          }
        },
      };
      const outcome = await invoke(session.commands, decoded, boundary, context, () => {
        completed = true;
      });
      signal.throwIfAborted();
      if (failure) {
        break;
      }
      if (hook.calls !== (control === null ? 0 : 1)) {
        throw new Error(`Expected ${control ?? 'no control'} at attempt ${attempt}, fired ${hook.calls} times`);
      }
      const observed = await observe(session, boundary, signal, { outcome, attempt });
      if (failure) {
        break;
      }
      attempts.push({ attempt, command, outcome, fired: control, observed });
      pending = undefined;
    }
  } catch (error) {
    if (!signal.aborted || error !== signal.reason) {
      failure = error instanceof Error ? error : new Error('Driver failed', { cause: error });
    }
  } finally {
    if (session) {
      try {
        await session.close();
      } catch (error) {
        cleanup = new Error('Close failed', { cause: error });
      }
    }
  }

  const primary = failure ?? cleanup ?? (signal.aborted && initial ? new Error('Case cancelled') : undefined);
  if (primary) {
    throw Object.assign(new Error(primary.message, { cause: signal.aborted ? signal.reason : primary.cause }), {
      _tag: 'DriverError',
      initial,
      attempts,
      pending,
      failure,
      cleanup,
    });
  }
  signal.throwIfAborted();
  if (!initial) {
    throw new Error('Missing initial observation');
  }
  const { instanceId, projectionId, revision } = scenario;
  return { format: 'history/1', instanceId, projectionId, revision, scenarioId: id, initial, attempts };
}
