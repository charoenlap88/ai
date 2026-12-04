// Loaded only by the isolated test subprocess; never included in the deployment artifact.
import fs from 'node:fs';
import path from 'node:path';
const original = globalThis.fetch;
let splitAttempt = 0;
globalThis.fetch = async (url, options) => {
  if (String(url) !== 'https://api.deepseek.com/chat/completions') return original(url, options);
  const p = JSON.parse(options.body), text = p.messages.findLast(m => m.role === 'user')?.content || '';
  const record = event => fs.appendFileSync(process.env.MOCK_LOG, JSON.stringify({ event, text, maxTokens: p.max_tokens, model:p.model, thinking:p.thinking?.type, effort:p.reasoning_effort, hasEngineeringPolicy:p.messages.some(m=>m.role==='system'&&m.content?.includes('[LAPAI_POLICY 2026-12-04.1]')), hasReasoning:p.messages.some(m=>m.reasoning_content), contextBytes:Buffer.byteLength(JSON.stringify({messages:p.messages,tools:p.tools})), hasBrowserTool:p.tools?.some(t=>t.function?.name==='browser')||false,hasWorkspace:p.messages.some(m=>m.workspaceContext===true||m.content?.startsWith('[LAPAI_WORKSPACE_CONTEXT]')), hasProjectRule:p.messages.some(m=>m.content?.includes('PROJECT_RULE_FIXTURE')), hasSavedPlan:p.messages.some(m=>m.content?.includes('append the second part')), hasCheckpoint:p.messages.some(m=>m.content?.startsWith('[LAPAI_CONTEXT_CHECKPOINT]')) }) + '\n');
  record('start');
  if (text === 'continuous-project') await new Promise((resolve, reject) => {
    const abort = () => { clearTimeout(timer); record('abort'); reject(options.signal.reason); };
    const timer = setTimeout(() => { options.signal.removeEventListener('abort', abort); resolve(); }, 100);
    options.signal.addEventListener('abort', abort, { once: true });
    if (options.signal.aborted) abort();
  });
  if (text === 'provider-error' || (text === 'later-error' && p.messages.some(m => m.role === 'tool'))) return new Response('{}', { status: 503 });
  if (text === 'slow' || text === 'disconnect-slow' || text === 'steer-slow') {
    await new Promise((resolve, reject) => {
      const timer = setTimeout(resolve, 5000);
      options.signal.addEventListener('abort', () => { clearTimeout(timer); record('abort'); reject(options.signal.reason); }, { once: true });
    });
  }
  let finishReason = 'stop';
  const m = text === 'later-error' || text === 'loop' || (text === 'reasoning-tool' && !p.messages.some(m=>m.role==='tool'))
    ? { role: 'assistant', content: null, tool_calls: [{ id: 't1', type: 'function', function: { name: 'notify', arguments: JSON.stringify({ message: 'step ' + p.messages.length }) } }] }
    : { role: 'assistant', content: 'สวัสดี' };
  if(text==='task-controls'){
    const add=(id,name,args)=>({id,type:'function',function:{name,arguments:JSON.stringify(args)}});
    const created=p.messages.filter(m=>m.role==='tool'&&['task-a','task-b'].includes(m.tool_call_id));
    if(!created.length){m.content=null;m.tool_calls=[add('task-a','task_add',{title:'Cancelable A'}),add('task-b','task_add',{title:'Keep B'})];}
    else {const id=created.find(m=>m.tool_call_id==='task-a').content.match(/id ([\w-]+)/)[1];m.content=null;m.tool_calls=[add('running','task_update',{id,status:'running'}),add('sleep','run_command',{command:'node -e \"setTimeout(()=>console.log(1),15000)\"'})];}
  }
  if(text.startsWith('revive-task:')&&!p.messages.some(m=>m.role==='tool')){m.content=null;m.tool_calls=[{id:'revive',type:'function',function:{name:'task_update',arguments:JSON.stringify({id:text.slice(12),status:'running'})}}];}
  if(text==='client-browser-ui'&&!p.messages.some(m=>m.role==='tool')){m.content=null;m.tool_calls=[{id:'client-open',type:'function',function:{name:'browser',arguments:JSON.stringify({action:'open',url:'http://localhost:3000'})}}];}
  if(text==='workflow-project'){
    const call=(id,name,args)=>({id,type:'function',function:{name,arguments:JSON.stringify(args)}});
    const writes=p.messages.filter(m=>m.role==='tool'&&['wf-first','wf-append'].includes(m.tool_call_id)).length;
    if(writes===0){m.content=null;m.tool_calls=[call('wf-plan','update_progress',{plan:['write two parts','verify'],done:[],next:['append the second part'],checks:[]}),call('wf-first','write_file',{path:'workflow.txt',content:'FIRST\n'})];}
    else if(writes===1){m.content=null;m.tool_calls=[call('wf-tail','read_file',{path:'workflow.txt',tail:true}),call('wf-append','write_file',{path:'workflow.txt',content:'SECOND\n',append:true})];}
    else m.content='workflow complete';
  }
  if (text === 'context-project') {
    const file = ['generated-server.js', 'generated-client.js'].find(n => !fs.existsSync(path.join(path.dirname(process.env.MOCK_LOG), n)));
    if (file) { m.content = null; m.tool_calls = [{ id: file, type: 'function', function: { name: 'write_file', arguments: JSON.stringify({ path: file, content: '// generated project file\n' + ' '.repeat(19000) + '\nexport const ready = true;\n' }) } }]; }
    else m.content = 'สร้างโปรเจกต์เสร็จแล้ว';
  }
  if (text === 'continuous-project') {
    const file = path.join(path.dirname(process.env.MOCK_LOG), 'continuous-result.txt');
    const n = fs.existsSync(file) ? fs.readFileSync(file, 'utf8').trim().split('\n').length : 0;
    if (n < 14) { m.content = null; m.tool_calls = [{ id: 'part-' + n, type: 'function', function: { name: 'write_file', arguments: JSON.stringify({ path: 'continuous-result.txt', content: 'part-' + (n + 1) + '\n', append: n > 0 }) } }]; }
    else m.content = 'ทำครบ 14 ส่วนแล้ว';
  }
  if (text === 'split-write-project') {
    const file = path.join(path.dirname(process.env.MOCK_LOG), 'split-result.txt');
    if (splitAttempt++ === 0) {
      m.content = null; finishReason = 'length'; m.tool_calls = [{ id: 'cut', type: 'function', function: { name: 'run_command', arguments: '{"command":"unfinished shell script' } }];
    } else if (!fs.existsSync(file)) {
      m.content = null; m.tool_calls = [{ id: 'first-chunk', type: 'function', function: { name: 'write_file', arguments: JSON.stringify({ path: 'split-result.txt', content: 'first\n', append: false }) } }];
    } else if (fs.readFileSync(file, 'utf8') === 'first\n') {
      m.content = null; m.tool_calls = [{ id: 'second-chunk', type: 'function', function: { name: 'write_file', arguments: JSON.stringify({ path: 'split-result.txt', content: 'second\n', append: true }) } }];
    } else m.content = 'แบ่งเขียนไฟล์สำเร็จ';
  }
  if(text==='empty-limit')m.content=null;
  if(text==='local-read'&&!p.messages.some(m=>m.role==='tool')){m.content=null;m.tool_calls=[{id:'read1',type:'function',function:{name:'read_file',arguments:JSON.stringify({path:'README.md'})}}];}
  if(p.thinking?.type==='enabled')m.reasoning_content='Mock reasoning metadata';
  if (!p.stream) return Response.json({ choices: [{ message: m,finish_reason:text==='empty-limit'?'length':'stop' }], usage: { total_tokens: 100 } });
  const delta = { content: m.content, reasoning_content:m.reasoning_content, tool_calls: m.tool_calls?.map((t, index) => ({ ...t, index })) };
  return new Response('data: ' + JSON.stringify({ choices: [{ delta }] }) + '\n\ndata: ' + JSON.stringify({ usage: { total_tokens: 100 }, choices: [{ finish_reason: text==='empty-limit'?'length':finishReason }] }) + '\n\ndata: [DONE]\n\n');
};
