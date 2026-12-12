import { writeFile, unlink, readFile, readdir } from 'node:fs/promises';
import { spawnSync } from 'node:child_process';
import assert from 'node:assert/strict';
import path from 'node:path';
import { randomUUID } from 'node:crypto';

// Temporary public, draft and future fixtures verify the actual static output.
// They are never committed; a final clean build restores the deployable output.
const token = `probe-${randomUUID().slice(0, 8)}`;
const created = [];
const media=new Map(['public','draft','future'].map(state=>[state,randomUUID()+'.png']));
function build() {
  const result = spawnSync(process.execPath, ['node_modules/astro/bin/astro.mjs', 'build'], {
    env: { ...process.env, ASTRO_TELEMETRY_DISABLED: '1' }, encoding: 'utf8',
  });
  if (result.status !== 0) throw new Error(result.stdout + result.stderr);
}
async function outputText(directory) {
  const chunks = [];
  for (const entry of await readdir(directory, { withFileTypes: true })) {
    const file = path.join(directory, entry.name);
    if (entry.isDirectory()) chunks.push(await outputText(file));
    else if (/\.(html|json|xml|js)$/.test(file)) chunks.push(await readFile(file, 'utf8'));
  }
  return chunks.join('\n');
}
try {
  for (const state of ['public', 'draft', 'future']) {
    const marker = `${token}-${state}`;
    const file = `src/content/blog/${marker}.md`;
    const content = `---\ntitle: '${marker}'\ndescription: '${marker}'\ndate: ${state === 'future' ? '2999-01-01' : '2020-01-01'}\ncategory: '${marker}'\ntags: ['${marker}']\ndraft: ${state === 'draft'}\n---\n\n## Formula\n\n$E=mc^2$\n\n\`\`\`python\nprint("${marker}")\n\`\`\`\n`;
    const longBody=state==='public' ? ('这是一段用于验证长文静态发布的中文正文。'.repeat(50)+'\n\n').repeat(80)+'长文末段校验' : '';
    await writeFile(file, content+'\n![photo](https://blog-api.liulujia.workers.dev/media/'+media.get(state)+')\n\n'+longBody, { flag: 'wx' }); created.push(file);
  }
  build();
  const output = await outputText('dist');
  assert.ok(output.includes(`${token}-public`));
  assert.ok(!output.includes(`${token}-draft`), 'Draft leaked into static output');
  assert.ok(!output.includes(`${token}-future`), 'Future post leaked into static output');
  const rss=await readFile('dist/rss.xml','utf8');
  for(const expected of ['content:encoded','长文末段校验','language-math','E=mc^2','language-python',
    'https://blog-api.liulujia.workers.dev/media/'+media.get('public'),
    'https://liu-lujia.github.io/posts/'+token+'-public/'])assert.ok(rss.includes(expected),expected);
  const html = await readFile(`dist/posts/${token}-public/index.html`, 'utf8');
  const index=JSON.parse(await readFile('dist/media-index.json','utf8'));
  assert.deepEqual(index.references[media.get('public')],['/posts/'+token+'-public/']);
  assert.ok(html.includes('/media/'+media.get('public')));
  for(const state of ['draft','future'])assert.ok(!output.includes(media.get(state)));
  assert.match(html, /class="katex/);
  assert.match(html, /长文末段校验/);
  assert.match(html, /class="astro-code/);
  assert.match(html, /--shiki-dark/);
  console.log('PASS: drafts and future posts excluded from all public output; math and dual-theme code rendered.');
} finally {
  for (const file of created) await unlink(file);
  build();
}
