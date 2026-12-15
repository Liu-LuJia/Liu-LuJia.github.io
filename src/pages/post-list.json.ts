import { formatDate, getPosts } from '../lib/content';
import { wordCount } from '../../worker/editor-pages.mjs';

// Only public, editable posts. No body, draft metadata or write tokens.
export async function GET() {
  const posts = (await getPosts())
    .filter(p => p.id.length <= 90 && /^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(p.id))
    .sort((a, b) => a.id < b.id ? -1 : a.id > b.id ? 1 : 0);
  return Response.json(posts.map(p => ({
    slug: p.id, title: p.data.title, date: formatDate(p.data.date).replaceAll('.', '-'),
    count: wordCount(p.body ?? ''),
  })));
}
