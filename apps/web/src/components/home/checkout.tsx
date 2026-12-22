import { useState } from 'react';

import { useInView } from './motion';
import { Walkthrough } from './walkthrough';

const capacity = 4;

// Replay case 10 from the tickets.ts guide. The checker runs in Node.
function checkout(fixed: boolean) {
  let sold = 0;
  function nextSold(sold: number, qty: number) {
    if (fixed ? sold + qty <= capacity : sold < capacity) {
      return sold + qty;
    }
    return sold;
  }
  return [1, 2, 2].map(qty => {
    const previous = sold;
    sold = nextSold(sold, qty);
    return { qty, sold, declined: sold === previous };
  });
}

function Capacity({ sold }: { sold: number }) {
  return (
    <span className="capacity">
      <span className="units" aria-hidden="true">
        {Array.from({ length: capacity }, (_, index) => (
          <span key={index} data-filled={sold > index} />
        ))}
        {sold > capacity && <span className="excess" />}
      </span>
      <span>
        {sold}/{capacity}
      </span>
    </span>
  );
}

export function Checkout() {
  const [ref, entered] = useInView(0.4, { once: true });
  const [fixed, setFixed] = useState(false);
  const rows = checkout(fixed);
  const passed = rows.at(-1)?.sold === 3;

  return (
    <>
      <section className="section cinema" id="example" aria-labelledby="cinema-title">
        <div className="intro">
          <h2 id="cinema-title">
            Can this checkout oversell<i>?</i>
          </h2>
          <p>A cinema has four seats left, and customers can buy one or two tickets at a time.</p>
        </div>
        <div className="box-office" data-play={entered}>
          <div className="ticket-code" id="how" data-fixed={fixed}>
            <div className="ticket-heading">
              <small>tickets.ts</small>
              <fieldset aria-label="Compare checkout versions">
                <button type="button" aria-pressed={!fixed} onClick={() => setFixed(false)}>
                  Before
                </button>
                <button type="button" aria-pressed={fixed} onClick={() => setFixed(true)}>
                  After fix
                </button>
              </fieldset>
            </div>
            <pre>
              <code>
                <b>const</b> capacity = {capacity};{'\n\n'}
                <b>function</b> nextSold({'\n  '}sold: <em>number</em>, qty: <em>number</em>
                {'\n) {\n  '}
                <b>if</b> (<mark>{fixed ? 'sold + qty <= capacity' : 'sold < capacity'}</mark>) {'{\n    '}
                <b>return</b> sold + qty;{'\n  }\n  '}
                <b>return</b> sold;{'\n}'}
              </code>
            </pre>
          </div>
          <div className="orders" ref={ref}>
            <div className="case-heading">
              <span>FudoKit · Case 10 of 18</span>
              <output data-passed={passed}>
                <span key={String(fixed)}>{passed ? '✓ Passed' : '× Failed'}</span>
              </output>
            </div>
            <table>
              <caption className="sr-only">Total tickets sold out of {capacity} after each order</caption>
              <thead>
                <tr>
                  <th>Order</th>
                  <th>Total sold</th>
                  <th>Outcome</th>
                </tr>
              </thead>
              <tbody key={String(fixed)}>
                {rows.map(({ qty, sold, declined }, index) => (
                  <tr key={index} data-over={sold > capacity} data-declined={declined}>
                    <td>
                      {qty} {qty === 1 ? 'ticket' : 'tickets'}
                    </td>
                    <td>
                      <Capacity sold={sold} />
                    </td>
                    <td>{declined ? 'Declined' : sold > capacity ? 'Oversold' : 'Accepted'}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      </section>
      <Walkthrough />
    </>
  );
}
