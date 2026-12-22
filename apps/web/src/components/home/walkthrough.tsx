import { Link } from '@tanstack/react-router';

// Excerpts from tickets.ts. The guide includes the order actions and driver setup.
const model = `const Cinema = Spec.define('Cinema', {
  state: ticketState,
  rules: ({ sold, pending }) => [
    Spec.init(sold.eq(0)),
    Spec.init(pending.eq(0)),
    ...order(1, sold, pending),
    ...order(2, sold, pending),
    Spec.terminal(sold.eq(capacity)),
    Spec.invariant('Capacity', sold.lte(capacity)),
  ],
});`;

const driver = `let sold = 0;
function buy(qty: number) {
  const before = sold;
  sold = nextSold(sold, qty);
  return sold !== before;
}`;

const test = `const report = await Cases.check(
  Cinema(),
  { ...options, generate: bounds }
);`;

function Snippet({ code, result }: { code: string; result?: string }) {
  return (
    <pre>
      <code>
        {code
          .split(/(\b(?:Spec|Cases)\.\w+|'[^']*'|\b(?:const|let|function|number|await|return|\d+)\b)/u)
          .map((part, i) => {
            if (i % 2 === 0) {
              return part;
            }
            if (part.startsWith("'")) {
              return <span key={i}>{part}</span>;
            }
            return part.includes('.') ? <em key={i}>{part}</em> : <b key={i}>{part}</b>;
          })}
      </code>
      {result && <samp>{result}</samp>}
    </pre>
  );
}

export function Walkthrough() {
  return (
    <section id="tests" className="section discovery" aria-labelledby="walk-title">
      <div className="walk-heading">
        <h2 id="walk-title">
          How it works<i>.</i>
        </h2>
        <Link to="/docs/$" params={{ _splat: 'tickets' }} hash="complete-example">
          Full example →
        </Link>
      </div>
      <ol>
        <li>
          <div>
            <h3>Define the model</h3>
            <p>Start at zero. Allow orders for one or two tickets, but never sell more than four.</p>
          </div>
          <Snippet code={model} />
        </li>
        <li>
          <div>
            <h3>Connect your code</h3>
            <p>
              A driver calls <code>nextSold</code> and records whether each order changed the total.
            </p>
          </div>
          <Snippet code={driver} />
        </li>
        <li>
          <div>
            <h3>Generate tests</h3>
            <p>FudoKit generates order sequences from the checked model. Case 10 sells five tickets for four seats.</p>
          </div>
          <Snippet code={test} result="Failed: Buy1 → Buy2 → Buy2" />
        </li>
      </ol>
    </section>
  );
}
