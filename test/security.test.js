import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { scryptSync } from 'node:crypto';
import net from 'node:net';
import { fileURLToPath } from 'node:url';
import { compactMessages } from '../request-context.js';
import { agentPolicy } from '../agent-workflow.js';
import { publicFile, trimMessages } from '../services/security.js';
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const waitFor = async (fn, timeout = 5000) => { const end = Date.now() + timeout; while (Date.now() < end) { const value = await fn(); if (value) return value; await new Promise(r => setTimeout(r, 30)); } throw new Error('Timed out'); };

test('static allowlist blocks private files, encoded traversal and symlinks', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ds-static-'));
  try {
    fs.writeFileSync(path.join(dir, 'index.html'), 'hello'); fs.writeFileSync(path.join(dir, '.env'), 'secret');
    fs.mkdirSync(path.join(dir, 'downloads')); fs.symlinkSync(path.join(dir, '.env'), path.join(dir, 'downloads', 'secret.zip'));
    for (const p of ['/.env', '/%2eenv', '/server.js', '/users.json', '/tokens.json', '/services/db.js', '/downloads/../.env', '/downloads/secret.zip', '/backups/a.json', '/.git/config']) assert.equal(publicFile(dir, p), null, p);
    assert.equal(publicFile(dir, '/'), fs.realpathSync(path.join(dir, 'index.html')));
    fs.writeFileSync(path.join(dir, 'downloads', 'app.dmg'), 'installer'); assert.ok(publicFile(dir, '/downloads/app.dmg'));
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});

test('context trims complete older turns and rejects an oversized latest turn', () => {
  const history = Array.from({ length: 12 }, (_, i) => [{ role: 'user', content: 'u' + i }, { role: 'assistant', content: 'a' + i }]).flat();
  const out = trimMessages(history); assert.equal(out[0].content, 'u4'); assert.equal(out.length, 16);
  assert.throws(() => trimMessages([{ role: 'user', content: 'x'.repeat(100001) }]), /เกินขนาดบริบท/);
});

