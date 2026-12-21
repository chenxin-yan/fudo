import { Link } from '@tanstack/react-router';
import { useState, useEffect } from 'react';

import { useInView, useReducedMotion } from './motion';

// Each request reads once. The original write trusts that snapshot;
// the conditional write checks the current row as well.
function runScenarios(fixed: boolean) {
  function run(name: string, ...steps: Array<'read' | 'write'>) {
    let uses = 0;
    const approvals: Array<boolean> = [];
    for (const step of steps) {
      if (step === 'read') {
        approvals.push(uses === 0);
      } else if (approvals.shift() && (!fixed || uses === 0)) {
        uses++;
      }
    }
    return { name, total: 50 - 10 * uses, passed: uses === 1 };
  }
  return [
    run('One request', 'read', 'write'),
    run('Retry after success', 'read', 'write', 'read', 'write'),
    run('Overlapping requests', 'read', 'read', 'write', 'write'),
  ];
}

export function Checkout() {
  const [fixed, setFixed] = useState(false);
  const [automatic, setAutomatic] = useState(true);
  const [bench, visible] = useInView(0.55);
  const reduced = useReducedMotion();

  useEffect(() => {
    if (!visible || reduced || !automatic || fixed) {
      return;
    }
    const timer = setTimeout(() => setFixed(true), 3200);
    return () => clearTimeout(timer);
  }, [visible, reduced, automatic, fixed]);

  function choose(value: boolean) {
    setAutomatic(false);
    setFixed(value);
  }
  const cases = runScenarios(fixed);
  const passed = cases.filter(result => result.passed).length;
  return (
    <>
      <Race fixed={fixed} onSelect={choose} />
      <section id="how">
        <div className="section teach">
          <div>
            <h2>
              How did FudoKit find the race<i>?</i>
            </h2>
            <p>Describe what the servers can do. FudoKit looks for a sequence that breaks your rule.</p>
            <Link className="textlink" to="/docs/$" params={{ _splat: 'checkout' }}>
              Read the spec →
            </Link>
          </div>
          <div className="sample">
            <pre>
              <code>
                <span className="comment">{'// One discount per order'}</span>
                {'\n'}Spec.invariant(<u>{"'UseOnce'"}</u>,{' '}
                <span className="expression">
                  Expr.lte(uses, <i>1</i>))
                </span>
                {'\n\n'}
                <b>await</b> Spec.check(Coupon(), {'{ checker }'})
              </code>
            </pre>
            <div className="evidence">
              <b>× UseOnce failed</b>
              <code>Expected ≤ 1 · Found 2</code>
            </div>
          </div>
        </div>
      </section>
      <section id="tests">
        <div className="section">
          <div className="intro">
            <h2>
              One spec. Many tests<i>.</i>
            </h2>
            <p>Watch the same API tests run before and after a one-line fix.</p>
          </div>
          <div
            className={visible ? 'workbench ran' : 'workbench'}
            ref={bench}
            onFocus={() => setAutomatic(false)}
            onPointerDown={() => setAutomatic(false)}
          >
            <div className="query">
              <div className="file-name">checkout.sql · {fixed ? 'Fixed' : 'Original'}</div>
              <pre>
                <code>
                  <b>UPDATE</b> orders{'\n'}
                  <b>SET</b> total = total - <i>10</i>,{'\n    '}promo_used = <i>TRUE</i>
                  {'\n'}
                  <b>WHERE</b> id = <i>42</i>
                  {fixed && (
                    <span className="condition">
                      {' '}
                      <b>AND</b> promo_used = <i>FALSE</i>
                    </span>
                  )}
                  ;
                </code>
              </pre>
            </div>
            <div className="checklist">
              <ol key={String(fixed)}>
                {cases.map(result => (
                  <li key={result.name}>
                    <span>{result.name}</span>
                    <span className={result.passed ? 'ok' : 'miss'}>
                      <span className="sr-only">{result.passed ? 'Passed: ' : 'Failed: '}</span>${result.total}
                      {result.passed ? (
                        <svg
                          aria-hidden="true"
                          width="17"
                          height="17"
                          viewBox="0 0 18 18"
                          fill="none"
                          stroke="currentColor"
                          strokeWidth="1.8"
                          strokeLinecap="round"
                          strokeLinejoin="round"
                        >
                          <path d="m3 9 4 4 8-8" />
                        </svg>
                      ) : (
                        <svg
                          aria-hidden="true"
                          width="17"
                          height="17"
                          viewBox="0 0 18 18"
                          fill="none"
                          stroke="currentColor"
                          strokeWidth="1.8"
                          strokeLinecap="round"
                        >
                          <path d="m4 4 10 10M14 4 4 14" />
                        </svg>
                      )}
                    </span>
                  </li>
                ))}
              </ol>
              <div className="runner-bottom">
                <output>
                  {passed} of {cases.length} passed
                </output>
                <button type="button" className="run-toggle" onClick={() => choose(!fixed)}>
                  {fixed ? 'Run original ↺' : 'Run with fix →'}
                </button>
              </div>
            </div>
          </div>
          <div className="center">
            <Link className="setup-link" to="/docs/$" params={{ _splat: 'checkout' }} hash="test-your-own-api">
              Test your own API →
            </Link>
          </div>
        </div>
      </section>
    </>
  );
}

