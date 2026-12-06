import test from 'node:test';
import assert from 'node:assert/strict';
import { searchPosts } from '../src/lib/search.mjs';
const posts = [
  { title: 'Markdown 写作', description: '示例', category: '技术', tags: ['工具'], body: '代码包含 a+b 和 <script> 文本', url: '/a/' },
  { title: '学习笔记', description: 'Markdown 正文', category: '生活', tags: ['学习'], body: '数学公式', url: '/b/' },
];
test('Chinese full-text, title ranking, tags and multi-term AND matching', () => {
  assert.equal(searchPosts(posts, '数学')[0].url, '/b/');
  assert.equal(searchPosts(posts, 'MARKDOWN')[0].url, '/a/');
  assert.equal(searchPosts(posts, '工具 代码')[0].url, '/a/');
  assert.equal(searchPosts(posts, '工具 数学').length, 0);
});
test('literal punctuation, Unicode normalization, blank and no matches', () => {
  assert.equal(searchPosts(posts, 'a+b')[0].url, '/a/');
  assert.equal(searchPosts(posts, '<script>')[0].url, '/a/');
  assert.equal(searchPosts(posts, 'Ｍａｒｋｄｏｗｎ')[0].url, '/a/');
  assert.deepEqual(searchPosts(posts, '   '), []);
  assert.deepEqual(searchPosts(posts, 'unfindable'), []);
});
