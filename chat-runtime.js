// Each session owns its request, transcript, workspace, steering and pending messages.
let localCommandTail=Promise.resolve();
function restoreDraft(id){const d=sessionDrafts.get(id);$('inp').value=d?.text||'';attached=d?.attached||null;$('attachBar').style.display=attached?'block':'none';if(attached){$('attachBar').textContent='📎 '+attached.name;const remove=document.createElement('button');remove.className='icon-btn';remove.textContent='×';remove.ariaLabel='นำไฟล์แนบออก';remove.onclick=clearAttach;$('attachBar').append(remove);}resizeComposer();}
function currentRun(){return sessionRuns.get(currentId);}
function visibleRun(run){return currentId===run.id;}
function runStep(run,text){run.steps.push(String(text));run.thinking.textContent=run.steps.slice(-10).join('\n');if(visibleRun(run)){$('chat').append(run.thinking);run.thinking.scrollTop=1e9;if(nearBottom())$('chat').scrollTop=1e9;}}
function showRun(run){if(!visibleRun(run))return;history=run.messages;thoughts=run.thoughts;$('allowWrite').checked=run.allowWrite;$('allowShell').checked=run.allowShell;renderHistory();if(run.streamEl)$('chat').append(run.streamEl);for(const p of run.previews||[])$('chat').append(p);if(run.active||run.error)$('chat').append(run.thinking);setSending(run.active);}
function refreshRun(run){if(visibleRun(run))setSending(run.active);else renderSessions();}
function renderMessageQueue(){
  const panel=$('messageQueue');if(!panel)return;panel.replaceChildren();const run=currentRun();
  panel.hidden=!run||(!run.queue.length&&!run.steering.length&&!run.error);if(panel.hidden)return;
  const head=document.createElement('div');head.className='queue-heading';head.textContent=run.active?'ข้อความระหว่างทำงาน':run.error?'งานหยุด · ความคืบหน้ายังอยู่':'คิวหยุดชั่วคราว';
  if(!run.active&&(run.queue.length||run.error)){const b=document.createElement('button');b.className='btn';b.textContent=run.queue.length?'ทำคิวต่อ':'ทำงานต่อจากจุดเดิม';b.onclick=()=>{if(!run.queue.length)run.queue.push({id:crypto.randomUUID(),text:'ทำต่อจากไฟล์จริงและความคืบหน้าที่บันทึกไว้ ตรวจส่วนที่เสร็จแล้ว ห้ามเริ่มเขียนทับ ทำส่วนที่เหลือและตรวจงานจนจบ',display:'ทำต่อจากจุดเดิม'});processSessionRun(run);};head.append(b);}panel.append(head);
  for(const [kind,items] of [['queue',run.queue],['steer',run.steering]])for(const item of items){
    const row=document.createElement('div');row.className='queue-item';const label=document.createElement('small');label.textContent=kind==='queue'?'รอทำต่อ':item.sending?'กำลังส่งคำแก้ไข':'รอ AI รับคำแก้ไข';const text=document.createElement('span');text.textContent=item.display||item.text;row.append(label,text);
    if(kind==='queue'){const b=document.createElement('button');b.className='icon-btn';b.textContent='×';b.ariaLabel='นำข้อความออกจากคิว';b.onclick=()=>{run.queue=run.queue.filter(x=>x.id!==item.id);renderMessageQueue();};row.append(b);}panel.append(row);
  }
}
function takeMessage(){const text=$('inp').value.trim();if(!text&&!attached)return null;const a=attached;const item={id:crypto.randomUUID(),text:a?'[ไฟล์แนบ: '+a.name+']\n'+a.text+'\n\n'+(text||'ช่วยอ่านไฟล์นี้'):text,display:a?(text?text+'\n':'')+'📎 '+a.name:text};$('inp').value='';clearAttach();resizeComposer();sessionDrafts.delete(currentId);return item;}
async function saveRun(run){await api('/api/sessions',{id:run.id,title:run.meta.title,messages:run.messages,thoughts:run.thoughts,...run.prefs,category:run.meta.category});await loadSessions();}
async function submitChatMessage(){
  await composerReady;const epoch=chatEpoch;let run=currentRun();
  if(!run?.active&&workspaceMode==='local'){if(!await ensureDesktopFolder()||epoch!==chatEpoch)return;}
  if(run&&run.queue.length+run.steering.length>=20){toast('คิวเต็ม 20 ข้อความ กรุณารอให้ AI รับข้อความก่อน');return;}
  const item=takeMessage();if(!item)return;
  if(run?.active){
    if($('messageMode').value==='steer'){
      if(item.text.length>8000){run.queue.push(item);renderMessageQueue();toast('ข้อความยาวเกิน 8000 ตัวอักษร จัดเข้าคิวทำต่อให้แล้ว');return;}
      run.steering.push(item);if(run.prefs.workspaceMode==='local')run.roundController?.abort();else flushCloudSteering(run);
    }else run.queue.push(item);
    renderMessageQueue();return;
  }
  if(!run){
    const id=currentId||('s'+crypto.randomUUID());currentId=id;
    const meta=_sessions.find(s=>s.id===id)||{id,title:item.display.slice(0,80),mine:true,canEdit:true,category:chatFilter.startsWith('category:')?chatFilter.slice(9):'',pinned:false};
    if(!_sessions.some(s=>s.id===id))_sessions.unshift(meta);
    run={id,meta,prefs:{...composerPreferences()},allowWrite:$('allowWrite').checked,allowShell:$('allowShell').checked,agentId:currentAgent?.id,messages:history.map(m=>({...m})),thoughts:{...thoughts},queue:[],steering:[],steps:[],active:false,error:false,thinking:document.createElement('div'),controller:new AbortController()};
    run.thinking.className='msg acts';sessionRuns.set(id,run);
  }
  run.queue.push(item);processSessionRun(run);
}
function waitForRun(run,ms){return new Promise((resolve,reject)=>{const abort=()=>{clearTimeout(timer);reject(run.controller.signal.reason);};const timer=setTimeout(()=>{run.controller.signal.removeEventListener('abort',abort);resolve();},ms);run.controller.signal.addEventListener('abort',abort,{once:true});if(run.controller.signal.aborted)abort();});}
function stopSessionRun(){const run=currentRun();if(!run?.active)return;run.stopped=true;run.controller.abort();window.desktop?.browser?.('',run.id,{action:'close'}).catch(()=>{});if(run.commandActive)window.desktop?.cancelCommand?.().catch(()=>{});stopSpeak();}
function runModelHistory(run){const starts=run.messages.map((m,i)=>m.role==='user'&&!m.workspaceContext?i:-1).filter(i=>i>=0),start=starts[Math.max(0,starts.length-8)]||0;return [...run.messages.slice(0,start).filter(m=>m.role==='system').slice(-1),...run.messages.filter(m=>m.workspaceContext),...run.messages.slice(start).filter(m=>!m.workspaceContext)].map(({steerId,...message})=>message);}
async function modelRequestHistory(run,tools,contextLimits){
  const {compactMessages}=await import('/request-context.js');
  return compactMessages(runModelHistory(run),tools,[],()=>runStep(run,'ย่อประวัติเครื่องมือก่อนส่ง · ไฟล์และประวัติแชตเดิมอยู่ครบ'),contextLimits);
}
function appliedSteering(run,item){if(run.messages.some(m=>m.steerId===item.id))return;run.messages.push({role:'user',content:item.text,steerId:item.id});run.steering=run.steering.filter(x=>x.id!==item.id);run.streamEl=null;runStep(run,'รับคำแก้ไขแล้ว: '+item.text);if(visibleRun(run))showRun(run);}
function flushCloudSteering(run){
  if(!run.serverRunId)return Promise.resolve();if(run.flushPromise)return run.flushPromise;
  run.flushPromise=(async()=>{for(const item of run.steering.filter(x=>!x.sending&&!x.sent)){
    item.sending=true;if(visibleRun(run))renderMessageQueue();
    try{const r=await fetch('/api/runs/'+run.serverRunId+'/steer',{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify({id:item.id,text:item.text}),signal:AbortSignal.any([run.controller.signal,AbortSignal.timeout(15000)])});if(!r.ok)throw Error((await readApiResponse(r)).error||'ส่งคำแก้ไขไม่สำเร็จ');item.sent=true;}
    catch(e){run.steering=run.steering.filter(x=>x.id!==item.id);if(!run.queue.some(x=>x.id===item.id)&&!run.messages.some(m=>m.steerId===item.id))run.queue.push(item);if(visibleRun(run))toast('เก็บคำแก้ไขไว้ในคิวทำต่อแล้ว: '+e.message);}
    finally{item.sending=false;if(visibleRun(run))renderMessageQueue();}
  }})().finally(()=>{run.flushPromise=null;if(run.active&&run.steering.some(x=>!x.sent&&!x.sending))flushCloudSteering(run);});return run.flushPromise;
}

