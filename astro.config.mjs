import { defineConfig } from 'astro/config';
import { unified } from '@astrojs/markdown-remark';
import sitemap from '@astrojs/sitemap';
import remarkMath from 'remark-math';
import {markdownBreaks} from './worker/markdown-breaks.mjs';
import rehypeKatex from 'rehype-katex';
import {mediaLinks} from './src/lib/media-links.mjs';

export default defineConfig({
  site: 'https://liulujia.com',
  output: 'static',
  trailingSlash: 'always',
  prefetch: false,
  // One deployment stamp for all pages, including Markdown-only builds.
  vite: { define: { 'import.meta.env.PUBLIC_BLOG_BUILD': JSON.stringify(String(Date.now())) } },
  compressHTML: true,
  integrations: [sitemap({ filter: (page) => !/\/(admin|404)\/?$/.test(page) && !page.includes('/categories/') })],
  markdown: {
    processor: unified({
      remarkPlugins: [remarkMath, markdownBreaks, () => (tree, file) => {
        const hasMath = node => node.type === 'math' || node.type === 'inlineMath' || (node.type === 'code' && node.lang === 'math') || !!node.children?.some(hasMath);
        file.data.astro.frontmatter.hasMath = hasMath(tree);
      }],
      rehypePlugins: [mediaLinks,[rehypeKatex, { strict: 'warn', trust: false }]],
    }),
    shikiConfig: { themes: { light: 'github-light', dark: 'github-dark' }, wrap: false },
  },
});
