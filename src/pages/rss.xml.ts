import rss from '@astrojs/rss';
import { getPosts, postUrl } from '../lib/content';
import { site } from '../config';
import { feedContent } from '../lib/feed-content.mjs';
export async function GET() {
  return rss({ title: site.title, description: site.description, site: site.url,
    items: (await getPosts()).map(post => {
      const link=new URL(postUrl(post),site.url).href;
      return {
        title:post.data.title, pubDate:post.data.date, description:post.data.description, link,
        categories:[...new Set([post.data.category,...post.data.tags])],
        content:feedContent(post.body ?? '',link),
      };
    }),
    customData: '<language>zh-CN</language>',
  });
}
