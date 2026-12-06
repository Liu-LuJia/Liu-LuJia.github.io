/** Literal Unicode search: no dynamic regular expressions or HTML injection. */
export function searchPosts(posts, query) {
  const terms = query.normalize('NFKC').toLocaleLowerCase().trim().split(/\s+/u).filter(Boolean);
  if (!terms.length) return [];
  return posts.map((post) => {
    const title = post.title.normalize('NFKC').toLocaleLowerCase();
    const meta = `${post.description} ${post.category} ${post.tags.join(' ')}`.normalize('NFKC').toLocaleLowerCase();
    const body = post.body.normalize('NFKC').toLocaleLowerCase();
    if (!terms.every((term) => `${title} ${meta} ${body}`.includes(term))) return null;
    return { post, score: terms.reduce((score, term) => score + (title.includes(term) ? 8 : 0) + (meta.includes(term) ? 3 : 0) + (body.includes(term) ? 1 : 0), 0) };
  }).filter(Boolean).sort((a, b) => b.score - a.score).map((match) => match.post);
}
