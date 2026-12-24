import { useEffect, useState } from 'react';

import { useInView, useReducedMotion } from './motion';

const tools = [
  {
    heading: 'Verify with',
    role: 'checker',
    wire: 'M0 120H38Q63 120 63 95V45Q63 20 88 20H130',
    choices: [
      ['TLA-ts', 'TLA+ checker in TypeScript'],
      ['TLC', 'TLA+ checker in Java'],
    ],
  },
  {
    heading: 'Test in',
    role: 'test driver',
    wire: 'M0 120H38Q63 120 63 145V195Q63 220 88 220H130',
    choices: [
      ['TypeScript', 'Node.js test driver'],
      ['Rust', 'Cargo test driver'],
    ],
  },
];

export function Architecture() {
  const [ref, visible] = useInView(0.35);
  const reduced = useReducedMotion();
  const [rolls, setRolls] = useState(() => tools.map(() => 0));

  useEffect(() => {
    if (!visible || reduced) {
      return;
    }
    const wheels = ref.current?.querySelectorAll('.wheel');
    if (!wheels) {
      return;
    }
    const pointer = window.matchMedia('(hover: hover)');
    let turn = 0;
    const timer = setInterval(() => {
      const paused = pointer.matches ? ':hover, :focus' : ':focus';
      const next = [turn, 1 - turn].find(i => !wheels[i].matches(paused));
      if (next !== undefined) {
        setRolls(previous => previous.map((roll, i) => (i === next ? roll + 1 : roll)));
        turn = 1 - next;
      }
    }, 2900);
    return () => clearInterval(timer);
  }, [ref, visible, reduced]);

  return (
    <section id="architecture">
      <div className="section">
        <div className="intro">
          <h2>
            One spec.{' '}
            <span>
              Your choice of tools<i>.</i>
            </span>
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
                <path d="M5 50l37-19 37 19-37 20Z" fill="var(--canvas)" />
                <path d="M5 39l37-19 37 19-37 20Z" fill="#f4511b" stroke="#f4511b" />
                <path d="M5 28 42 9l37 19-37 20Z" fill="var(--canvas)" />
                <path d="M27 27l9-5 20 4-10 5z" fill="currentColor" stroke="none" />
              </svg>
            </div>
            <strong>Your spec</strong>
          </div>
          <svg className="fork" viewBox="0 0 130 240" preserveAspectRatio="none" aria-hidden="true">
            {tools.map(({ wire, role }, i) => (
              <g key={role}>
                <path d={wire} />
                {rolls[i] > 0 && <path key={rolls[i]} className="pulse-line" d={wire} pathLength="1" />}
              </g>
            ))}
          </svg>
          <div className="slots">
            {tools.map(({ role, heading, choices }, i) => (
              <div className="slot" key={role}>
                <h3>{heading}</h3>
                <ul
                  className="wheel"
                  data-rolling={rolls[i] > 0}
                  aria-label={role + ' options'}
                  tabIndex={reduced ? undefined : 0}
                >
                  {choices.map(([name, description], j) => (
                    <li key={name} className="option" data-current={j === rolls[i] % choices.length}>
                      <strong>{name}</strong>
                      <small>{description}</small>
                    </li>
                  ))}
                </ul>
              </div>
            ))}
          </div>
        </div>
      </div>
    </section>
  );
}
