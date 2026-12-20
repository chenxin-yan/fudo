import { createFileRoute, Link } from '@tanstack/react-router';
import { HomeLayout } from 'fumadocs-ui/layouts/home';

import { baseOptions } from '@/lib/layout.shared';
import { appName } from '@/lib/shared';

const description = 'Describe how your system can behave and what must always hold, in TypeScript and Effect.';

export const Route = createFileRoute('/')({
  component: Home,
  head: () => ({ meta: [{ name: 'description', content: description }] }),
});

function Home() {
  return (
    <HomeLayout {...baseOptions()}>
      <div className="mx-auto flex max-w-3xl flex-1 flex-col items-center justify-center gap-6 px-6 py-24 text-center">
        <p className="font-mono text-sm text-fd-muted-foreground">{appName} · In development</p>
        <h1 className="text-5xl font-semibold tracking-tight sm:text-7xl">Formal verification toolkit.</h1>
        <p className="max-w-lg text-lg text-balance text-fd-muted-foreground">{description}</p>
        <Link
          to="/docs/$"
          params={{ _splat: '' }}
          className="rounded-lg bg-fd-primary px-5 py-3 text-sm font-medium text-fd-primary-foreground hover:opacity-90"
        >
          Read the docs
        </Link>
      </div>
    </HomeLayout>
  );
}
