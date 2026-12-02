import { test } from 'node:test';
import assert from 'node:assert/strict';
import { trimMessages, limits } from '../services/security.js';

const tools = [{ type: 'function', function: { name: 'write_file', description: 'write', parameters: { type: 'object' } } }];
const exchange = (id, length = 9000) => [
  { role: 'assistant', content: 'เขียนไฟล์ ' + id, reasoning_content: 'full reasoning ' + id, tool_calls: [{ id, type: 'function', function: { name: 'write_file', arguments: JSON.stringify({ path: id + '.js', content: 'โค้ดเต็ม\n'.repeat(length) }) } }] },
  { role: 'tool', tool_call_id: id, content: 'เขียนไฟล์สำเร็จ ' + id + '.js' },
];

test('long project tool history compacts without changing the user request, files or retained reasoning', () => {
  const prompt = { role: 'user', content: 'สร้างโปรเจกต์ Poker พร้อม server client และคู่มือ' };
  const messages = [prompt, ...exchange('server'), ...exchange('client'), ...exchange('readme', 30)];
  const original = structuredClone(messages); let info;
  const prefix = [{ role: 'system', content: 'system rules '.repeat(300) }];
  const out = trimMessages(messages, tools, prefix, value => { info = value; });
  assert.ok(info.toolCalls >= 2); assert.ok(Buffer.byteLength(JSON.stringify({ messages: out, tools })) <= limits.contextBytes);
  assert.deepEqual(messages, original); assert.deepEqual(out.findLast(m => m.role === 'user'), prompt);
  assert.ok(out.some(m => m.role === 'user' && m.content.includes('[LAPAI_CONTEXT_CHECKPOINT]') && m.content.includes('server.js')));
  assert.ok(!out.filter(m => m.role === 'system').some(m => m.content.includes('completedTools')));
  for (let i = 0; i < out.length; i++) {
    const m = out[i];
    if (m.tool_calls) {
      assert.deepEqual(m, original.find(x => x.tool_calls?.[0]?.id === m.tool_calls[0].id));
      assert.deepEqual(out.slice(i + 1, i + 1 + m.tool_calls.length).map(x => x.tool_call_id), m.tool_calls.map(x => x.id));
    }
    if (m.role === 'tool') assert.ok(out.slice(0, i).some(x => x.tool_calls?.some(c => c.id === m.tool_call_id)));
  }
});

test('pending calls are never dropped or shortened; multi-call groups compact atomically', () => {
  const [a, ra] = exchange('one'), [b, rb] = exchange('two');
  const pending = { role: 'assistant', content: null, reasoning_content: 'must remain intact', tool_calls: [{ id: 'pending', type: 'function', function: { name: 'write_file', arguments: '{"path":"next.js","content":"not executed"}' } }] };
  const out = trimMessages([{ role: 'user', content: 'continue' }, { ...a, tool_calls: [...a.tool_calls, ...b.tool_calls] }, rb, ra, pending], tools);
  assert.deepEqual(out.at(-1), pending);
  assert.ok(!out.some(m => m.tool_call_id === 'one' || m.tool_call_id === 'two'));
  assert.ok(out.some(m => m.content?.includes('one.js') && m.content.includes('two.js')));
  assert.throws(() => trimMessages([{ role: 'user', content: 'continue' }, a], tools), e => e.status === 413 && e.code === 'CONTEXT_LIMIT');
});

test('small exchanges preserve complete reasoning; oversized prompts still fail before provider calls', () => {
  const messages = [{ role: 'user', content: 'small' }, ...exchange('small', 1)];
  assert.deepEqual(trimMessages(messages, tools), messages);
  assert.throws(() => trimMessages([{ role: 'user', content: 'ไทย'.repeat(limits.contextBytes) }], tools), e => e.status === 413 && e.code === 'CONTEXT_LIMIT');
});
