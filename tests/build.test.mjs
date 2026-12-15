import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile, readdir, access } from 'node:fs/promises';
import path from 'node:path';
const root = path.resolve('dist');
test('author first paint index only contains public article summaries',async()=>{
  const list=JSON.parse(await readFile('dist/post-list.json','utf8'));
  const posts=JSON.parse(await readFile('dist/search-index.json','utf8'));
  assert.deepEqual(list.map(p=>['/posts/'+p.slug+'/',p.title]).sort(),
    posts.filter(p=>/^\/posts\/[a-z0-9]+(?:-[a-z0-9]+)*\/$/.test(p.url) && p.url.length<=98).map(p=>[p.url,p.title]).sort());
  for(const item of list){
    assert.deepEqual(Object.keys(item).sort(),['count','date','slug','title']);
    assert.match(item.date,/^\d{4}-\d{2}-\d{2}$/);
    assert.ok(Number.isSafeInteger(item.count));
  }
});
test('one release stamp covers public views without adding prompts to private or separate apps', async () => {
  const {build}=JSON.parse(await readFile('dist/version.json','utf8'));
  assert.ok(Number.isSafeInteger(build) && build>0);
  const [post]=JSON.parse(await readFile('dist/search-index.json','utf8'));
  for(const dir of ['','archive','tags','about','rss',...(post?[decodeURIComponent(post.url)]:[])]){
    const html=await readFile(path.join(root,dir,'index.html'),'utf8');
    assert.ok(html.includes('data-blog-build="'+build+'"'),dir);
  }
  for(const page of ['admin/index.html','recite/index.html','404.html']){
    assert.doesNotMatch(await readFile(path.join(root,page),'utf8'),/data-blog-build/);
  }
});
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

test('home preserves chronological order, archive filters categories, tags expose index', async () => {
  const posts = JSON.parse(await readFile(path.join(root, 'search-index.json'), 'utf8'));
  const home = await readFile(path.join(root, 'index.html'), 'utf8');
  assert.doesNotMatch(home, /最近的记录|写给未来的自己|记录，让思考有迹可循/);
  let previous = -1;
  for (const post of posts) {
    const position = home.indexOf(`href="${post.url}"`);
    assert.ok(position > previous, 'Home must contain all posts in publication order');
    previous = position;
  }
  for (const category of new Set(posts.map((post) => post.category))) {
    const html = await readFile(path.join(root, 'archive', category, 'index.html'), 'utf8');
    for (const post of posts) {
      assert.equal(html.includes(`href="${post.url}"`), post.category === category, 'Category must show only matching articles');
    }
    assert.match(html, /aria-label="按分类筛选文章"/);
  }
  const tags = await readFile(path.join(root, 'tags/index.html'), 'utf8');
  assert.match(tags, /aria-label="标签首字母索引"/);
  const archive = await readFile(path.join(root, 'archive/index.html'), 'utf8');
  assert.doesNotMatch(archive, /THE ARCHIVE|时间里的记录/);
  assert.doesNotMatch(archive, /group-toolbar/);
  let archivePosition = -1;
  for (const post of posts) {
    const position = archive.indexOf(`href="${post.url}"`);
    assert.ok(position > archivePosition, 'All archive articles must follow publication order');
    archivePosition = position;
  }
  assert.match(archive, /aria-controls="header-search-input"/);
  assert.doesNotMatch(archive, /<dialog/);
  assert.match(home, /id="sort-posts"/);
  for (const post of posts) {
    const article = await readFile(path.join(root, decodeURIComponent(post.url), 'index.html'), 'utf8');
    assert.doesNotMatch(article, /class="site-header"/);
    assert.match(article, /id="article-back"/);
    assert.match(article, /class="article-meta-row"/);
  }
});
