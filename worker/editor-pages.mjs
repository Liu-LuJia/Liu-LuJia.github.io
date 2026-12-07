// Reserved keys are disjoint from article slugs, including "about" and "welcome".
export const pages = new Map([
  ['@about', {label:'关于',file:'about.md'}],
  ['@welcome', {label:'首页欢迎栏',file:'welcome.md'}],
]);
export function wordCount(body) {
  // Count Unicode letters and digits, excluding whitespace and Markdown punctuation.
  return body.replace(/[^\p{L}\p{N}]/gu,'').replace(/[\uD800-\uDBFF]/g,'').length;
}
