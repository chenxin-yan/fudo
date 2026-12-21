import { createFileRoute, Link } from '@tanstack/react-router';

import { Architecture } from '@/components/home/architecture';
import { Checkout } from '@/components/home/checkout';
import { Inlay } from '@/components/home/inlay';
import { Install } from '@/components/home/install';
import { Wordmark } from '@/components/wordmark';
import { appName, gitConfig } from '@/lib/shared';

import homeCss from '@/styles/home.css?url';

const github = `https://github.com/${gitConfig.user}/${gitConfig.repo}`;
const description =
  'Formal verification and model-based testing in TypeScript. Write one spec to verify a design and test its implementation.';

export const Route = createFileRoute('/')({
  component: Home,
  head: () => ({
    meta: [{ title: `${appName} — Correctness as code.` }, { name: 'description', content: description }],
    links: [{ rel: 'stylesheet', href: homeCss }],
  }),
});

function Brand() {
  return (
    <a href="#hero" className="logo" aria-label={appName + ' home'}>
      <Wordmark />
    </a>
  );
}

function Resources() {
  return (
    <>
      <Link to="/docs/$" params={{ _splat: '' }}>
        Documentation
      </Link>
      <a href={github} target="_blank" rel="noreferrer">
        GitHub ↗
      </a>
    </>
  );
}

function Home() {
  return (
    <div className="landing">
      <div id="hero">
        <header className="wrap">
          <Brand />
          <nav aria-label="Main">
            <Resources />
          </nav>
        </header>
        <div className="mast wrap">
          <div className="pitch">
            <h1>
              Formal verification
              <br />
              in TypeScript<i>.</i>
            </h1>
            <p>Write one spec to verify your design and test your code against the same rules.</p>
            <div className="row">
              <a className="primary" href="#example">
                See an example{' '}
                <svg
                  aria-hidden="true"
                  width="18"
                  height="18"
                  viewBox="0 0 20 20"
                  stroke="currentColor"
                  strokeWidth="1.6"
                  fill="none"
                >
                  <path d="M10 2v15m-6-6 6 6 6-6" />
                </svg>
              </a>
            </div>
          </div>
          <div className="prism">
            <Inlay />
          </div>
        </div>
      </div>
      <main>
        <Checkout />
        <Architecture />
        <Install />
      </main>
      <footer>
        <div className="wrap">
          <div className="foot-grid">
            <div className="signature">
              <Brand />
              <p>Correctness as code.</p>
            </div>
            <div className="stamp" aria-hidden="true">
              <svg viewBox="0 0 320 183" fill="none" strokeLinejoin="round">
                {Array.from({ length: 15 }, (_, i) => (
                  <path
                    key={i}
                    d="M36 58 139 9q7-3 14-1l126 40q10 4 3 8l-104 53q-7 3-15 1L38 68q-12-4-2-10Z"
                    transform={`translate(0 ${i * 4.3})`}
                    stroke={i === 7 ? '#ff6635' : '#d2e1db'}
                    opacity={i === 7 ? 1 : 0.11 + Math.abs(7 - i) * 0.035}
                    strokeWidth={i === 7 ? 2.2 : 1.05}
                  />
                ))}
                <path
                  d="M3 3H46L38 14H3ZM3 19H33L25 30H3ZM3 35H20L12 46H3Z"
                  transform="matrix(1.63 .54 -1.24 .64 158 34)"
                  fill="#b8c0ba"
                  opacity=".64"
                />
              </svg>
            </div>
            <nav aria-label="Explore">
              <a href="#example">Example</a>
              <a href="#tests">Testing</a>
              <a href="#architecture">Architecture</a>
            </nav>
            <nav aria-label="Resources">
              <Resources />
              <a href="https://www.npmjs.com/package/fudokit" target="_blank" rel="noreferrer">
                npm ↗
              </a>
            </nav>
          </div>
          <div className="base-row">
            <a href={github + '/blob/' + gitConfig.branch + '/LICENSE'} target="_blank" rel="noreferrer">
              MIT License
            </a>
            <a href="#hero">Back to top ↑</a>
          </div>
        </div>
      </footer>
    </div>
  );
}
