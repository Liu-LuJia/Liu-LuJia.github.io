import { getCollection, type CollectionEntry } from 'astro:content';
export type Post = CollectionEntry<'blog'>;
// All public views share this boundary, including search, RSS and taxonomy pages.
export async function getPosts(): Promise<Post[]> {
  const now = Date.now();
  return (await getCollection('blog'))
    .filter((post) => !post.data.draft && post.data.date.getTime() <= now)
    .sort((a, b) => b.data.date.getTime() - a.data.date.getTime() || a.id.localeCompare(b.id));
}
export const postUrl = (post: Post) => `/posts/${post.id.split('/').map(encodeURIComponent).join('/')}/`;
export const taxonomyUrl = (kind: 'tags' | 'categories', name: string) => `/${kind === 'categories' ? 'archive' : kind}/${encodeURIComponent(name)}/`;
export const formatDate = (date: Date) => new Intl.DateTimeFormat('zh-CN', {
  year: 'numeric', month: '2-digit', day: '2-digit', timeZone: 'Asia/Shanghai',
}).format(date).replaceAll('/', '.');
export const readingTime = (body = '') => Math.max(1, Math.ceil(body.length / 500));
export function getTaxonomy(posts: Post[], kind: 'tags' | 'categories') {
  const counts = new Map<string, number>();
  for (const post of posts) {
    for (const name of kind === 'tags' ? post.data.tags : [post.data.category]) {
      counts.set(name, (counts.get(name) ?? 0) + 1);
    }
  }
  return [...counts].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0], 'zh-CN'));
}
