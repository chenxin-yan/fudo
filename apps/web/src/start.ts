import { createMiddleware, createCsrfMiddleware, createStart } from '@tanstack/react-start';
import { appendResponseHeader } from '@tanstack/react-start/server';
import { isMarkdownPreferred } from 'fumadocs-core/negotiation';

import { docsRoute } from '@/lib/shared';

const csrfMiddleware = createCsrfMiddleware({
  filter: ctx => ctx.handlerType === 'serverFn',
});

const llmMiddleware = createMiddleware().server(({ next, request }) => {
  if (request.method !== 'GET' && request.method !== 'HEAD') {
    return next();
  }
  const url = new URL(request.url);

  const isDocsPage = url.pathname === docsRoute || url.pathname.startsWith(`${docsRoute}/`);
  if (isDocsPage && !/\.(md|txt)$/.test(url.pathname)) {
    // Caches must distinguish HTML pages from redirects to their Markdown representation.
    appendResponseHeader('Vary', 'Accept');
    if (isMarkdownPreferred(request)) {
      url.pathname = `${url.pathname.replace(/\/+$/, '')}.md`;
      return new Response(null, { status: 307, headers: { Location: url.pathname + url.search } });
    }
  }

  return next();
});

export const startInstance = createStart(() => {
  return {
    requestMiddleware: [csrfMiddleware, llmMiddleware],
  };
});
