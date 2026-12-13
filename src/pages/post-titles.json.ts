import {getPosts,postUrl} from '../lib/content';

// Public titles only. The Worker uses this list to reject invented article paths.
export async function GET() {
  return Response.json(Object.fromEntries((await getPosts()).map(p=>[postUrl(p),p.data.title])));
}
