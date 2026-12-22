import { appName } from '@/lib/shared';

export function Wordmark() {
  return (
    <>
      <svg viewBox="0 0 48 48" width="32" fill="currentColor" aria-hidden="true">
        <path d="M3 3H46L38 14H3ZM3 19H33L25 30H3ZM3 35H20L12 46H3Z" />
      </svg>
      {appName}
    </>
  );
}
