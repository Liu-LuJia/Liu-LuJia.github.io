import { getPosts, postUrl } from '../lib/content';
export async function GET() {
  const posts = await getPosts();
  return Response.json(posts.map((post) => ({
    title: post.data.title, description: post.data.description,
    category: post.data.category, tags: post.data.tags,
    url: postUrl(post), body: post.body ?? '',
  })));
}
