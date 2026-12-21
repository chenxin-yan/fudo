import { useEffect, useState } from 'react';

import { useInView, useReducedMotion } from './motion';

const tools = [
  {
    heading: 'Verify the design',
    role: 'checker',
    wire: 'M0 120H38Q63 120 63 95V45Q63 20 88 20H130',
    choices: [
      ['Official TLC', 'Runs on Java'],
      ['TLA-ts', 'Runs without Java'],
    ],
  },
  {
    heading: 'Test the code',
    role: 'test driver',
    wire: 'M0 120H38Q63 120 63 145V195Q63 220 88 220H130',
    choices: [
      ['TypeScript', 'Async functions'],
      ['Effect', 'Effect programs'],
    ],
  },
];

export function Architecture() {
  const [ref, visible] = useInView(0.35);
  const reduced = useReducedMotion();
  const [turn, setTurn] = useState(0);
  const [hover, setHover] = useState<number>();
  const [focus, setFocus] = useState<number>();
  const [slots, setSlots] = useState(() => tools.map(() => ({ roll: 0, pinned: false })));

  function swap(index: number, manual: boolean) {
    setSlots(previous =>
      previous.map((slot, i) => (i === index ? { roll: slot.roll + 1, pinned: manual && !slot.pinned } : slot)),
    );
    setTurn(1 - index);
  }

  useEffect(() => {
    if (!visible || reduced) {
      return;
    }
    const next = [turn, 1 - turn].find(i => i !== hover && i !== focus && !slots[i].pinned);
    if (next === undefined) {
      return;
    }
    const timer = setTimeout(() => swap(next, false), 2900);
    return () => clearTimeout(timer);
  }, [turn, slots, hover, focus, visible, reduced]);

  return (
    <section id="architecture">
      <div className="section">
        <div className="intro">
          <h2>
            Swap the tools, keep the spec<i>.</i>
          </h2>
        </div>
        <div className="wiring" ref={ref}>
          <div className="root-spec">
            <div className="model-icon">
              <svg
                viewBox="0 0 84 80"
                fill="none"
                stroke="currentColor"
                strokeWidth="2.3"
                strokeLinejoin="round"
                aria-hidden="true"
              >
                <path d="M5 50l37-19 37 19-37 20Z" fill="#fff" />
                <path d="M5 39l37-19 37 19-37 20Z" fill="#f4511b" stroke="#f4511b" />
                <path d="M5 28 42 9l37 19-37 20Z" fill="#fff" />
                <path d="M27 27l9-5 20 4-10 5z" fill="currentColor" stroke="none" />
              </svg>
            </div>
            <strong>Your spec</strong>
          </div>
          <svg className="fork" viewBox="0 0 130 240" preserveAspectRatio="none" aria-hidden="true">
            {tools.map(({ wire, role }, i) => (
              <g key={role}>
                <path d={wire} />
                {slots[i].roll > 0 && <path key={slots[i].roll} className="pulse-line" d={wire} pathLength="1" />}
              </g>
            ))}
          </svg>
          <div className="slots">
            {tools.map(({ role, heading, choices }, i) => {
              const { roll, pinned } = slots[i];
              const [name, description] = choices[roll % 2];
              const [next, detail] = choices[(roll + 1) % 2];
              const action = 'Switch to ' + next + (reduced ? '' : pinned ? ' and resume rotation' : ' and hold');
              return (
                <div className="slot" key={role}>
                  <h3>{heading}</h3>
                  <button
                    type="button"
                    className="roller"
                    aria-label={name + ', ' + role + '. ' + description + '. ' + action}
                    title={action}
                    data-alt={roll % 2 === 1}
                    onPointerEnter={e => {
                      if (e.pointerType === 'mouse') {
                        setHover(i);
                      }
                    }}
                    onPointerLeave={() => setHover(undefined)}
                    onFocus={() => setFocus(i)}
                    onBlur={() => setFocus(undefined)}
                    onClick={() => swap(i, !reduced)}
                  >
                    <span className="wheel" key={roll}>
                      {roll > 0 && (
                        <span aria-hidden="true" className="option exit">
                          <strong>{next}</strong>
                          <small>{detail}</small>
                        </span>
                      )}
                      <span className={roll ? 'option enter' : 'option'}>
                        <strong>{name}</strong>
                        <small>{description}</small>
                      </span>
                    </span>
                    <svg
                      className="swap-icon"
                      aria-hidden="true"
                      width="20"
                      height="20"
                      viewBox="0 0 24 24"
                      fill="none"
                      stroke="currentColor"
                      strokeWidth="1.65"
                      strokeLinejoin="round"
                      strokeLinecap="round"
                    >
                      <path d="M3 8h17l-4-4M21 16H4l4 4" />
                    </svg>
                  </button>
                </div>
              );
            })}
          </div>
        </div>
      </div>
    </section>
  );
}
