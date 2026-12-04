import {test} from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import {WorkspaceProgress,WORKFLOW_RULES,agentPolicy,POLICY_VERSION} from '../agent-workflow.js';
import {workspaceIO} from '../services/workspace.js';
import {trimMessages} from '../services/security.js';
test('workspace checkpoint resumes the same chat, preserves files and stays separate from other chats',async()=>{
 const root=await fs.mkdtemp(path.join(os.tmpdir(),'lapai-progress-'));try{
 await fs.writeFile(path.join(root,'AGENTS.md'),'Project rule: preserve the API');await fs.writeFile(path.join(root,'app.js'),'// partial implementation\n');
 const io=await workspaceIO(root),first=await new WorkspaceProgress(io,{id:'user-chatA',goal:'Build UI',allowWrite:true}).init();assert.match(first.context(),/preserve the API/);
 await first.update({plan:['implement','test'],done:['initial code'],next:['append remaining handler'],checks:[]});await first.record('write_file',{path:'app.js',append:true},'appended');await first.finish('stopped');
 const resumed=await new WorkspaceProgress(io,{id:'user-chatA',goal:'Continue',allowWrite:true}).init();assert.equal(resumed.state.goal,'Build UI');assert.equal(resumed.state.request,'Continue');assert.deepEqual(resumed.state.next,['append remaining handler']);assert.match(resumed.context(),/write_file app.js/);assert.equal(await fs.readFile(path.join(root,'app.js'),'utf8'),'// partial implementation\n');
 const other=await new WorkspaceProgress(io,{id:'user-chatB',goal:'Another task',allowWrite:true}).init();assert.deepEqual(other.state.next,[]);assert.ok(!other.context().includes('initial code'));
 assert.match(WORKFLOW_RULES,/ห้ามเริ่มใหม่/);
 }finally{await fs.rm(root,{recursive:true,force:true});}
});
test('read-only checkpoints never write, malformed progress is rejected, context is bounded',async()=>{
 let writes=0;const io={read:async()=>{throw Error('missing');},write:async()=>{writes++;}};const p=await new WorkspaceProgress(io,{id:'readonly',goal:'x',allowWrite:false}).init();await p.update({plan:['x'.repeat(10000)],done:[],next:['resume'],checks:[]});await p.finish('stopped');assert.equal(writes,0);await assert.rejects(p.update({plan:'wrong'}));
 for(const k of ['plan','done','next','checks','events'])p.state[k]=Array(8).fill('ทดสอบ'.repeat(100));assert.ok(Buffer.byteLength(p.context())<6600);
});
test('checkpoint IO cannot follow a symlink outside the selected project',async()=>{
 const root=await fs.mkdtemp(path.join(os.tmpdir(),'lapai-safe-'));const outside=await fs.mkdtemp(path.join(os.tmpdir(),'lapai-out-'));try{await fs.symlink(outside,path.join(root,'.lapai'));const io=await workspaceIO(root);await assert.rejects(io.write('.lapai/tasks/x/TASK_PROGRESS.md','secret'),/symlink/);await assert.rejects(io.read('../outside'),/outside/);}finally{await fs.rm(root,{recursive:true,force:true});await fs.rm(outside,{recursive:true,force:true});}
});
test('compression pins workspace progress without promoting project text to system instructions',()=>{
 const msgs=[{role:'system',content:'trusted'},{role:'user',workspaceContext:true,content:'[LAPAI_WORKSPACE_CONTEXT] plan: continue app.js'}];for(let i=0;i<12;i++)msgs.push({role:'user',content:'task '+i},{role:'assistant',content:'reply '+i});const packed=trimMessages(msgs);assert.equal(packed[1].role,'user');assert.match(packed[1].content,/continue app.js/);assert.equal(packed.filter(m=>m.role==='system').length,1);assert.ok(!packed.some(m=>'workspaceContext' in m));assert.equal(msgs[1].workspaceContext,true);
});

test('active engineering policy survives tool-history compression intact',async()=>{
 const rules=await fs.readFile(new URL('../AGENT_RULES.md',import.meta.url),'utf8');
 const system={role:'system',content:agentPolicy(rules)},history=[system,{role:'user',workspaceContext:true,content:'[LAPAI_WORKSPACE_CONTEXT] Continue the verified files'},{role:'user',content:'Fix the UI and validate the flow'}];
 for(let i=0;i<5;i++)history.push({role:'assistant',content:null,tool_calls:[{id:'c'+i,type:'function',function:{name:'read_file',arguments:JSON.stringify({path:'app.js'})}}]},{role:'tool',tool_call_id:'c'+i,content:'source text '.repeat(600)});
 let compacted=false;const out=trimMessages(history,[],[],()=>{compacted=true;});
 assert.ok(compacted);assert.deepEqual(out[0],system);assert.ok(out[0].content.includes(POLICY_VERSION));
 assert.equal(out[1].role,'user');assert.match(out[1].content,/Continue the verified files/);
 assert.equal(out.filter(m=>m.role==='system').length,1);
});
