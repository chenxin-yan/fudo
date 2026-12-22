import { Link } from '@tanstack/react-router';
import { useEffect, useRef, useState } from 'react';

import { appName } from '@/lib/shared';

const managers = {
  npm: 'npm install -D ../fudokit.tgz',
  pnpm: 'pnpm add -D ../fudokit.tgz',
  yarn: 'yarn add -D ../fudokit.tgz',
  bun: 'bun add -d ../fudokit.tgz',
  cargo: 'cargo add --dev --path ../fudokit/crates/fudokit',
};

export function Install() {
  const [command, setCommand] = useState(managers.npm);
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
          <Link className="guideLink" to="/docs/$" params={{ _splat: 'tlc' }} hash="install-fudokit">
            Build the preview →
          </Link>
        </div>
        <div className="pkg">
          <p className="install-note">
            First build the preview. Install from the local tarball or Rust checkout, not the 0.0.0 placeholders.
          </p>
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
