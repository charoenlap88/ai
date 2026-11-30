// Loaded only by the isolated test subprocess; never included in the deployment artifact.
import fs from 'node:fs';
const original = globalThis.fetch;
globalThis.fetch = async (url, options) => {
  if (String(url) !== 'https://api.deepseek.com/chat/completions') return original(url, options);
  const p = JSON.parse(options.body), text = p.messages.find(m => m.role === 'user')?.content || '';
  const record = event => fs.appendFileSync(process.env.MOCK_LOG, JSON.stringify({ event, text, maxTokens: p.max_tokens }) + '\n');
  record('start');
  if (text === 'provider-error' || (text === 'later-error' && p.messages.some(m => m.role === 'tool'))) return new Response('{}', { status: 503 });
  if (text === 'slow') {
    await new Promise((resolve, reject) => {
      const timer = setTimeout(resolve, 5000);
      options.signal.addEventListener('abort', () => { clearTimeout(timer); record('abort'); reject(options.signal.reason); }, { once: true });
    });
  }
  const m = text === 'later-error' || text === 'loop'
    ? { role: 'assistant', content: null, tool_calls: [{ id: 't1', type: 'function', function: { name: 'notify', arguments: JSON.stringify({ message: 'step ' + p.messages.length }) } }] }
    : { role: 'assistant', content: 'สวัสดี' };
  if (!p.stream) return Response.json({ choices: [{ message: m }], usage: { total_tokens: 100 } });
  const delta = { content: m.content, tool_calls: m.tool_calls?.map((t, index) => ({ ...t, index })) };
  return new Response('data: ' + JSON.stringify({ choices: [{ delta }] }) + '\n\ndata: ' + JSON.stringify({ usage: { total_tokens: 100 }, choices: [{ finish_reason: 'stop' }] }) + '\n\ndata: [DONE]\n\n');
};
