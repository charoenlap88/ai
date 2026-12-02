// Loaded only by the isolated test subprocess; never included in the deployment artifact.
import fs from 'node:fs';
import path from 'node:path';
const original = globalThis.fetch;
globalThis.fetch = async (url, options) => {
  if (String(url) !== 'https://api.deepseek.com/chat/completions') return original(url, options);
  const p = JSON.parse(options.body), text = p.messages.findLast(m => m.role === 'user')?.content || '';
  const record = event => fs.appendFileSync(process.env.MOCK_LOG, JSON.stringify({ event, text, maxTokens: p.max_tokens, model:p.model, thinking:p.thinking?.type, effort:p.reasoning_effort, hasReasoning:p.messages.some(m=>m.reasoning_content), contextBytes:Buffer.byteLength(JSON.stringify({messages:p.messages,tools:p.tools})), hasCheckpoint:p.messages.some(m=>m.content?.startsWith('[LAPAI_CONTEXT_CHECKPOINT]')) }) + '\n');
  record('start');
  if (text === 'provider-error' || (text === 'later-error' && p.messages.some(m => m.role === 'tool'))) return new Response('{}', { status: 503 });
  if (text === 'slow') {
    await new Promise((resolve, reject) => {
      const timer = setTimeout(resolve, 5000);
      options.signal.addEventListener('abort', () => { clearTimeout(timer); record('abort'); reject(options.signal.reason); }, { once: true });
    });
  }
  const m = text === 'later-error' || text === 'loop' || (text === 'reasoning-tool' && !p.messages.some(m=>m.role==='tool'))
    ? { role: 'assistant', content: null, tool_calls: [{ id: 't1', type: 'function', function: { name: 'notify', arguments: JSON.stringify({ message: 'step ' + p.messages.length }) } }] }
    : { role: 'assistant', content: 'สวัสดี' };
  if (text === 'context-project') {
    const file = ['generated-server.js', 'generated-client.js'].find(n => !fs.existsSync(path.join(path.dirname(process.env.MOCK_LOG), n)));
    if (file) { m.content = null; m.tool_calls = [{ id: file, type: 'function', function: { name: 'write_file', arguments: JSON.stringify({ path: file, content: '// generated project file\n' + ' '.repeat(19000) + '\nexport const ready = true;\n' }) } }]; }
    else m.content = 'สร้างโปรเจกต์เสร็จแล้ว';
  }
  if(text==='empty-limit')m.content=null;
  if(text==='local-read'&&!p.messages.some(m=>m.role==='tool')){m.content=null;m.tool_calls=[{id:'read1',type:'function',function:{name:'read_file',arguments:JSON.stringify({path:'README.md'})}}];}
  if(p.thinking?.type==='enabled')m.reasoning_content='Mock reasoning metadata';
  if (!p.stream) return Response.json({ choices: [{ message: m,finish_reason:text==='empty-limit'?'length':'stop' }], usage: { total_tokens: 100 } });
  const delta = { content: m.content, reasoning_content:m.reasoning_content, tool_calls: m.tool_calls?.map((t, index) => ({ ...t, index })) };
  return new Response('data: ' + JSON.stringify({ choices: [{ delta }] }) + '\n\ndata: ' + JSON.stringify({ usage: { total_tokens: 100 }, choices: [{ finish_reason: text==='empty-limit'?'length':'stop' }] }) + '\n\ndata: [DONE]\n\n');
};
