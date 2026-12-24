import { Link } from '@tanstack/react-router';
import { useEffect, useRef, useState } from 'react';

import { appName } from '@/lib/shared';

const packages = 'fudokit tla@0.0.24';
const defaultInstallCommand = `npm install -D -E ${packages}`;

const managers = {
  npm: defaultInstallCommand,
  pnpm: `pnpm add -D -E ${packages}`,
  yarn: `yarn add -D -E ${packages}`,
  bun: `bun add -d --exact ${packages}`,
  cargo: 'cargo add --dev fudokit@0.1.0',
};

export function HeroInstall() {
  const [copied, setCopied] = useState(false);

  useEffect(() => {
    if (!copied) {
      return;
    }
    const timer = setTimeout(() => setCopied(false), 1800);
    return () => clearTimeout(timer);
  }, [copied]);

  async function copy() {
    try {
      await navigator.clipboard.writeText(defaultInstallCommand);
      setCopied(true);
    } catch {
      setCopied(false);
    }
  }

  return (
    <>
      <button
        type="button"
        className="hero-install"
        data-copied={copied}
        aria-label={`Copy "${defaultInstallCommand}"`}
        onClick={() => {
          void copy();
        }}
      >
        <span className="prompt" aria-hidden="true">
          $
        </span>
        <code>{defaultInstallCommand}</code>
        <span className="copy-icon" aria-hidden="true">
          {copied ? (
            <svg width="16" height="16" viewBox="0 0 24 24" stroke="currentColor" fill="none" strokeWidth="2.1">
              <path d="M5 13l4 4L19 7" strokeLinecap="round" strokeLinejoin="round" />
            </svg>
          ) : (
            <svg width="16" height="16" viewBox="0 0 24 24" stroke="currentColor" fill="none" strokeWidth="1.65">
              <rect x="8" y="8" width="13" height="13" rx="2" />
              <path d="M15 5V4a1 1 0 0 0-1-1H4a1 1 0 0 0-1 1v10a1 1 0 0 0 1 1h1" />
            </svg>
          )}
        </span>
      </button>
      <output className="sr-only">{copied ? 'Copied' : ''}</output>
    </>
  );
}

export function Install() {
  const [command, setCommand] = useState(managers.npm);
  const rust = command === managers.cargo;
  const [message, setMessage] = useState('');
  const node = useRef<HTMLElement>(null);
  useEffect(() => {
    if (!message) {
      return;
    }
    const timer = setTimeout(() => setMessage(''), 1800);
    return () => clearTimeout(timer);
  }, [message]);

  async function copy() {
    try {
      await navigator.clipboard.writeText(command);
      setMessage('Copied');
    } catch {
      const selection = window.getSelection();
      if (!selection || !node.current) {
        return;
      }
      selection.selectAllChildren(node.current);
      setMessage('Selected for copying');
    }
  }

  return (
    <section id="start">
      <div className="section try">
        <div>
          <h2>
            Try {appName}
            <i>.</i>
          </h2>
          <Link
            className="guideLink"
            to="/docs/$"
            params={{ _splat: rust ? 'rust' : 'tlc' }}
            hash={rust ? 'prerequisites' : 'install-fudokit'}
          >
            {rust ? 'Set up the Rust adapter' : 'Set up a checker'} →
          </Link>
        </div>
        <div className="pkg">
          <fieldset className="pm row" aria-label="Choose a package manager">
            {Object.entries(managers).map(([name, value]) => (
              <button
                type="button"
                key={name}
                aria-pressed={command === value}
                onClick={() => {
                  setCommand(value);
                  setMessage('');
                }}
              >
                {name}
              </button>
            ))}
          </fieldset>
          <div className="cmd row">
            <code ref={node}>{command}</code>
            <button
              type="button"
              aria-label="Copy command"
              onClick={() => {
                void copy();
              }}
            >
              <svg width="17" height="17" viewBox="0 0 24 24" stroke="currentColor" fill="none" strokeWidth="1.65">
                <rect x="8" y="8" width="13" height="13" rx="2" />
                <path d="M15 5V4a1 1 0 0 0-1-1H4a1 1 0 0 0-1 1v10a1 1 0 0 0 1 1h1" />
              </svg>
            </button>
            <output id="status">{message}</output>
          </div>
        </div>
      </div>
    </section>
  );
}