test('real HTTP routes: secret protection, token migration, usage, cancellation, budgets and ownership', async t => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ds-server-'));
  for (const name of ['server.js', 'package.json', 'index.html', 'api-response.js', 'agent-workflow.js', 'request-context.js', 'chat-runtime.js', 'app.css', 'AGENT_RULES.md', 'services']) fs.cpSync(path.join(root, name), path.join(dir, name), { recursive: true });
  fs.mkdirSync(path.join(dir,'companion'));for(const name of ['browser-tools.js','package.json'])fs.copyFileSync(path.join(root,'companion',name),path.join(dir,'companion',name));
  fs.writeFileSync(path.join(dir, '.env'), 'DEEPSEEK_API_KEY=not-a-real-key');
  const port = 22000 + Math.floor(Math.random() * 10000), log = path.join(dir, 'mock.log'); fs.writeFileSync(log, '');
  const env = { ...process.env, PORT: String(port), ADMIN_EMAIL: 'admin@test.local', ADMIN_PASSWORD: 'a-test-password-only', DEEPSEEK_API_KEY: 'mock', FIREBASE_SA: '', FIREBASE_DB_URL: '', MOCK_LOG: log, MAX_ROUNDS: '3', MAX_REQUEST_TOKENS: '50000', MAX_OUTPUT_TOKENS: '2048', DAILY_TOKEN_LIMIT: '100000', GLOBAL_DAILY_TOKEN_LIMIT: '200000', ALLOW_REGISTRATION: '0' };
  const salt = Buffer.alloc(16, 1);
  fs.writeFileSync(path.join(dir, 'users.json'), JSON.stringify([{ id: 'fixture-admin', email: env.ADMIN_EMAIL, pass_hash: salt.toString('hex') + ':' + scryptSync(env.ADMIN_PASSWORD, salt, 64).toString('hex'), role: 'admin', status: 'approved', quota: 0, used: 0 }]));
  const fixtures=JSON.parse(fs.readFileSync(path.join(dir,'users.json')));fixtures[0].tasks=[{id:'legacy-pending',title:'old waiting',status:'pending'},{id:'legacy-running',title:'old running',status:'running'},{id:'legacy-done',title:'old done',status:'done'}];fixtures.push({...fixtures[0],tasks:[{id:'other-task',title:'other account',status:'pending'}],id:'fixture-other',email:'other@test.local',role:'user',quota:10000});fs.writeFileSync(path.join(dir,'users.json'),JSON.stringify(fixtures));
  fs.writeFileSync(path.join(dir, 'tokens.json'), JSON.stringify({ 'legacy-token': 'fixture-admin' }));
  const child = spawn(process.execPath, ['--import', path.join(root, 'test/mock-provider.js'), 'server.js'], { cwd: dir, env, stdio: ['ignore', 'pipe', 'pipe'] });
  let output = ''; child.stdout.on('data', d => output += d); child.stderr.on('data', d => output += d);
  const base = 'http://127.0.0.1:' + port;
  const req = (route, body, token, signal) => fetch(base + route, { method: body === undefined ? 'GET' : 'POST', headers: { 'content-type': 'application/json', ...(token ? { authorization: 'Bearer ' + token } : {}) }, body: body === undefined ? undefined : JSON.stringify(body), signal });
  try {
    await waitFor(async () => { try { return (await req('/')).status === 200; } catch { if (child.exitCode != null) throw new Error(output); return false; } });
    const uid = JSON.parse(fs.readFileSync(path.join(dir, 'users.json')))[0].id;
    let token;
    const login = async () => { const r = await req('/api/auth/login', { email: 'admin@test.local', password: env.ADMIN_PASSWORD }); assert.equal(r.status, 200); token = (await r.json()).token; };
    await login();
    await t.test('anonymous secrets and source denied; registration closed', async () => {
      for (const route of ['/.env', '/users.json', '/tokens.json', '/server.js', '/services/google.js', '/schedules.json', '/.git/config', '/logs/deepseek-' + new Date().toLocaleDateString('en-CA', { timeZone: 'Asia/Bangkok' }) + '.txt']) assert.equal((await req(route)).status, 404, route);
      assert.equal((await req('/api/llm', { messages: [] })).status, 401);
      assert.equal((await req('/api/auth/register', { email: 'any@test.local', password: 'long-test-password' })).status, 403);
    });
    await t.test('legacy login tokens rejected', async () => {
      const saved = JSON.parse(fs.readFileSync(path.join(dir, 'tokens.json'))); assert.equal(saved[token].version, 2); assert.ok(saved[token].expires > Date.now());
      assert.equal((await req('/api/auth/me', undefined, 'legacy-token')).status, 401);
    });
    const ask = async text => { const r = await req('/api/chat', { messages: [{ role: 'user', content: text }] }, token); return { status: r.status, text: await r.text() }; };
    await t.test('streamed and companion usage persisted exactly once', async () => {
      const result = await ask('hello'); assert.match(result.text, /"type":"done"/);
      const done = result.text.trim().split('\n').map(JSON.parse).find(x => x.type === 'done'); assert.equal(done.used, 100); assert.equal(done.tokens, 100);
      const r = await req('/api/llm', { messages: [{ role: 'user', content: 'hi' }] }, token); const j = await r.json(); assert.equal(j.used, 200);
    });
    await t.test('later provider error retains earlier billed rounds, without retry', async () => {
      await ask('later-error'); const me = await (await req('/api/auth/me', undefined, token)).json(); assert.equal(me.used, 300);
      assert.equal(fs.readFileSync(log, 'utf8').split('\n').filter(x => x && JSON.parse(x).text === 'later-error').length, 2);
    });
    await t.test('round cap prevents runaway tool calls', async () => {
      const result = await ask('loop'); assert.match(result.text, /หยุดที่ 3 รอบ/);
      assert.equal(fs.readFileSync(log, 'utf8').split('\n').filter(x => x && JSON.parse(x).text === 'loop').length, 3);
    });
    await t.test('private text audit records prompts and correlates every provider call with its result', async () => {
      const folder = path.join(dir, 'logs');
      const file = path.join(folder, fs.readdirSync(folder).find(n => n.endsWith('.txt')));
      const raw = fs.readFileSync(file, 'utf8'), rows = raw.trim().split('\n').map(JSON.parse);
      const calls = rows.filter(x => x.event === 'request');
      assert.equal(calls.length, fs.readFileSync(log, 'utf8').trim().split('\n').length);
      assert.ok(calls.some(x => x.prompt === 'hello' && x.source === 'chat'));
      assert.ok(calls.some(x => x.prompt === 'hi' && x.source === 'companion'));
      for (const call of calls) assert.ok(rows.some(x => x.event === 'result' && x.callId === call.callId && x.requestId === call.requestId));
      assert.ok(rows.some(x => x.status === 503 && x.tokens === 0));
      assert.equal(fs.statSync(folder).mode & 0o777, 0o700); assert.equal(fs.statSync(file).mode & 0o777, 0o600);
      assert.ok(!raw.includes(env.ADMIN_PASSWORD)); assert.ok(!raw.includes(token));
      assert.equal((await req('/logs/' + path.basename(file))).status, 404);
      const before = fs.readFileSync(log, 'utf8'), archived = folder + '-saved';
      const usedBefore = (await (await req('/api/auth/me', undefined, token)).json()).used;
      fs.renameSync(folder, archived); fs.writeFileSync(folder, 'not a directory');
      try {
        const r = await req('/api/llm', { messages: [{ role: 'user', content: 'audit-unavailable' }] }, token);
        assert.notEqual(r.status, 200); assert.match((await r.json()).error, /prompt log/);
        assert.equal(fs.readFileSync(log, 'utf8'), before);
        assert.equal((await (await req('/api/auth/me', undefined, token)).json()).used, usedBefore);
      } finally { fs.unlinkSync(folder); fs.renameSync(archived, folder); }
    });
    await t.test('model selection reaches both provider routes; thinking tool metadata is preserved', async () => {
      const catalog=await (await req('/api/models',undefined,token)).json();assert.ok(catalog.models.some(m=>m.id==='deepseek-v4-pro'));
      let r=await req('/api/llm',{model:'deepseek-v4-pro',reasoningEffort:'low',messages:[{role:'user',content:'selected-proxy'}]},token);assert.equal(r.status,200);await r.json();
      r=await req('/api/chat',{model:'deepseek-flash',reasoningEffort:'high',messages:[{role:'user',content:'reasoning-tool'}]},token);const lines=(await r.text()).trim().split('\n').map(JSON.parse);assert.ok(lines.some(x=>x.type==='done'&&x.assistantMessage.reasoning_content));
      const events=fs.readFileSync(log,'utf8').trim().split('\n').map(JSON.parse);
      const proxy=events.find(x=>x.text==='selected-proxy');assert.equal(proxy.model,'deepseek-v4-pro');assert.equal(proxy.effort,'low');assert.equal(proxy.thinking,'enabled');
      assert.ok(events.some(x=>x.text==='reasoning-tool'&&x.hasReasoning));
      const before=fs.readFileSync(log,'utf8');assert.equal((await req('/api/llm',{model:'unknown-provider',messages:[{role:'user',content:'invalid'}]},token)).status,400);assert.equal(fs.readFileSync(log,'utf8'),before);
    });
    await t.test('project creation survives context compaction and writes complete files; companion histories also compact', async () => {
      const r = await req('/api/chat', { root: dir, allowWrite: true, reasoningEffort: 'high', messages: [{ role: 'user', content: 'context-project' }] }, token);
      const events = (await r.text()).trim().split('\n').map(JSON.parse);
      assert.ok(events.some(e => e.type === 'step' && e.text.includes('ย่อบริบท')));
      assert.ok(events.some(e => e.type === 'done' && e.reply === 'สร้างโปรเจกต์เสร็จแล้ว'));
      assert.ok(!events.some(e => e.type === 'error'));
      const content = '// generated project file\n' + ' '.repeat(19000) + '\nexport const ready = true;\n';
      for (const file of ['generated-server.js', 'generated-client.js']) assert.equal(fs.readFileSync(path.join(dir, file), 'utf8'), content);
      const messages = [{ role: 'user', content: 'context-proxy' }];
      for (const id of ['first', 'second']) messages.push(
        { role: 'assistant', content: null, reasoning_content: 'complete reasoning ' + id, tool_calls: [{ id, type: 'function', function: { name: 'write_file', arguments: JSON.stringify({ path: id + '.js', content: 'x'.repeat(25000) }) } }] },
        { role: 'tool', tool_call_id: id, content: 'written ' + id + '.js' },
      );
      const proxy = await req('/api/llm', { messages, reasoningEffort: 'high' }, token); assert.equal(proxy.status, 200); assert.equal((await proxy.json()).contextCompacted, true);
      const calls = fs.readFileSync(log, 'utf8').trim().split('\n').map(JSON.parse).filter(x => ['context-project','context-proxy'].includes(x.text));
      assert.ok(calls.some(x => x.hasCheckpoint)); assert.ok(calls.every(x => x.contextBytes <= 40000));
    });
    await t.test('task controls clear stale entries, stop only an owned live subtask and keep cancellations final',async()=>{
      const peer=(await (await req('/api/auth/login',{email:'other@test.local',password:env.ADMIN_PASSWORD})).json()).token;
      assert.equal((await req('/api/tasks/legacy-running/stop',{},peer)).status,404);assert.equal((await req('/api/tasks/legacy-running/stop',{})).status,401);assert.equal((await req('/api/tasks/clear',{mode:'invalid'},token)).status,400);
      let list=(await (await req('/api/tasks/clear',{},token)).json()).tasks;assert.equal(list.length,2);assert.ok(list.some(t=>t.id==='legacy-running'));
      let stopped=await (await req('/api/tasks/legacy-running/stop',{},token)).json();assert.equal(stopped.signalled,0);assert.equal(stopped.tasks.find(t=>t.id==='legacy-running').status,'cancelled');assert.equal((await (await req('/api/tasks/clear',{mode:'all'},token)).json()).tasks.length,0);assert.equal((await (await req('/api/tasks',undefined,peer)).json()).length,1);
      const id=(await (await req('/api/sessions',{title:'tasks',messages:[]},token)).json()).id;
      let response=await req('/api/chat',{sessionId:id,root:dir,allowShell:true,messages:[{role:'user',content:'task-controls'}]},token);const text=response.text();
      const task=await waitFor(async()=>(await (await req('/api/tasks',undefined,token)).json()).find(t=>t.status==='running'));
      assert.equal(task.sessionId,id);stopped=await (await req('/api/tasks/'+task.id+'/stop',{},token)).json();assert.equal(stopped.signalled,1);assert.equal(stopped.tasks.find(t=>t.id===task.id).status,'cancelled');assert.equal(stopped.tasks.find(t=>t.title==='Keep B').status,'pending');assert.match(await text,/"type":"done"/);assert.equal((await (await req('/api/tasks/'+task.id+'/stop',{},token)).json()).signalled,0);
      await ask('revive-task:'+task.id);list=await (await req('/api/tasks',undefined,token)).json();assert.equal(list.find(t=>t.id===task.id).status,'cancelled');
      response=await req('/api/chat',{sessionId:id,root:dir,allowShell:true,messages:[{role:'user',content:'task-controls'}]},token);const next=response.text();await waitFor(async()=>(await (await req('/api/tasks',undefined,token)).json()).some(t=>t.status==='running'));
      const cleared=await (await req('/api/tasks/clear',{mode:'all'},token)).json();assert.equal(cleared.signalled,1);assert.deepEqual(cleared.tasks,[]);assert.match(await next,/"type":"done"/);assert.deepEqual(await (await req('/api/tasks',undefined,token)).json(),[]);assert.equal((await (await req('/api/tasks',undefined,peer)).json()).length,1);
    });
    await t.test('cloud chat delegates browser to its desktop client with account-scoped results and no server browser',async()=>{
      const id=(await (await req('/api/sessions',{title:'client browser',messages:[]},token)).json()).id;
      const response=await req('/api/chat',{sessionId:id,clientBrowser:true,messages:[{role:'user',content:'client-browser-ui'}]},token);const reader=response.body.getReader(),decoder=new TextDecoder();let text='',event,start;
      while(!event){const chunk=await reader.read();assert.ok(!chunk.done);text+=decoder.decode(chunk.value,{stream:true});const lines=text.split('\n').filter(Boolean).map(l=>{try{return JSON.parse(l);}catch{return {};}});start=lines.find(e=>e.type==='start');event=lines.find(e=>e.type==='browser-request');}
      assert.equal(event.action.url,'http://localhost:3000');const route='/api/runs/'+start.runId+'/browser-results';assert.equal((await req(route,{id:event.id,result:{title:'client'}},undefined)).status,401);
      const peer=(await (await req('/api/auth/login',{email:'other@test.local',password:env.ADMIN_PASSWORD})).json()).token;assert.equal((await req(route,{id:event.id,result:{title:'client'}},peer)).status,409);
      assert.equal((await req(route,{id:event.id,result:{title:'client UI',horizontalOverflow:false}},token)).status,200);assert.equal((await req(route,{id:event.id,result:{}},token)).status,409);
      for(;;){const chunk=await reader.read();if(chunk.done)break;text+=decoder.decode(chunk.value,{stream:true});}assert.match(text,/"type":"done"/);
      await ask('plain web no browser');const calls=fs.readFileSync(log,'utf8').trim().split('\n').map(JSON.parse);assert.ok(calls.filter(c=>c.text==='client-browser-ui').every(c=>c.hasBrowserTool));assert.equal(calls.find(c=>c.text==='plain web no browser').hasBrowserTool,false);
    });
    await t.test('deployment drain blocks new provider calls, lets active requests settle, and stays private',async()=>{
      assert.equal((await req('/.deploy-token')).status,404);assert.equal((await req('/api/internal/deploy',undefined,token)).status,401);const key=fs.readFileSync(path.join(dir,'.deploy-token'),'utf8');
      const c=new AbortController(),request=req('/api/llm',{messages:[{role:'user',content:'slow'}]},token,c.signal);await waitFor(()=>fs.readFileSync(log,'utf8').includes('\"text\":\"slow\"'));
      const state=await (await req('/api/internal/deploy',{drain:true},key)).json();assert.equal(state.draining,true);assert.equal(state.active,1);const before=fs.readFileSync(log,'utf8');const blocked=await req('/api/llm',{messages:[{role:'user',content:'blocked by drain'}]},token);assert.equal(blocked.status,503);assert.equal((await blocked.json()).code,'SERVER_UPDATING');assert.equal(fs.readFileSync(log,'utf8'),before);
      c.abort();await request.catch(()=>{});await waitFor(async()=>(await (await req('/api/internal/deploy',undefined,key)).json()).active===0);assert.equal((await (await req('/api/internal/deploy',{drain:false},key)).json()).draining,false);
    });
    await t.test('desktop packs accumulated tool history before the HTTP body limit',async()=>{
      assert.equal((await req('/request-context.js')).status,200);
      const messages=[{role:'system',content:agentPolicy(fs.readFileSync(path.join(root,'AGENT_RULES.md'),'utf8'))},{role:'user',content:'transport-compaction'}];
      for(let i=0;i<25;i++)messages.push({role:'assistant',content:null,reasoning_content:'thinking '.repeat(1000),tool_calls:[{id:'read'+i,type:'function',function:{name:'read_file',arguments:'{"path":"client.js"}'}}]},{role:'tool',tool_call_id:'read'+i,content:'source '.repeat(5000)});
      const before=fs.readFileSync(log,'utf8');assert.equal((await req('/api/llm',{messages},token)).status,413);assert.equal(fs.readFileSync(log,'utf8'),before);
      const r=await req('/api/llm',{messages:compactMessages(messages)},token);assert.equal(r.status,200);assert.ok((await r.json()).message.content);
      const call=fs.readFileSync(log,'utf8').trim().split('\n').map(JSON.parse).find(c=>c.text==='transport-compaction');assert.ok(call);assert.ok(call.contextBytes<=40000);assert.ok(call.hasEngineeringPolicy);assert.ok(call.hasCheckpoint);
    });
    await t.test('long desktop history is compacted by message count before provider validation',async()=>{
      const messages=[{role:'user',content:'long-count-history'}];
      for(let i=0;i<60;i++){const calls=Array.from({length:10},(_,j)=>({id:'r'+i+'t'+j,type:'function',function:{name:'read_file',arguments:'{"path":"x"}'}}));messages.push({role:'assistant',content:null,tool_calls:calls},...calls.map(c=>({role:'tool',tool_call_id:c.id,content:'ok'})));}
      const original=JSON.stringify(messages),before=fs.readFileSync(log,'utf8');const raw=await req('/api/llm',{messages},token);assert.equal(raw.status,413);assert.equal((await raw.json()).code,'MESSAGE_COUNT_LIMIT');assert.equal(fs.readFileSync(log,'utf8'),before);
      const packed=compactMessages(messages);assert.ok(packed.length<=500);const response=await req('/api/llm',{messages:packed},token);assert.equal(response.status,200);assert.ok((await response.json()).message.content);assert.equal(JSON.stringify(messages),original);
      const malformed=await req('/api/llm',{messages:[{role:'user',content:{invalid:true}}]},token);assert.equal(malformed.status,400);
    });
    await t.test('project rules and progress are loaded, checkpointed and resumed without restarting files',async()=>{
      const folder=path.join(dir,'workflow-fixture');fs.mkdirSync(folder);fs.writeFileSync(path.join(folder,'AGENTS.md'),'PROJECT_RULE_FIXTURE: preserve successful chunks');
      const id=(await (await req('/api/sessions',{title:'workflow',messages:[],root:folder},token)).json()).id;
      const r=await req('/api/chat',{sessionId:id,root:folder,allowWrite:true,messages:[{role:'user',content:'workflow-project'}]},token);const events=(await r.text()).trim().split('\n').map(JSON.parse);assert.ok(events.some(e=>e.type==='done'&&e.reply==='workflow complete'),JSON.stringify(events));assert.equal(fs.readFileSync(path.join(folder,'workflow.txt'),'utf8'),'FIRST\nSECOND\n');
      const checkpoint=path.join(folder,'.lapai/tasks',uid+'-'+id,'TASK_PROGRESS.md');const saved=fs.readFileSync(checkpoint,'utf8');assert.match(saved,/append the second part/);assert.match(saved,/write_file workflow.txt/);assert.match(saved,/response completed/);
      const resumed=await req('/api/chat',{sessionId:id,root:folder,allowWrite:false,messages:[{role:'user',content:'workflow-resume'}]},token);await resumed.text();const calls=fs.readFileSync(log,'utf8').trim().split('\n').map(JSON.parse);assert.ok(calls.filter(c=>c.text==='workflow-project').every(c=>c.hasWorkspace&&c.hasProjectRule&&c.hasEngineeringPolicy));assert.ok(calls.find(c=>c.text==='workflow-resume').hasSavedPlan);assert.equal((await req('/.lapai/tasks/'+uid+'-'+id+'/TASK_PROGRESS.md')).status,404);const policyResponse=await req('/api/agent-policy',undefined,token);assert.equal(policyResponse.status,200);const policy=await policyResponse.json();assert.equal(policy.version,'2026-12-04.1');assert.equal(policy.rules,agentPolicy(fs.readFileSync(path.join(root,'AGENT_RULES.md'),'utf8')));
    });
    await t.test('session-scoped parallel work and live steering do not cancel another session', async () => {
      const make=async title=>(await (await req('/api/sessions',{title,messages:[]},token)).json()).id;
      const first=await make('first live'),second=await make('second live');
      const response=await req('/api/chat',{sessionId:first,messages:[{role:'user',content:'steer-slow'}]},token);
      const reader=response.body.getReader(),decoder=new TextDecoder();let text='',runId;
      while(!runId){const chunk=await reader.read();assert.ok(!chunk.done);text+=decoder.decode(chunk.value,{stream:true});for(const line of text.trim().split('\n'))try{const e=JSON.parse(line);if(e.type==='start')runId=e.runId;}catch{}}
      await waitFor(()=>fs.readFileSync(log,'utf8').includes('"text":"steer-slow"'));
      assert.equal((await req('/api/chat',{sessionId:first,messages:[{role:'user',content:'duplicate-session'}]},token)).status,429);
      const other=await req('/api/llm',{sessionId:second,messages:[{role:'user',content:'parallel-session'}]},token);assert.equal(other.status,200);await other.json();
      assert.equal((await req('/api/llm',{sessionId:'not-owned',messages:[{role:'user',content:'forbidden'}]},token)).status,403);
      assert.equal((await req('/api/runs/'+runId+'/steer',{id:'no-auth',text:'no access'})).status,401);
      const peer=await (await req('/api/auth/login',{email:'other@test.local',password:env.ADMIN_PASSWORD})).json();assert.ok(peer.token);
      assert.equal((await req('/api/runs/'+runId+'/steer',{id:'foreign',text:'not allowed'},peer.token)).status,409);
      assert.equal((await req('/api/llm',{sessionId:first,messages:[{role:'user',content:'foreign session'}]},peer.token)).status,403);
      assert.equal((await req('/api/browse?path='+encodeURIComponent(dir),undefined,peer.token)).status,403);
      assert.equal((await req('/api/browse',{path:dir,name:'forbidden-folder'},peer.token)).status,403);
      const steering=await req('/api/runs/'+runId+'/steer',{id:'correction-1',text:'steer-corrected'},token);assert.equal(steering.status,200);
      for(;;){const chunk=await reader.read();if(chunk.done)break;text+=decoder.decode(chunk.value,{stream:true});}
      const events=text.trim().split('\n').map(JSON.parse);assert.ok(events.some(e=>e.type==='steering-applied'&&e.id==='correction-1'));
      assert.ok(events.some(e=>e.type==='done'));assert.ok(!events.some(e=>e.type==='error'));
      const rows=fs.readFileSync(log,'utf8').trim().split('\n').map(JSON.parse);assert.ok(rows.some(e=>e.event==='abort'&&e.text==='steer-slow'));assert.ok(rows.some(e=>e.event==='start'&&e.text==='steer-corrected'));
      assert.equal((await req('/api/runs/'+runId+'/steer',{id:'finished',text:'too late'},token)).status,409);
    });
    await t.test('folder browsing supports arbitrary existing paths and explicit creation without escaping the parent',async()=>{
      const folder=path.join(dir,'other-project');fs.mkdirSync(folder);
      let r=await req('/api/browse?path='+encodeURIComponent(folder),undefined,token);assert.equal(r.status,200);const b=await r.json();assert.equal(b.path,fs.realpathSync(folder));assert.ok(b.shortcuts.some(x=>x.path==='/'));
      r=await req('/api/browse',{path:folder,name:'โปรเจกต์ใหม่'},token);assert.equal(r.status,200);assert.ok(fs.statSync((await r.json()).path).isDirectory());
      assert.equal((await req('/api/browse',{path:folder,name:'../escape'},token)).status,400);
      assert.equal((await req('/api/browse',{path:folder,name:'โปรเจกต์ใหม่'},token)).status,400);
      assert.equal((await req('/chat-runtime.js')).status,200);
    });
    await t.test('thinking that reaches output limit gives a useful final message on both routes',async()=>{
      const r=await req('/api/llm',{model:'deepseek-flash',reasoningEffort:'high',messages:[{role:'user',content:'empty-limit'}]},token);assert.equal(r.status,200);assert.match((await r.json()).message.content,/ขีดจำกัด token/);
      const result=await ask('empty-limit');assert.match(result.text,/ขีดจำกัด token/);
    });
    await t.test('duplicate work rejected and disconnect aborts upstream', async () => {
      const controller = new AbortController(); const promise = req('/api/llm', { messages: [{ role: 'user', content: 'disconnect-slow' }] }, token, controller.signal).catch(e => e);
      await waitFor(() => fs.readFileSync(log, 'utf8').includes('"text":"disconnect-slow"'));
      assert.equal((await req('/api/llm', { messages: [{ role: 'user', content: 'duplicate' }] }, token)).status, 429);
      controller.abort(); await promise;
      await waitFor(() => fs.readFileSync(log, 'utf8').trim().split('\n').map(JSON.parse).some(row=>row.event==='abort'&&row.text==='disconnect-slow'));
      await waitFor(async () => (await req('/api/llm', { messages: [{ role: 'user', content: 'after-abort' }] }, token)).status === 200);
    });
    await t.test('oversize messages and foreign schedules cannot trigger provider work', async () => {
      const before = fs.readFileSync(log, 'utf8');
      assert.equal((await req('/api/chat',{root:path.join(dir,'missing-project'),messages:[{role:'user',content:'wrong-folder'}]},token)).status,400);
      const r = await req('/api/llm', { messages: [{ role: 'user', content: 'x'.repeat(100001) }] }, token); assert.equal(r.status, 413);
      assert.equal((await req('/api/schedules/not-owned/run', {}, token)).status, 403);
      assert.equal((await req('/api/schedules', { prompt: 'repeat', everyMin: -1 }, token)).status, 400);
      assert.equal(fs.readFileSync(log, 'utf8'), before);
    });
    await t.test('empty categories, assignment, pin, rename and deletion preserve chats and custom titles', async () => {
      let r = await req('/api/categories', { name: 'ว่าง' }, token); assert.equal(r.status, 200);
      assert.ok((await (await req('/api/categories', undefined, token)).json()).includes('ว่าง'));
      assert.equal((await req('/api/categories', { name: 'ว่าง' }, token)).status, 409);
      await req('/api/categories', { name: 'งาน' }, token);
      const saved = await (await req('/api/sessions', { title: 'ชื่อเดิม', category: 'งาน', messages: [{ role: 'user', content: 'hello' }] }, token)).json();
      assert.ok(saved.id);
      await req('/api/sessions/' + saved.id + '/meta', { pinned: true, title: 'ชื่อที่ตั้งเอง', model:'deepseek-v4-pro',reasoningEffort:'high',workspaceMode:'local',root:'/chosen/project' }, token);
      await req('/api/sessions', { id: saved.id, title: 'ชื่อเดิม', messages: [{ role: 'user', content: 'hello again' }] }, token);
      const patch = await fetch(base + '/api/categories', { method: 'PATCH', headers: { authorization: 'Bearer ' + token, 'content-type': 'application/json' }, body: JSON.stringify({ name: 'งาน', newName: 'โปรเจกต์' }) }); assert.equal(patch.status, 200);
      let rec = await (await req('/api/sessions/' + saved.id, undefined, token)).json(); assert.equal(rec.category, 'โปรเจกต์'); assert.equal(rec.title, 'ชื่อที่ตั้งเอง'); assert.equal(rec.pinned, true);assert.equal(rec.model,'deepseek-v4-pro');assert.equal(rec.reasoningEffort,'high');assert.equal(rec.workspaceMode,'local');assert.equal(rec.root,'/chosen/project');
      assert.equal((await req('/api/sessions/'+saved.id+'/meta',{model:'deepseek-flash',workspaceMode:'bad'},token)).status,400);assert.equal((await (await req('/api/sessions/'+saved.id,undefined,token)).json()).model,'deepseek-v4-pro');
      const deleted = await fetch(base + '/api/categories', { method: 'DELETE', headers: { authorization: 'Bearer ' + token, 'content-type': 'application/json' }, body: JSON.stringify({ name: 'โปรเจกต์' }) }); assert.equal(deleted.status, 200);
      rec = await (await req('/api/sessions/' + saved.id, undefined, token)).json(); assert.equal(rec.category, ''); assert.equal(rec.pinned, true); assert.equal(rec.messages[0].content, 'hello again');
      assert.equal((await req('/api/sessions', { id: '../../escape' }, token)).status, 400);
    });
    await t.test('fragmented WebSocket headers do not crash the server', async () => {
      const socket = net.connect(port, '127.0.0.1'); await once(socket, 'connect');
      let response = ''; socket.on('data', b => response += b.toString());
      socket.write('GET /ws?token=' + token + ' HTTP/1.1\r\nHost: localhost\r\nUpgrade: websocket\r\nConnection: Upgrade\r\nSec-WebSocket-Version: 13\r\nSec-WebSocket-Key: dGhlIHNhbXBsZSBub25jZQ==\r\n\r\n');
      try {
        await waitFor(() => response.includes('101 Switching Protocols'));
        socket.write(Buffer.from([0x89, 0xfe])); await new Promise(r => setTimeout(r, 40));
        assert.equal((await req('/')).status, 200);
        socket.write(Buffer.from([0, 2, 0, 0, 0, 0, 65, 66])); await new Promise(r => setTimeout(r, 40));
        assert.equal((await req('/')).status, 200);
      } finally { socket.destroy(); }
    });
    await t.test('remaining quota blocks a provider call before spending', async () => {
      const me = await (await req('/api/auth/me', undefined, token)).json();
      const updated = await fetch(base + '/api/users/' + uid, { method: 'PUT', headers: { authorization: 'Bearer ' + token, 'content-type': 'application/json' }, body: JSON.stringify({ quota: me.used + 100 }) }); assert.equal(updated.status, 200);
      const before = fs.readFileSync(log, 'utf8');
      assert.equal((await req('/api/llm', { messages: [{ role: 'user', content: 'no-budget' }] }, token)).status, 403);
      assert.equal(fs.readFileSync(log, 'utf8'), before);
    });
    await t.test('daily counters are persisted and usage logs contain no credentials', async () => {
      const u = JSON.parse(fs.readFileSync(path.join(dir, 'users.json'))).find(x => x.id === uid); assert.equal(u.used, u.dailyUsage.tokens); assert.ok(u.used > 700);
      assert.match(output, /"event":"llm_usage"/); assert.ok(!output.includes(env.ADMIN_PASSWORD)); assert.ok(!output.includes(token));
    });
    await t.test('unlimited accounts bypass personal caps after restart; limited and global caps still block both routes', async () => {
      child.kill('SIGTERM'); await once(child, 'exit');
      for (const scenario of [
        { quota: 0, overrides: { DAILY_TOKEN_LIMIT: '1', MAX_REQUEST_TOKENS: '1024' }, status: 200 },
        { quota: 0, overrides: { MAX_ROUNDS: '0', LLM_TIMEOUT_MS: '1000' }, status: 200, continuous: true },
        { quota: 1000000, cap: 'DAILY_TOKEN_LIMIT', code: 'DAILY_TOKEN_LIMIT', status: 403 },
        { quota: 1000000, overrides: { MAX_REQUEST_TOKENS: '1024' }, code: 'REQUEST_TOKEN_LIMIT', status: 403 },
        { quota: 0, overrides: { GLOBAL_DAILY_TOKEN_LIMIT: '1' }, status: 200, globalUnlimited: true },
        { quota: 1000000, cap: 'GLOBAL_DAILY_TOKEN_LIMIT', code: 'GLOBAL_DAILY_TOKEN_LIMIT', status: 403 },
      ]) {
        const users = JSON.parse(fs.readFileSync(path.join(dir, 'users.json'))); users[0].quota = scenario.quota;
        fs.writeFileSync(path.join(dir, 'users.json'), JSON.stringify(users));
        const overrides = scenario.overrides || { [scenario.cap]: String(users[0].dailyUsage.tokens) };
        const next = spawn(process.execPath, ['--import', path.join(root, 'test/mock-provider.js'), 'server.js'], { cwd: dir, env: { ...env, ...overrides }, stdio: 'ignore' });
        try {
          await waitFor(async () => { try { return (await req('/')).status === 200; } catch { return false; } });
          await login(); assert.ok((await (await req('/api/categories', undefined, token)).json()).includes('ว่าง')); const before = fs.readFileSync(log, 'utf8');
          const me = await (await req('/api/auth/me', undefined, token)).json(); assert.equal(me.dailyLimit, scenario.quota === 0 ? 0 : Number(overrides.DAILY_TOKEN_LIMIT || env.DAILY_TOKEN_LIMIT));
          assert.equal(me.requestLimit, scenario.quota === 0 ? 0 : Number(overrides.MAX_REQUEST_TOKENS || env.MAX_REQUEST_TOKENS));
          assert.equal(me.globalDailyLimit, scenario.quota === 0 ? 0 : Number(overrides.GLOBAL_DAILY_TOKEN_LIMIT || env.GLOBAL_DAILY_TOKEN_LIMIT));
          if (scenario.continuous) {
            const started = Date.now();
            const stream = await req('/api/chat', { root: dir, allowWrite: true, messages: [{ role: 'user', content: 'continuous-project' }] }, token);
            assert.equal(stream.headers.get('x-accel-buffering'), 'no');
            const events = (await stream.text()).trim().split('\n').map(JSON.parse);
            assert.ok(events.some(e => e.type === 'done' && e.reply === 'ทำครบ 14 ส่วนแล้ว'));
            assert.ok(!events.some(e => e.type === 'error')); assert.ok(Date.now() - started > 1000);
            assert.equal(fs.readFileSync(path.join(dir, 'continuous-result.txt'), 'utf8'), Array.from({ length: 14 }, (_, i) => 'part-' + (i + 1) + '\n').join(''));
            const calls = fs.readFileSync(log, 'utf8').trim().split('\n').map(JSON.parse).filter(x => x.text === 'continuous-project' && x.event === 'start'); assert.equal(calls.length, 15);
            const split = await req('/api/chat', { root: dir, allowWrite: true, messages: [{ role: 'user', content: 'split-write-project' }] }, token);
            const splitEvents = (await split.text()).trim().split('\n').map(JSON.parse);
            assert.ok(splitEvents.some(e => e.type === 'done' && e.reply === 'แบ่งเขียนไฟล์สำเร็จ'));
            assert.ok(splitEvents.some(e => e.type === 'step' && e.text.includes('เนื้อหายาวเกิน')));
            assert.equal(fs.readFileSync(path.join(dir, 'split-result.txt'), 'utf8'), 'first\nsecond\n');
            continue;
          }
          const r = await req('/api/llm', { messages: [{ role: 'user', content: 'budget-check '.repeat(250) }] }, token); assert.equal(r.status, scenario.status);
          const body = await r.json();
          if (scenario.status === 403) {
            assert.equal(body.code, scenario.code); assert.equal(fs.readFileSync(log, 'utf8'), before);
            if (scenario.code === 'GLOBAL_DAILY_TOKEN_LIMIT') {
              const stream = await ask('global-cap-stream');
              const error = stream.text.trim().split('\n').map(JSON.parse).find(x => x.type === 'error');
              assert.equal(error.code, scenario.code); assert.equal(fs.readFileSync(log, 'utf8'), before);
            }
          } else {
            assert.notEqual(fs.readFileSync(log, 'utf8'), before);
            if (scenario.globalUnlimited) {
              const stream = await ask('unlimited-global-stream');
              const events = stream.text.trim().split('\n').map(JSON.parse);
              assert.ok(events.some(x => x.type === 'done')); assert.ok(!events.some(x => x.type === 'error'));
              const current = await (await req('/api/auth/me', undefined, token)).json(); assert.ok(current.used > users[0].used);
            }
          }
        } finally { next.kill('SIGTERM'); if (next.exitCode === null) await once(next, 'exit'); }
      }
    });
  } finally { if (child.exitCode === null && child.signalCode === null) { child.kill('SIGTERM'); await once(child, 'exit'); } fs.rmSync(dir, { recursive: true, force: true }); }
});
