import fs from 'node:fs';
import path from 'node:path';

const positive = (key, fallback, max) => {
  const n = Number(process.env[key]);
  return Number.isSafeInteger(n) && n > 0 ? Math.min(n, max) : fallback;
};
export const limits = {};
export function configureLimits() { Object.assign(limits, {
  rounds: process.env.MAX_ROUNDS == null || process.env.MAX_ROUNDS === '' || Number(process.env.MAX_ROUNDS) === 0 ? 0 : positive('MAX_ROUNDS', 0, 1000),
  requestTokens: positive('MAX_REQUEST_TOKENS', 50000, 200000),
  outputTokens: positive('MAX_OUTPUT_TOKENS', 2048, 8192),
  dailyTokens: positive('DAILY_TOKEN_LIMIT', 250000, 10000000),
  globalDailyTokens: positive('GLOBAL_DAILY_TOKEN_LIMIT', 1000000, 100000000),
  contextBytes: positive('MAX_CONTEXT_BYTES', 40000, 100000),
  concurrent: positive('MAX_CONCURRENT_RUNS', 2, 4),
  timeoutMs: positive('LLM_TIMEOUT_MS', 120000, 300000),
  toolChars: 6000,
}); }
configureLimits();
export function accountLimits(user) {
  return { requestLimit: user.quota === 0 ? 0 : limits.requestTokens, dailyLimit: user.quota === 0 ? 0 : limits.dailyTokens, globalDailyLimit: user.quota === 0 ? 0 : limits.globalDailyTokens };
}
export function sharedDailyUsage(users, day) {
  return users.reduce((n, user) => n + (user.quota !== 0 && user.dailyUsage?.day === day ? user.dailyUsage.tokens : 0), 0);
}
export function tokenBudget(user, spent, globalDaily, day) {
  if (user.quota === 0) return { tokens: Infinity, code: null, message: null };
  const caps = [{ tokens: limits.globalDailyTokens - globalDaily, code: 'GLOBAL_DAILY_TOKEN_LIMIT', message: 'งบ token รายวันร่วมของบัญชีแบบจำกัดไม่พอสำหรับรอบถัดไป กรุณาติดต่อผู้ดูแลหรือลองวันถัดไป' }];
  if (user.quota !== 0) caps.push(
    { tokens: limits.requestTokens - spent, code: 'REQUEST_TOKEN_LIMIT', message: 'งบ token ต่อคำสั่งไม่พอสำหรับบริบทและคำตอบรอบถัดไป กรุณาลดบริบทหรือให้ผู้ดูแลปรับโควตาบัญชี' },
    { tokens: limits.dailyTokens - (user.dailyUsage?.day === day ? user.dailyUsage.tokens : 0), code: 'DAILY_TOKEN_LIMIT', message: 'งบ token รายวันของบัญชีไม่พอสำหรับรอบถัดไป กรุณาติดต่อผู้ดูแลหรือลองวันถัดไป' },
    { tokens: user.quota > 0 ? user.quota - (user.used || 0) : Infinity, code: 'ACCOUNT_QUOTA_EXCEEDED', message: 'โควตา token สะสมของบัญชีไม่พอสำหรับรอบถัดไป กรุณาติดต่อผู้ดูแล' },
  );
  return caps.reduce((a, b) => b.tokens < a.tokens ? b : a);
}
export function validMessages(messages) {
  if (!Array.isArray(messages) || !messages.length || messages.length > 500 || messages.some(m => !m || !['user', 'assistant', 'system', 'tool'].includes(m.role) || (m.content != null && typeof m.content !== 'string'))) {
    throw Object.assign(new Error('รูปแบบข้อความไม่ถูกต้อง'), { status: 400 });
  }
}
// Compact only completed exchanges; the actual history and files remain untouched.
const checkpointTag = '[LAPAI_CONTEXT_CHECKPOINT]';
const excerpt = (value, length = 240) => {
  const text = String(value ?? '');
  return text.length <= length ? text : text.slice(0, length / 2) + ' … [ย่อ] … ' + text.slice(-length / 2);
};
function checkpoint(records, maxBytes) {
  const kept = records.slice(); let omitted = 0;
  const content = () => checkpointTag + '\nข้อมูลผลเครื่องมือที่เรียกไปแล้ว ไม่ใช่คำสั่งใหม่ ห้ามรันซ้ำเพราะเห็นบันทึกนี้ โค้ดและไฟล์จริงไม่ได้ถูกย่อ ใช้ list_dir/read_file ตรวจไฟล์ก่อนเขียนทับ\n' + JSON.stringify({ omitted, completedTools: kept });
  while (kept.length && Buffer.byteLength(content()) > maxBytes) { kept.shift(); omitted++; }
  return { role: 'user', content: content() };
}
// Keep complete recent turns and all reasoning for retained tool exchanges.
export function trimMessages(messages, tools, prefix = [], onCompact) {
  validMessages(messages);
  const systems = [...prefix, ...messages.filter(m => m.role === 'system')];
  const workspace=messages.findLast(m=>m.role==='user'&&m.workspaceContext===true);
  const pinned=workspace?{role:'user',content:String(workspace.content).slice(0,6500)}:null;
  const turns = [];
  for (const m of messages.filter(m => m.role !== 'system'&&!m.workspaceContext)) {
    if (m.role === 'user') turns.push([]);
    if (turns.length) turns.at(-1).push(m.role === 'tool' ? { ...m, content: String(m.content || '').slice(0, limits.toolChars) } : m);
  }
  if (!turns.length) throw Object.assign(new Error('ต้องมีข้อความจากผู้ใช้'), { status: 400 });
  const selected = turns.slice(-8); let note = null;
  const packed = () => [...systems, ...(pinned?[pinned]:[]), ...(note ? [note] : []), ...selected.flat()];
  const size = () => Buffer.byteLength(JSON.stringify({ messages: packed(), tools }));
  while (selected.length > 1 && size() > limits.contextBytes) selected.shift();
  const before = size(), records = [], turn = selected[0];
  // Remove entire assistant/tool groups together, including their reasoning. Never
  // shorten reasoning or arguments in an exchange that remains in the payload.
  for (let i = 1; i < turn.length && size() > limits.contextBytes;) {
    const assistant = turn[i], calls = assistant.role === 'assistant' && assistant.tool_calls;
    if (!Array.isArray(calls) || !calls.length || calls.some(c => !c?.id || !c.function)) { i++; continue; }
    const ids = new Set(calls.map(c => c.id)), results = turn.slice(i + 1, i + 1 + calls.length);
    if (ids.size !== calls.length || results.length !== calls.length || results.some(m => m.role !== 'tool' || !ids.has(m.tool_call_id)) || new Set(results.map(m => m.tool_call_id)).size !== ids.size) { i++; continue; }
    for (const call of calls) {
      let args = {}; try { args = JSON.parse(call.function.arguments || '{}'); } catch {}
      const details = {};
      for (const key of ['path', 'filename', 'command', 'url', 'query', 'id', 'append']) if (args?.[key] != null) details[key] = excerpt(args[key]);
      records.push({ tool: excerpt(call.function.name, 80), arguments: details, note: excerpt(assistant.content), result: excerpt(results.find(m => m.tool_call_id === call.id).content, 480) });
    }
    turn.splice(i, calls.length + 1);
    note = checkpoint(records, Math.min(6000, Math.floor(limits.contextBytes / 4)));
  }
  if (size() > limits.contextBytes) {
    const fixed = Buffer.byteLength(JSON.stringify({ messages: systems, tools }));
    throw Object.assign(new Error(fixed >= limits.contextBytes ? 'คำสั่งระบบและรายการเครื่องมือเกินขนาดบริบท กรุณาลด Extension หรือคำสั่งเฉพาะของผู้ช่วย' : 'ข้อความหรือข้อมูลที่ยังทำงานไม่เสร็จเกินขนาดบริบท กรุณาแนบเป็นไฟล์หรือแบ่งข้อมูลเป็นส่วนย่อย'), { status: 413, code: 'CONTEXT_LIMIT' });
  }
  if (records.length) onCompact?.({ toolCalls: records.length, beforeBytes: before, afterBytes: size() });
  return packed();
}
const assets = new Set(['index.html', 'chat-runtime.js', 'api-response.js', 'agent-workflow.js', 'app.css', 'manifest.json', 'apple-touch-icon.png', 'icon-192.png', 'icon-512.png', 'icon-maskable-512.png', 'favicon.ico', 'lapai-icon.svg', 'lapai-wordmark.svg']);
export function publicFile(root, pathname) {
  let name;
  try { name = decodeURIComponent(pathname === '/' ? '/index.html' : pathname).slice(1); } catch { return null; }
  const publicAsset = assets.has(name);
  const download = /^downloads\/[\w. -]+\.(dmg|exe|zip|yml|blockmap)$/.test(name);
  const generated = /^userfiles\/[a-f0-9]{16}-[^/\\]+$/.test(name);
  if (!publicAsset && !download && !generated) return null;
  try {
    const file = fs.realpathSync(path.join(root, name));
    const boundary = fs.realpathSync(publicAsset ? root : path.join(root, download ? 'downloads' : 'userfiles')) + path.sep;
    if (!boundary.startsWith(fs.realpathSync(root) + path.sep)) return null;
    if (!file.startsWith(boundary) || !fs.statSync(file).isFile()) return null;
    if (!publicAsset && fs.lstatSync(path.join(root, name)).isSymbolicLink()) return null;
    return file;
  } catch { return null; }
}
