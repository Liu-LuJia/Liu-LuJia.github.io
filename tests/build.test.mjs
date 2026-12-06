import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile, readdir, access } from 'node:fs/promises';
import path from 'node:path';
const root = path.resolve('dist');
async function walk(dir) {
  const entries = await readdir(dir, { withFileTypes: true });
  return (await Promise.all(entries.map((entry) => entry.isDirectory() ? walk(path.join(dir, entry.name)) : path.join(dir, entry.name)))).flat();
}
test('public routes, search, math, code and SEO output exist', async () => {
  for (const name of ['index.html', 'archive/index.html', 'categories/index.html', 'tags/index.html', 'search/index.html', 'about/index.html', '404.html', 'admin/index.html', 'rss.xml', 'sitemap-index.xml']) await access(path.join(root, name));
  const posts = JSON.parse(await readFile(path.join(root, 'search-index.json'), 'utf8'));
  assert.ok(Array.isArray(posts));
  for (const post of posts) { assert.ok(post.body.length > 0); await access(path.join(root, decodeURIComponent(post.url), 'index.html')); }
  assert.match(await readFile(path.join(root, 'index.html'), 'utf8'), /rel="canonical"/);
  assert.match(await readFile(path.join(root, 'admin/index.html'), 'utf8'), /noindex, nofollow/);
  assert.doesNotMatch(await readFile(path.join(root, 'sitemap-0.xml'), 'utf8'), /\/admin\//);
});
test('every local HTML link, image, script, stylesheet and anchor resolves', async () => {
  const files = (await walk(root)).filter((file) => file.endsWith('.html'));
  for (const file of files) {
    const html = await readFile(file, 'utf8');
    const currentUrl = '/' + path.relative(root, file).replaceAll('\\', '/').replace(/index\.html$/, '');
    for (const match of html.matchAll(/\b(?:href|src)="([^"?]+)(?:\?[^"#]*)?"/g)) {
      const raw = match[1].replaceAll('&amp;', '&');
      if (/^(https?:|mailto:|data:|tel:)/.test(raw)) continue;
      const url = new URL(raw, `https://local.test${currentUrl}`);
      let target = path.join(root, decodeURIComponent(url.pathname));
      if (url.pathname.endsWith('/')) target = path.join(target, 'index.html');
      await assert.doesNotReject(access(target), `${file}: broken ${raw}`);
      if (url.hash && target.endsWith('.html')) {
        const targetHtml = await readFile(target, 'utf8');
        assert.ok(targetHtml.includes(`id="${decodeURIComponent(url.hash.slice(1))}"`), `Missing anchor ${raw} in ${file}`);
      }
    }
  }
});
