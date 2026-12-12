import assert from 'node:assert/strict';
import test from 'node:test';
import { displayBranch } from '../extensions/web-chat/transcript.ts';

const prompt = (id) => ({ type: 'message', id, message: { role: 'user', content: id } });
const aborted = (text) => ({
  type: 'message', id: 'reply',
  message: { role: 'assistant', content: [{ type: 'text', text }], stopReason: 'aborted', errorMessage: 'Request was aborted' },
});

test('an empty aborted reply only marks its own prompt, without changing copy or edit text', () => {
  const rows = displayBranch([prompt('before'), prompt('target'), aborted(' '), prompt('after')]);
  assert.deepEqual(rows.map(row => row.label), ['你', '你（主动终止）', '你']);
  assert.deepEqual(rows[1].blocks, [{ type: 'text', text: 'target' }]);
});

test('aborting keeps the partial answer without transport errors or stop notices', () => {
  const rows = displayBranch([prompt('target'), aborted('已生成的部分')]);
  assert.equal(rows[0].label, '你（主动终止）');
  assert.deepEqual(rows[1].blocks, [{ type: 'text', text: '已生成的部分' }]);
});

test('ordinary failures still show their error and do not mark the prompt as aborted', () => {
  const failure = { type: 'message', id: 'reply', message: { role: 'assistant', content: [], stopReason: 'error', errorMessage: 'Network error' } };
  const rows = displayBranch([prompt('target'), failure]);
  assert.equal(rows[0].label, '你');
  assert.deepEqual(rows[1].blocks, [{ type: 'text', text: 'Network error' }]);
});
