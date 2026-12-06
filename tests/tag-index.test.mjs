import test from 'node:test';
import assert from 'node:assert/strict';
import { tagInitial, groupTags } from '../src/lib/tag-index.mjs';
test('tag index handles Chinese pinyin, Latin letters, numbers and symbols', () => {
  assert.equal(tagInitial('爱'), 'A');
  assert.equal(tagInitial('编程'), 'B');
  assert.equal(tagInitial('学习'), 'X');
  assert.equal(tagInitial('Markdown'), 'M');
  assert.equal(tagInitial('ＡＩ'), 'A');
  assert.equal(tagInitial('2026'), '#');
  assert.equal(tagInitial('+'), '#');
  const groups = groupTags([['数学', 2], ['AI', 3], ['爱', 1], ['2026', 4]]);
  assert.deepEqual(groups.map((group) => group.initial), ['A', 'S', '#']);
  assert.equal(groups[0].tags.reduce((sum, tag) => sum + tag.count, 0), 4);
  assert.equal(groups[2].id, 'tag-other');
});
