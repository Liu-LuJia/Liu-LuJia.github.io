import { pinyin } from 'pinyin-pro';

/** @param {string} name */
export function tagInitial(name) {
  const first = Array.from(name.trim().normalize('NFKC'))[0] ?? '';
  if (/^[a-z]$/i.test(first)) return first.toUpperCase();
  if (/^\p{Script=Han}$/u.test(first)) {
    const initial = pinyin(first, { pattern: 'first', toneType: 'none' }).toUpperCase();
    return /^[A-Z]$/.test(initial) ? initial : '#';
  }
  return '#';
}

/** @param {Array<[string, number]>} items */
export function groupTags(items) {
  /** @type {Map<string, Array<{name: string, count: number}>>} */
  const groups = new Map();
  for (const [name, count] of items) {
    const initial = tagInitial(name);
    if (!groups.has(initial)) groups.set(initial, []);
    groups.get(initial).push({ name, count });
  }
  return [...groups].sort(([a], [b]) => a === '#' ? 1 : b === '#' ? -1 : a.localeCompare(b))
    .map(([initial, tags]) => ({ initial, id: initial === '#' ? 'tag-other' : `tag-${initial}`, tags: tags.sort((a, b) => a.name.localeCompare(b.name, 'zh-CN')) }));
}
