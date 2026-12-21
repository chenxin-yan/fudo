import { appName } from '@/lib/shared';

export function Wordmark() {
  return (
    <span className="wordmark">
      <svg viewBox="3 3 43 43" width="1em" fill="currentColor" aria-hidden="true">
        <path d="M3 3H46L38 14H3ZM3 19H33L25 30H3ZM3 35H20L12 46H3Z" />
      </svg>
      {appName}
    </span>
  );
}
