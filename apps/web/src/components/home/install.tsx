import { Link } from '@tanstack/react-router';
import { useEffect, useRef, useState } from 'react';

import { appName, npmVersion } from '@/lib/shared';

const preview = npmVersion === '0.0.0';
const target = preview ? '../fudokit.tgz' : 'fudokit@' + npmVersion;
const managers = {
  npm: 'npm install -D ' + target,
  pnpm: 'pnpm add -D ' + target,
  yarn: 'yarn add -D ' + target,
  bun: 'bun add -d ' + target,
  cargo: 'cargo add --dev --path ../fudokit/crates/fudokit',
};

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
            hash={rust ? 'prerequisites' : preview ? 'build-the-source-preview' : 'install-fudokit'}
          >
            {rust ? 'Set up the Rust adapter' : preview ? 'Build the preview' : 'Set up a checker'} →
          </Link>
        </div>
        <div className="pkg">
          {(rust || preview) && (
            <p className="install-note">
              {rust
                ? 'Use a local checkout next to your Rust project. The crate is released separately.'
                : 'Build the preview first, then install the local tarball. Version 0.0.0 on npm is a placeholder.'}
            </p>
          )}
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
