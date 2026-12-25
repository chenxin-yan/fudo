import { createFileRoute, Link } from '@tanstack/react-router';
import { HomeLayout } from 'fumadocs-ui/layouts/home';
import type { PropsWithChildren } from 'react';

import { Architecture } from '@/components/home/architecture';
import { Checkout } from '@/components/home/checkout';
import { Inlay } from '@/components/home/inlay';
import { HeroInstall, Install } from '@/components/home/install';
import { Wordmark } from '@/components/wordmark';
import { baseOptions } from '@/lib/layout.shared';
import { appName, docsRoute, gitConfig, siteOrigin } from '@/lib/shared';

import homeCss from '@/styles/home.css?url';

const github = `https://github.com/${gitConfig.user}/${gitConfig.repo}`;
const title = `${appName} – Formal verification in TypeScript`;
const description =
  'Formal verification and model-based testing in TypeScript. Write one spec to verify a design and test TypeScript or Rust implementations.';

export const Route = createFileRoute('/')({
  component: Home,
  head: () => ({
    meta: [
      { title },
      { name: 'description', content: description },
      { property: 'og:title', content: title },
      { property: 'og:description', content: description },
      { property: 'og:type', content: 'website' },
      { property: 'og:url', content: siteOrigin },
    ],
    links: [{ rel: 'stylesheet', href: homeCss }],
  }),
});

function ExternalLink({ href, children }: { href: string; children: string }) {
  return (
    <a className="external-link" href={href} target="_blank" rel="noreferrer">
      {children}
      <svg
        aria-hidden="true"
        width="1em"
        height="1em"
        viewBox="0 0 20 20"
        fill="none"
        stroke="currentColor"
        strokeWidth="1.8"
        strokeLinecap="round"
        strokeLinejoin="round"
      >
        <path d="M11.5 3.5h5v5M16.5 3.5 9 11M8 5H5a1.5 1.5 0 0 0-1.5 1.5v8A1.5 1.5 0 0 0 5 16h8a1.5 1.5 0 0 0 1.5-1.5v-3" />
      </svg>
      <span className="sr-only"> (opens in a new tab)</span>
    </a>
  );
}

// HomeLayout defaults to <main>, which would hide the header and footer landmarks.
function HomeContainer({ children }: PropsWithChildren) {
  return <div className="home-layout">{children}</div>;
}

function Home() {
  const options = baseOptions();
  return (
    <HomeLayout
      {...options}
      nav={{ ...options.nav, url: '#hero' }}
      links={[{ text: 'Docs', url: docsRoute }]}
      slots={{ container: HomeContainer }}
    >
      <div className="landing">
        <main>
          <div id="hero">
            <div className="mast wrap">
              <div className="pitch">
                <h1>
                  Formal verification
                  <br />
                  in TypeScript<i>.</i>
                </h1>
                <p>
                  Define a model, check its invariants, then generate tests for your TypeScript or Rust implementation.
                </p>
                <div className="row">
                  <Link className="primary" to="/docs/$" params={{ _splat: 'checkout' }}>
                    Get started
                    <span aria-hidden="true">→</span>
                  </Link>
                  <HeroInstall />
                </div>
              </div>
              <div className="prism">
                <Inlay />
              </div>
            </div>
          </div>
          <Checkout />
          <Architecture />
          <Install />
        </main>
        <footer>
          <div className="wrap">
            <div className="foot-grid">
              <div className="signature">
                <a href="#hero" className="logo" aria-label={appName + ' home'}>
                  <Wordmark />
                </a>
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
                <a href="#tests">Code walkthrough</a>
                <a href="#architecture">Architecture</a>
              </nav>
              <nav aria-label="Resources">
                <Link to="/docs/$" params={{ _splat: '' }}>
                  Documentation
                </Link>
                <ExternalLink href={github}>GitHub</ExternalLink>
                <ExternalLink href="https://www.npmjs.com/package/fudokit">npm</ExternalLink>
                <ExternalLink href="https://crates.io/crates/fudokit">crates.io</ExternalLink>
              </nav>
            </div>
            <div className="base-row">
              <ExternalLink href={github + '/blob/' + gitConfig.branch + '/LICENSE'}>MIT License</ExternalLink>
              <a href="#hero">Back to top ↑</a>
            </div>
          </div>
        </footer>
      </div>
    </HomeLayout>
  );
}
