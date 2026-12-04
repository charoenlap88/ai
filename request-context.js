// Browser/server shared compaction. Does not modify the saved transcript or files.
const byteLength = value => new TextEncoder().encode(value).length;
function validShape(messages) {
  if (!Array.isArray(messages) || !messages.length || messages.some(m => !m || !['user', 'assistant', 'system', 'tool'].includes(m.role) || (m.content != null && typeof m.content !== 'string'))) {
    throw Object.assign(new Error('รูปแบบข้อความไม่ถูกต้อง'), { status: 400 });
  }
}
const maxModelMessages = 500;
export function validMessages(messages) {
  validShape(messages);
  if (messages.length > maxModelMessages) throw Object.assign(new Error('ประวัติเกิน 500 ข้อความ ต้องย่อก่อนส่งเข้าโมเดล'), {status:413,code:'MESSAGE_COUNT_LIMIT'});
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
  while (kept.length && byteLength(content()) > maxBytes) { kept.shift(); omitted++; }
  return { role: 'user', content: content() };
}
// Keep complete recent turns and all reasoning for retained tool exchanges.
export function compactMessages(messages, tools, prefix = [], onCompact, limits = {contextBytes:40000,toolChars:6000}) {
  validShape(messages);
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
  const size = () => byteLength(JSON.stringify({ messages: packed(), tools }));
  const overLimit = () => packed().length > maxModelMessages || size() > limits.contextBytes;
  while (selected.length > 1 && overLimit()) selected.shift();
  const before = size(), beforeMessages = packed().length, records = [], turn = selected[0];
  // Remove entire assistant/tool groups together, including their reasoning. Never
  // shorten reasoning or arguments in an exchange that remains in the payload.
  for (let i = 1; i < turn.length && overLimit();) {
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
  if (overLimit()) {
    const fixed = byteLength(JSON.stringify({ messages: systems, tools }));
    throw Object.assign(new Error(packed().length > maxModelMessages ? 'ประวัติที่ยังทำงานไม่เสร็จมีข้อความมากเกินไป ไม่สามารถย่อโดยตัดคำสั่งค้างได้' : fixed >= limits.contextBytes ? 'คำสั่งระบบและรายการเครื่องมือเกินขนาดบริบท กรุณาลด Extension หรือคำสั่งเฉพาะของผู้ช่วย' : 'ข้อความหรือข้อมูลที่ยังทำงานไม่เสร็จเกินขนาดบริบท กรุณาแนบเป็นไฟล์หรือแบ่งข้อมูลเป็นส่วนย่อย'), { status: 413, code: 'CONTEXT_LIMIT' });
  }
  if (records.length) onCompact?.({ toolCalls: records.length, beforeBytes: before, afterBytes: size(), beforeMessages, afterMessages: packed().length });
  return packed();
}
