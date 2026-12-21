/**
 * Search and link-preview metadata, resolved at BUILD time.
 *
 * The app is one page at `/` that renders in the browser, so everything a search
 * engine or a link preview reads without running the app is in index.html. The
 * static parts (title, description, Open Graph text) live there. The parts that
 * need the site's own address (the canonical link, absolute image URLs, the
 * sitemap, structured data) come from here, through the `seoPlugin` in
 * vite.config.ts, because the public address is not fixed in the code.
 *
 * ONE PLACE TO SET THE ADDRESS: the `SITE_URL` environment variable, e.g.
 * `SITE_URL=https://band6.com.au`. On Vercel, when it is unset, the project's
 * production domain (`VERCEL_PROJECT_PRODUCTION_URL`, which Vercel sets on every
 * build and which follows a custom domain once one is added) is used instead.
 * With neither, the build still works: it simply leaves out every tag that needs
 * an absolute address.
 *
 * Nothing here is imported by the app itself, so none of it ships to students.
 */

export type SeoEnv = Record<string, string | undefined>;

export const SITE_NAME = 'Band 6';

export const SITE_DESCRIPTION =
  'Practise HSC extended responses on real past-paper questions and get AI marking against the NESA band descriptors, with feedback on how to lift your band.';

/** Path of the link-preview image, relative to the site root (public/og-image.png). */
export const OG_IMAGE_PATH = 'og-image.png';

/**
 * The canonical site address, always ending in '/', or null when none is known.
 * `SITE_URL` wins; on Vercel the production domain is the fallback. Anything that
 * is not an http(s) URL is ignored rather than written into the page.
 */
export function resolveSiteUrl(env: SeoEnv): string | null {
  const explicit = (env.SITE_URL || env.VITE_SITE_URL || '').trim();
  const vercel = (env.VERCEL_PROJECT_PRODUCTION_URL || '').trim();
  const raw = explicit || (vercel ? `https://${vercel.replace(/^https?:\/\//, '')}` : '');
  if (!raw) return null;
  let url: URL;
  try {
    url = new URL(raw);
  } catch {
    return null;
  }
  if (url.protocol !== 'https:' && url.protocol !== 'http:') return null;
  url.search = '';
  url.hash = '';
  if (!url.pathname.endsWith('/')) url.pathname += '/';
  return url.toString();
}

/**
 * Whether this build should be indexed. Vercel preview and development builds,
 * and any build with `SEARCH_INDEXING=off` (the GitHub Pages testing copy), ask
 * search engines to stay away, so only the production site turns up in results.
 */
export function isIndexable(env: SeoEnv): boolean {
  if ((env.SEARCH_INDEXING || '').trim().toLowerCase() === 'off') return false;
  const vercelEnv = (env.VERCEL_ENV || '').trim();
  return vercelEnv !== 'preview' && vercelEnv !== 'development';
}

export interface HeadTag {
  tag: 'link' | 'meta' | 'script';
  attrs: Record<string, string>;
  children?: string;
}

/** JSON for a <script type="application/ld+json"> block, safe to inline in HTML. */
export function structuredData(siteUrl: string): string {
  const image = new URL(OG_IMAGE_PATH, siteUrl).toString();
  const data = [
    {
      '@context': 'https://schema.org',
      '@type': 'WebSite',
      name: SITE_NAME,
      alternateName: 'Band 6 Writing',
      url: siteUrl,
      inLanguage: 'en-AU',
    },
    {
      '@context': 'https://schema.org',
      '@type': 'WebApplication',
      name: SITE_NAME,
      url: siteUrl,
      description: SITE_DESCRIPTION,
      image,
      applicationCategory: 'EducationalApplication',
      operatingSystem: 'Any',
      browserRequirements: 'Requires JavaScript and a modern web browser.',
      inLanguage: 'en-AU',
      educationalLevel: 'NSW Higher School Certificate (Years 11 and 12)',
      audience: {
        '@type': 'EducationalAudience',
        educationalRole: ['student', 'teacher'],
      },
    },
  ];
  // A '<' inside the JSON could close the script element early; \u003c reads the same.
  return JSON.stringify(data).replace(/</g, '\\u003c');
}

/** The tags the build adds to <head>. Empty when there is nothing to add. */
export function seoHeadTags(siteUrl: string | null, indexable: boolean): HeadTag[] {
  const tags: HeadTag[] = [];
  if (!indexable) {
    tags.push({ tag: 'meta', attrs: { name: 'robots', content: 'noindex, nofollow' } });
  }
  if (siteUrl) {
    const image = new URL(OG_IMAGE_PATH, siteUrl).toString();
    tags.push(
      { tag: 'link', attrs: { rel: 'canonical', href: siteUrl } },
      { tag: 'meta', attrs: { property: 'og:url', content: siteUrl } },
      { tag: 'meta', attrs: { property: 'og:image', content: image } },
      { tag: 'meta', attrs: { property: 'og:image:width', content: '1200' } },
      { tag: 'meta', attrs: { property: 'og:image:height', content: '630' } },
      {
        tag: 'meta',
        attrs: {
          property: 'og:image:alt',
          content: 'Band 6: write an HSC answer, see the band it earns, and how to lift it.',
        },
      },
      { tag: 'meta', attrs: { name: 'twitter:image', content: image } },
      {
        tag: 'script',
        attrs: { type: 'application/ld+json' },
        children: structuredData(siteUrl),
      }
    );
  }
  return tags;
}

/** robots.txt for this build. Points at the sitemap when the address is known. */
export function robotsTxt(siteUrl: string | null, indexable: boolean): string {
  if (!indexable) {
    // Crawling stays open so a search engine can read each page's noindex tag
    // and drop it; blocking the crawl would hide that tag from it.
    return '# This build is not the public site. Its pages carry a noindex tag.\nUser-agent: *\nAllow: /\n';
  }
  const lines = ['User-agent: *', 'Allow: /', 'Disallow: /api/'];
  if (siteUrl) lines.push('', `Sitemap: ${new URL('sitemap.xml', siteUrl).toString()}`);
  return `${lines.join('\n')}\n`;
}

/**
 * sitemap.xml, or null when it cannot or should not be written. The app is one
 * page: its views are not separate addresses, so the sitemap lists the one URL.
 */
export function sitemapXml(siteUrl: string | null, indexable: boolean): string | null {
  if (!siteUrl || !indexable) return null;
  const loc = siteUrl.replace(/&/g, '&amp;');
  return (
    '<?xml version="1.0" encoding="UTF-8"?>\n' +
    '<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n' +
    `  <url>\n    <loc>${loc}</loc>\n  </url>\n` +
    '</urlset>\n'
  );
}
