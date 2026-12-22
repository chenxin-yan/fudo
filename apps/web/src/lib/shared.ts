import { createGetUrl } from 'fumadocs-core/source';

// The site deploys after the npm package in this checkout is published.
export { version as npmVersion } from '../../../../packages/fudokit/package.json';

export const appName = 'FudoKit';
export const siteOrigin = 'https://fudokit.com';
export const docsRoute = '/docs';
const docsImageRoute = '/og/docs';
export const docsImageName = 'image.webp';

export const gitConfig = {
  user: 'chenxin-yan',
  repo: 'fudokit',
  branch: 'main',
};

const getImageUrl = createGetUrl(docsImageRoute);

export function getPageImageUrl(page: { slugs: Array<string>; locale?: string }) {
  return getImageUrl([...page.slugs, docsImageName], page.locale);
}
