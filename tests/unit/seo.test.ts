import { describe, it, expect } from 'vitest';
import { readFileSync } from 'fs';
import { join } from 'path';
import {
  SITE_DESCRIPTION,
  isIndexable,
  resolveSiteUrl,
  robotsTxt,
  seoHeadTags,
  sitemapXml,
  structuredData,
} from '../../utils/seo';

describe('resolveSiteUrl', () => {
  it('uses SITE_URL first and always ends in a slash', () => {
    expect(
      resolveSiteUrl({
        SITE_URL: 'https://band6.example',
        VERCEL_PROJECT_PRODUCTION_URL: 'x.vercel.app',
      })
    ).toBe('https://band6.example/');
  });

  it("falls back to Vercel's production domain", () => {
    expect(resolveSiteUrl({ VERCEL_PROJECT_PRODUCTION_URL: 'hsc-writing-master.vercel.app' })).toBe(
      'https://hsc-writing-master.vercel.app/'
    );
  });

  it('drops a query or hash and keeps a sub-path', () => {
    expect(resolveSiteUrl({ SITE_URL: 'https://a.example/app?x=1#y' })).toBe(
      'https://a.example/app/'
    );
  });

  it('returns null when nothing usable is set', () => {
    expect(resolveSiteUrl({})).toBeNull();
    expect(resolveSiteUrl({ SITE_URL: 'not a url' })).toBeNull();
    expect(resolveSiteUrl({ SITE_URL: 'javascript:alert(1)' })).toBeNull();
  });
});

describe('isIndexable', () => {
  it('lists production builds and hides previews and the Pages copy', () => {
    expect(isIndexable({})).toBe(true);
    expect(isIndexable({ VERCEL_ENV: 'production' })).toBe(true);
    expect(isIndexable({ VERCEL_ENV: 'preview' })).toBe(false);
    expect(isIndexable({ SEARCH_INDEXING: 'off' })).toBe(false);
  });
});

describe('seoHeadTags', () => {
  it('adds the canonical link, absolute preview image and structured data', () => {
    const tags = seoHeadTags('https://band6.example/', true);
    const canonical = tags.find((t) => t.attrs.rel === 'canonical');
    expect(canonical?.attrs.href).toBe('https://band6.example/');
    const image = tags.find((t) => t.attrs.property === 'og:image');
    expect(image?.attrs.content).toBe('https://band6.example/og-image.png');
    expect(tags.some((t) => t.attrs.type === 'application/ld+json')).toBe(true);
    expect(tags.some((t) => t.attrs.name === 'robots')).toBe(false);
  });

  it('adds only noindex for a hidden build with no address', () => {
    expect(seoHeadTags(null, false)).toEqual([
      { tag: 'meta', attrs: { name: 'robots', content: 'noindex, nofollow' } },
    ]);
  });
});

describe('structuredData', () => {
  it('is valid JSON that cannot close its script element', () => {
    const json = structuredData('https://band6.example/');
    expect(json).not.toContain('<');
    const parsed = JSON.parse(json) as { '@type': string }[];
    expect(parsed.map((d) => d['@type'])).toEqual(['WebSite', 'WebApplication']);
  });

  it('claims no rating, price or endorsement', () => {
    const json = structuredData('https://band6.example/');
    expect(json).not.toMatch(/aggregateRating|offers|endorse/i);
  });
});

describe('robots.txt and sitemap.xml', () => {
  it('points robots.txt at the sitemap on the public site', () => {
    const robots = robotsTxt('https://band6.example/', true);
    expect(robots).toContain('Sitemap: https://band6.example/sitemap.xml');
    expect(robots).toContain('Disallow: /api/');
    expect(sitemapXml('https://band6.example/', true)).toContain(
      '<loc>https://band6.example/</loc>'
    );
  });

  it('writes no sitemap without an address or for a hidden build', () => {
    expect(sitemapXml(null, true)).toBeNull();
    expect(sitemapXml('https://band6.example/', false)).toBeNull();
    expect(robotsTxt(null, false)).not.toContain('Sitemap');
  });
});

describe('index.html', () => {
  const html = readFileSync(join(process.cwd(), 'index.html'), 'utf8');

  it('carries the same description the structured data uses', () => {
    expect(html).toContain(`name="description"\n      content="${SITE_DESCRIPTION}"`);
  });

  it('declares Australian English', () => {
    expect(html).toContain('<html lang="en-AU">');
  });
});
