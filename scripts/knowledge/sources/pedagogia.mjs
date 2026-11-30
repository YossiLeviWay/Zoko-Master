// The pedagogy site of the vocational training directorate: every page in its sitemap.
import { pageParts, passagesFor, sections } from '../lib.mjs';

const SITE = 'https://pedagogiamh.co.il';
// Pages with no guidance in them: navigation, search, app install, legal, contact.
const SKIP = /^\/(?:_|chipus|install|privacy|kesher|about|404|negishut)/u;

export const name = 'pedagogia';

export async function collect({ get, log }) {
  const sitemap = await get(`${SITE}/sitemap.xml`);
  const pages = [...sitemap.matchAll(/<url>\s*<loc>([^<]+)<\/loc>(?:\s*<lastmod>([^<]+)<\/lastmod>)?/gu)]
    .map(match => ({ url: match[1].trim(), date: match[2] || '' }))
    .filter(page => page.url.startsWith(SITE) && !SKIP.test(new URL(page.url).pathname));
  const passages = [];
  const failed = [];
  for (const page of pages) {
    try {
      const { title, main } = pageParts(await get(page.url));
      const found = passagesFor({ source: name, key: page.url, url: page.url, title, date: page.date, parts: sections(main, title) });
      if (!found.length) failed.push({ url: page.url, reason: 'אין טקסט קריא' });
      passages.push(...found);
    } catch (error) {
      failed.push({ url: page.url, reason: String(error.message || error).slice(0, 120) });
    }
  }
  log(`${name}: ${pages.length} עמודים, ${passages.length} קטעים, ${failed.length} נכשלו`);
  return { documents: pages.length, passages, failed };
}