async function cloudSessionTurn(run){
  let result=null;run.serverRunId=null;
  let response;for(;;){response=await fetch('/api/chat',{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify({...run.prefs,sessionId:run.id,clientBrowser:!!window.desktop?.browser,messages:await modelRequestHistory(run),allowWrite:run.allowWrite,allowShell:run.allowShell,agentId:run.agentId}),signal:run.controller.signal});if(response.status!==429){if(response.status!==503)break;const update=await readApiResponse(response);if(update.code!=='SERVER_UPDATING')throw Error(update.error||'ระบบไม่พร้อม');}runStep(run,'รอคิวงานบนเซิร์ฟเวอร์…');await waitForRun(run,500);}
  if(!response.ok)throw Error((await readApiResponse(response)).error||'ส่งข้อความไม่สำเร็จ');
  const reader=response.body.getReader(),decoder=new TextDecoder();let buffer='';
  for(;;){const {value,done}=await reader.read();if(done)break;buffer+=decoder.decode(value,{stream:true});let end;
    while((end=buffer.indexOf('\n'))>=0){const line=buffer.slice(0,end).trim();buffer=buffer.slice(end+1);if(!line)continue;let event;try{event=JSON.parse(line);}catch{continue;}
      if(event.type==='start'){run.serverRunId=event.runId;flushCloudSteering(run);}
      else if(event.type==='browser-request')handleClientBrowserRequest(run,event).catch(()=>{});
      else if(event.type==='steering-applied')appliedSteering(run,event);
      else if(event.type==='step'||event.type==='notify')runStep(run,event.text);
      else if(event.type==='delta'){
        if(event.text===null){run.streamEl?.remove();run.streamEl=null;}
        else{if(!run.streamEl){run.streamEl=document.createElement('div');run.streamEl.className='msg bot';}run.streamEl.append(document.createTextNode(event.text));if(visibleRun(run)){$('chat').append(run.streamEl,run.thinking);if(nearBottom())$('chat').scrollTop=1e9;}}
      }else if(event.type==='error'){if(event.used!=null&&me){me.used=event.used;renderUser();}throw Error(event.error);}
      else if(event.type==='done')result=event;
    }
  }
  await flushCloudSteering(run);
  if(!result)throw Error('การเชื่อมต่อจบก่อนงานเสร็จ กรุณาส่งข้อความให้ทำต่อ');
  if(result.used!=null&&me){me.used=result.used;renderUser();}
  run.messages.push({...result.assistantMessage,role:'assistant',content:result.reply});
  run.thoughts[run.messages.length-1]=run.steps.filter(s=>!/^กำลังคิด/.test(s));
}
async function runLocalCommand(run,action){const previous=localCommandTail;let release;localCommandTail=new Promise(r=>{release=r;});await previous;try{run.controller.signal.throwIfAborted();run.commandActive=true;return await action();}finally{run.commandActive=false;release();}}
function settlePendingTools(run){const last=run.messages.findLastIndex(m=>m.role==='assistant'&&m.tool_calls?.length);if(last<0)return;const returned=new Set(run.messages.slice(last+1).filter(m=>m.role==='tool').map(m=>m.tool_call_id));for(const tc of run.messages[last].tool_calls)if(!returned.has(tc.id))run.messages.push({role:'tool',tool_call_id:tc.id,content:'ยังไม่ได้ทำคำสั่งนี้ เพราะงานถูกหยุดหรือมีคำแก้ไข'});}
async function localSessionTurn(run){
  const workflow=await import('/agent-workflow.js');const policy=await api('/api/agent-policy');
  run.progress=await new workflow.WorkspaceProgress({read:p=>window.desktop.readFile(run.prefs.root,p),write:(p,text)=>window.desktop.writeFile(run.prefs.root,p,text,false)},{id:me.id+'-'+run.id,goal:run.messages.findLast(m=>m.role==='user')?.content,allowWrite:run.allowWrite,onWarning:text=>runStep(run,text)}).init();
  if(window.desktop.runtimeInfo)try{const runtime=await window.desktop.runtimeInfo(run.prefs.root);run.progress.runtime=runtime;runStep(run,'ตรวจเครื่อง client: Node '+(runtime.node?.version||(runtime.node?.path?'พบไฟล์แต่เรียกไม่ได้':'หาไม่พบใน PATH ที่ตรวจ'))+' · npm '+(runtime.npm?.version||(runtime.npm?.path?'พบไฟล์แต่เรียกไม่ได้':'หาไม่พบใน PATH ที่ตรวจ')));}catch(e){runStep(run,'ตรวจ runtime ไม่สำเร็จ: '+e.message);}
  run.messages=run.messages.filter(m=>m.role!=='system'&&!m.workspaceContext);run.messages.unshift({role:'system',content:'คุณคือ LAPAI (DeepSeek) ตอบภาษาไทย ทำงานใน root='+run.prefs.root+'\n'+policy.rules});
  const workspaceContext={role:'user',content:run.progress.context(),workspaceContext:true};run.messages.splice(1,0,workspaceContext);
  const tools=[...localToolDefinitions,workflow.PROGRESS_TOOL];if(window.desktop.runtimeInfo)tools.push(workflow.RUNTIME_TOOL);if(window.desktop.preview)tools.push(...workflow.PREVIEW_TOOLS);if(window.desktop.browser){const catalog=await api('/api/browser-tool');tools.push(catalog.tool);}
  for(let round=1;;round++){
    run.controller.signal.throwIfAborted();for(const item of [...run.steering])appliedSteering(run,item);
    workspaceContext.content=run.progress.context();runStep(run,'กำลังคิด… รอบ '+round);run.roundController=new AbortController();let data;
    try{const r=await fetch('/api/llm',{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify({...run.prefs,sessionId:run.id,messages:await modelRequestHistory(run,tools,policy.contextLimits),tools}),signal:AbortSignal.any([run.controller.signal,run.roundController.signal])});data=await readApiResponse(r);if(r.status===429||(r.status===503&&data.code==='SERVER_UPDATING')){runStep(run,'รอคิวโมเดล…');await waitForRun(run,200);continue;}if(!r.ok||data.error)throw Error(data.error||'เรียก AI ไม่สำเร็จ');}
    catch(e){if(run.steering.length&&!run.controller.signal.aborted)continue;throw e;}
    finally{run.roundController=null;}
    if(data.used!=null&&me){me.used=data.used;renderUser();}
    if(data.contextCompacted)runStep(run,'ย่อบริบทเครื่องมือแล้ว · ไฟล์เดิมอยู่ครบ');
    const m=data.message;run.messages.push(m);
    if(!m.tool_calls?.length){if(run.steering.length)continue;run.thoughts[run.messages.length-1]=run.steps.slice();return;}
    for(const tc of m.tool_calls){
      if(run.controller.signal.aborted||run.steering.length){run.messages.push({role:'tool',tool_call_id:tc.id,content:'ยังไม่ได้ทำคำสั่งนี้ เพราะผู้ใช้หยุดหรือส่งคำแก้ไข'});continue;}
      let output,args;try{args=JSON.parse(tc.function.arguments||'{}');output=tc.function.name==='runtime_info'?await localRuntimeInfo(run):tc.function.name==='browser'?await localBrowserTool(run,args):tc.function.name==='update_progress'?await run.progress.update(args):await executeLocalTool(run,tc.function.name,args);await run.progress.record(tc.function.name,args,output);}
      catch(e){output='ERROR: '+e.message+' ถ้าอาร์กิวเมนต์ถูกตัด ครั้งนี้ยังไม่ทำงาน อ่านท้ายไฟล์จริงแล้วส่งเฉพาะส่วนที่ขาดครั้งละไม่เกิน 2500 ตัวอักษร ห้ามเริ่มทับส่วนที่สำเร็จ';}
      run.messages.push({role:'tool',tool_call_id:tc.id,content:String(output)});runStep(run,tc.function.name+' '+(args?.path||args?.command||''));
    }
  }
}
async function processSessionRun(run){
  if(run.active)return;if(visibleRun(run)){run.allowWrite=$('allowWrite').checked;run.allowShell=$('allowShell').checked;}run.active=true;if(visibleRun(run))$('messageMode').value='queue';run.error=false;run.stopped=false;run.controller=new AbortController();run.thinking.classList.add('working');refreshRun(run);
  try{
    while(run.queue.length){
      run.controller.signal.throwIfAborted();const item=run.queue.shift();run.steps=[];run.streamEl=null;run.messages.push({role:'user',content:item.text});runStep(run,'เริ่มทำงาน…');if(visibleRun(run))showRun(run);await saveRun(run);
      if(run.prefs.workspaceMode==='local')await localSessionTurn(run);else await cloudSessionTurn(run);
      run.streamEl=null;await saveRun(run);if(visibleRun(run)){showRun(run);if(voiceMode||readAloud)speak(run.messages.at(-1)?.content||'');}
      // An accepted correction racing with completion becomes the next message, never lost.
      for(const pending of run.steering.splice(0))if(!run.messages.some(m=>m.steerId===pending.id)&&!run.queue.some(x=>x.id===pending.id))run.queue.push(pending);
    }
  }catch(e){run.error=true;for(const item of run.steering.splice(0))run.queue.push(item);settlePendingTools(run);runStep(run,run.controller.signal.aborted?'⏹ หยุดแล้ว · ข้อความในคิวยังเก็บไว้':'❌ '+e.message);try{await saveRun(run);}catch{} }
  finally{
    if(window.desktop?.browser)await window.desktop.browser(run.prefs.root,run.id,{action:'close'}).catch(()=>{});
    if(run.progress)await run.progress.finish(run.error?'interrupted; check actual files':'response completed; see verification');
    run.active=false;run.serverRunId=null;run.thinking.classList.remove('working');
    if(!run.error&&!run.queue.length)sessionRuns.delete(run.id);
    if(visibleRun(run)){history=run.messages;thoughts=run.thoughts;showRun(run);}else renderSessions();
    if(!visibleRun(run)&&!run.error)toast('แชต “'+run.meta.title.slice(0,35)+'” ทำงานเสร็จแล้ว');
  }
}

function appendBrowserPreview(run,src){const preview=document.createElement('div');preview.className='msg bot';const img=document.createElement('img');img.src=src;img.alt='ภาพทดสอบ UI';img.style.maxWidth='100%';preview.append(img);run.previews=run.previews||[];run.previews.push(preview);if(run.previews.length>4)run.previews.shift().remove();if(visibleRun(run))$('chat').append(preview);}
async function localBrowserTool(run,args){const result=await window.desktop.browser(run.prefs.root,run.id,args);if(result.preview){appendBrowserPreview(run,result.preview);delete result.preview;}return JSON.stringify(result);}

async function handleClientBrowserRequest(run,event){let result,error;try{if(!window.desktop?.browser)throw Error('ต้องใช้แอป LAPAI เพื่อเปิด browser ในเครื่อง');result=JSON.parse(await localBrowserTool(run,event.action));}catch(e){error=e.message;}if(run.controller.signal.aborted)return;await fetch('/api/runs/'+run.serverRunId+'/browser-results',{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify({id:event.id,result,error}),signal:run.controller.signal});}

async function localRuntimeInfo(run){const runtime=await window.desktop.runtimeInfo(run.prefs.root);run.progress.runtime=runtime;return JSON.stringify(runtime);}
