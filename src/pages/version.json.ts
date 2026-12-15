export function GET() {
  return Response.json({ build: Number(import.meta.env.PUBLIC_BLOG_BUILD) });
}
