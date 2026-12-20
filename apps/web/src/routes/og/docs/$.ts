import { createFileRoute } from '@tanstack/react-router';
import { generateOGImage } from 'fumadocs-ui/og/takumi';

import { appName, docsImageName } from '@/lib/shared';
import { source } from '@/lib/source';

export const Route = createFileRoute('/og/docs/$')({
  server: {
    handlers: {
      GET: ({ params }) => {
        const slugs = params._splat?.split('/') ?? [];
        const page = slugs.pop() === docsImageName ? source.getPage(slugs) : undefined;
        if (!page) {
          return new Response(undefined, { status: 404 });
        }

        return generateOGImage({
          title: page.data.title,
          description: page.data.description,
          site: appName,
          format: 'webp',
        });
      },
    },
  },
});
