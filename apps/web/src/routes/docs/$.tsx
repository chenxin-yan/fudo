import { createFileRoute, notFound, rootRouteId } from '@tanstack/react-router';
import { createServerFn } from '@tanstack/react-start';
import {
  DocsBody,
  DocsDescription,
  DocsPage,
  DocsTitle,
  MarkdownCopyButton,
  ViewOptionsPopover,
} from 'fumadocs-ui/layouts/docs/page';
import { Suspense, use } from 'react';

import { useMDXComponents } from '@/components/mdx';
import { appName, getPageImageUrl, gitConfig, siteOrigin } from '@/lib/shared';
import { docsClient, source } from '@/lib/source';

export const Route = createFileRoute('/docs/$')({
  component: Page,
  loader: async ({ params }) => {
    const slugs = params._splat?.split('/') ?? [];
    const data = await serverLoader({ data: slugs });
    await docsClient.getPage(data.path)?.preload();
    return data;
  },
  head: ({ loaderData }) => ({
    meta: loaderData
      ? [
          { title: `${loaderData.title} – ${appName}` },
          ...(loaderData.description ? [{ name: 'description', content: loaderData.description }] : []),
          { property: 'og:title', content: loaderData.title },
          { property: 'og:type', content: 'website' },
          { property: 'og:url', content: loaderData.url },
          { property: 'og:image', content: loaderData.imageUrl },
        ]
      : [],
  }),
});

const serverLoader = createServerFn({
  method: 'GET',
})
  .validator((slugs: Array<string>) => {
    if (!Array.isArray(slugs) || slugs.some(slug => typeof slug !== 'string')) {
      throw new TypeError('Expected an array of document path segments.');
    }
    return slugs;
  })
  .handler(async ({ data: slugs }) => {
    const page = source.getPage(slugs);
    if (!page) {
      throw notFound({ routeId: rootRouteId });
    }

    return {
      path: page.path,
      title: page.data.title,
      description: page.data.description,
      markdownUrl: `${page.url}.md`,
      url: new URL(page.url, siteOrigin).href,
      imageUrl: new URL(getPageImageUrl(page), siteOrigin).href,
    };
  });

function Content({
  path,
  title,
  description,
  markdownUrl,
}: {
  path: string;
  title: string;
  description?: string;
  markdownUrl: string;
}) {
  const page = docsClient.getPage(path);
  if (!page) {
    throw new Error(`unknown page: ${path}`);
  }

  const { toc } = use(page.load());
  const MDX = page.body;

  return (
    <DocsPage toc={toc} footer={{ className: 'docs-pagination' }}>
      <header className="docs-heading">
        <DocsTitle>
          {title}
          {!/[.!?]$/.test(title) && <span aria-hidden="true">.</span>}
        </DocsTitle>
        <DocsDescription>{description}</DocsDescription>
        <div className="docs-actions">
          <MarkdownCopyButton markdownUrl={markdownUrl} />
          <ViewOptionsPopover
            markdownUrl={markdownUrl}
            githubUrl={`https://github.com/${gitConfig.user}/${gitConfig.repo}/blob/${gitConfig.branch}/apps/web/content/docs/${encodeURI(path)}`}
          />
        </div>
      </header>
      <DocsBody className="docs-prose">
        <MDX components={useMDXComponents()} />
      </DocsBody>
    </DocsPage>
  );
}

function Page() {
  const data = Route.useLoaderData();

  return (
    <Suspense>
      <Content {...data} />
    </Suspense>
  );
}
