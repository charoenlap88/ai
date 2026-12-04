import { test } from 'node:test';
import assert from 'node:assert/strict';
import { compactMessages, validMessages } from '../request-context.js';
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

test('desktop compacts a 25-round request before HTTP transport without modifying its transcript',()=>{
 const messages=[{role:'system',content:'Keep project rules intact'},{role:'user',workspaceContext:true,content:'[LAPAI_WORKSPACE_CONTEXT] Resume the existing files'},{role:'user',content:'ตรวจและแก้ UI ต่อจากจุดเดิม'}];
 for(let i=0;i<25;i++)messages.push({role:'assistant',content:null,reasoning_content:'analysis '.repeat(1200),tool_calls:[{id:'read'+i,type:'function',function:{name:'read_file',arguments:JSON.stringify({path:'public/client.js'})}}]},{role:'tool',tool_call_id:'read'+i,content:'source text '.repeat(3000)});
 const original=structuredClone(messages);assert.ok(Buffer.byteLength(JSON.stringify({messages,tools}))>512*1024);
 const packed=compactMessages(messages,tools);assert.ok(Buffer.byteLength(JSON.stringify({messages:packed,tools}))<=limits.contextBytes);
 assert.deepEqual(messages,original);assert.deepEqual(packed,trimMessages(messages,tools));
 assert.equal(packed[0].content,'Keep project rules intact');assert.ok(packed.some(m=>m.content?.includes('Resume the existing files')));assert.ok(packed.some(m=>m.content==='ตรวจและแก้ UI ต่อจากจุดเดิม'));
 assert.ok(packed.some(m=>m.content?.startsWith('[LAPAI_CONTEXT_CHECKPOINT]')));
});

const longHistory = rounds => {
 const messages=[{role:'system',content:'preserve rules'},{role:'user',workspaceContext:true,content:'[LAPAI_WORKSPACE_CONTEXT] resume saved files'},{role:'user',content:'Continue the UI task'}];
 for(let i=0;i<rounds;i++){
  const calls=Array.from({length:10},(_,j)=>({id:'r'+i+'t'+j,type:'function',function:{name:'read_file',arguments:'{"path":"x"}'}}));
  messages.push({role:'assistant',content:null,reasoning_content:'retained reasoning '+i,tool_calls:calls},...calls.map(c=>({role:'tool',tool_call_id:c.id,content:'ok'})));
 }
 return messages;
};
test('50 rounds with multiple tools compact past 500 saved messages while preserving the latest complete exchange',()=>{
 const history=longHistory(50),original=structuredClone(history),last=history.slice(-11);
 assert.equal(history.length,553);const packed=compactMessages(history,[],[],undefined,{contextBytes:100000,toolChars:6000});
 assert.ok(packed.length<=500);validMessages(packed);assert.deepEqual(history,original);assert.deepEqual(packed.slice(-11),last);
 assert.equal(packed[0].content,'preserve rules');assert.ok(packed.some(m=>m.content?.includes('resume saved files')));assert.ok(packed.some(m=>m.content==='Continue the UI task'));
 for(let i=0;i<packed.length;i++)if(packed[i].tool_calls)assert.deepEqual(packed.slice(i+1,i+11).map(m=>m.tool_call_id),packed[i].tool_calls.map(c=>c.id));
});
test('a pending tool exchange remains intact after a history longer than 500 messages',()=>{
 const history=longHistory(60),pending={role:'assistant',content:null,reasoning_content:'not executed',tool_calls:[{id:'pending',type:'function',function:{name:'write_file',arguments:'{"path":"x","content":"pending"}'}}]};history.push(pending);
 const packed=compactMessages(history,[],[],undefined,{contextBytes:100000,toolChars:6000});assert.deepEqual(packed.at(-1),pending);assert.ok(packed.length<=500);assert.ok(!packed.some(m=>m.tool_call_id==='pending'));
});