const server = (
  <svg
    width="30"
    height="30"
    viewBox="0 0 32 32"
    aria-hidden="true"
    stroke="currentColor"
    strokeWidth="1.8"
    fill="none"
  >
    <rect x="3" y="4" width="26" height="10" rx="3" />
    <rect x="3" y="18" width="26" height="10" rx="3" />
    <path d="M8 9h4M8 23h4" />
    <circle cx="23" cy="9" r="1.5" stroke="none" fill="currentColor" />
    <circle cx="23" cy="23" r="1.5" stroke="none" fill="currentColor" />
  </svg>
);

function Race({ fixed, onSelect }: { fixed: boolean; onSelect: (value: boolean) => void }) {
  const [ref, entered] = useInView(0.45, { once: true });
  const [play, setPlay] = useState(0);

  function replay() {
    setPlay(n => n + 1);
  }
  return (
    <section id="example" className={fixed ? 'correct' : ''}>
      <div className="section">
        <div className="intro">
          <h2>
            Can a $10 promo code take off $20<i>?</i>
          </h2>
          <p>
            Two servers try to apply <code>SAVE10</code> to the same order. Only one should succeed.
          </p>
        </div>
        <div className="race">
          <div className="lanes" aria-hidden="true">
            <div>{server}Server A</div>
            <div>
              <svg
                width="30"
                height="30"
                viewBox="0 0 32 32"
                aria-hidden="true"
                stroke="currentColor"
                strokeWidth="1.8"
                fill="none"
              >
                <ellipse cx="16" cy="7" rx="12" ry="4.6" />
                <path d="M4 7v18a12 4.6 0 0 0 24 0V7M4 16a12 4.6 0 0 0 24 0" />
              </svg>
              Order #42
            </div>
            <div>{server}Server B</div>
          </div>
          <div ref={ref}>
            <p className="sr-only">
              {fixed
                ? 'Both servers see an unused code. A writes first. The database blocks B, so the order stays at $40.'
                : 'Both servers read the same $50 order. Each takes $10 off. The order drops to $30.'}
            </p>
            <div key={play} aria-hidden="true" className={entered || play ? 'events running' : 'events'}>
              <div className="transfer read a">
                <span>Unused</span>
                <i />
              </div>
              <div className="balance first">
                <span>
                  <b>$50</b>
                </span>
              </div>
              <div className="transfer read b">
                <span>Unused</span>
                <i />
              </div>
              <div className="transfer write a">
                <span>−$10</span>
                <i />
              </div>
              <div className="balance second">
                <span>
                  <b>$40</b>
                </span>
              </div>
              <div className="transfer write b">
                <span>{fixed ? 'Blocked' : '−$10'}</span>
                <i />
              </div>
              <div className="balance final">
                <span>
                  <b>{fixed ? '$40' : '$30'}</b>
                </span>
              </div>
            </div>
          </div>
          <div className="outcome">
            <output className="summary" aria-atomic="true">
              <span aria-hidden="true">{fixed ? '✓' : '×'}</span>
              {fixed ? 'The second discount is blocked.' : 'Both servers take $10 off.'}
            </output>
            <div className="row">
              <fieldset className="pair" aria-label="Compare the database write">
                <button
                  type="button"
                  aria-pressed={!fixed}
                  onClick={() => {
                    onSelect(false);
                    replay();
                  }}
                >
                  Before
                </button>
                <button
                  type="button"
                  aria-pressed={fixed}
                  onClick={() => {
                    onSelect(true);
                    replay();
                  }}
                >
                  After
                </button>
              </fieldset>
              <button type="button" className="repeat" aria-label="Replay race diagram" title="Replay" onClick={replay}>
                <svg
                  viewBox="0 0 24 24"
                  width="17"
                  height="17"
                  fill="none"
                  stroke="currentColor"
                  strokeWidth="1.7"
                  strokeLinecap="round"
                  strokeLinejoin="round"
                  aria-hidden="true"
                >
                  <path d="M3 4v6h6M3.5 10a8.6 8.6 0 1 1 .5 6" />
                </svg>
              </button>
            </div>
          </div>
        </div>
      </div>
    </section>
  );
}
