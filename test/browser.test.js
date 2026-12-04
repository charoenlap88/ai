import {test} from 'node:test';
import assert from 'node:assert/strict';
import {createRequire} from 'node:module';
import {requestClientBrowser,respondClientBrowser,closeClientBrowser} from '../services/browser.js';
const {createBrowserController,validateURL}=createRequire(import.meta.url)('../companion/browser-tools.js');
test('client browser rejects file and cloud metadata URLs',()=>{
 for(const url of ['file:///etc/passwd','javascript:alert(1)','https://user:pass@example.com','http://169.254.169.254/latest/meta-data','http://metadata.google.internal'])assert.throws(()=>validateURL(url));
 assert.equal(validateURL('http://localhost:3000').hostname,'localhost');
});
test('server only relays browser commands to a client and cancels pending work on disconnect',async()=>{
 const controller=new AbortController(),events=[],run={clientBrowser:true,signal:controller.signal,onBrowserRequest:e=>events.push(e)};
 const result=requestClientBrowser(run,{action:'open',url:'http://localhost:3000'});assert.equal(events[0].action.action,'open');assert.equal(respondClientBrowser(run,'wrong',{},null),false);assert.equal(respondClientBrowser(run,events[0].id,{title:'client UI'},null),true);assert.deepEqual(await result,{title:'client UI'});assert.equal(run.browserRequests.size,0);
 const next=requestClientBrowser(run,{action:'screenshot'});controller.abort();await assert.rejects(next,/cancelled/);assert.equal(run.browserRequests.size,0);assert.throws(()=>requestClientBrowser({clientBrowser:false,signal:new AbortController().signal},{action:'open'}),/desktop app/);closeClientBrowser(run);
});
test('browser ownership, one-page cap, actions, screenshots and closing are isolated',async()=>{
 const events=[];let closed=0;const controller=createBrowserController({createPage:async()=>({errors:['test console'],goto:async url=>events.push(url),inspect:async()=>({title:'fixture',horizontalOverflow:false}),fill:async(s,t)=>events.push([s,t]),click:async s=>events.push(s),resize:async(w,h)=>events.push([w,h]),screenshot:async()=>Buffer.from('image'),close:async()=>{closed++;}}),saveScreenshot:async(id,b)=>({id,bytes:b.length})});
 try{assert.equal((await controller.run('A',{action:'open',url:'http://localhost:3000'})).title,'fixture');await assert.rejects(controller.run('B',{action:'inspect'}),/Open/);await assert.rejects(controller.run('B',{action:'open',url:'http://localhost:3000'}),/busy/);await controller.run('B',{action:'close'});assert.equal(closed,0);await controller.run('A',{action:'fill',selector:'#name',text:'hello'});await controller.run('A',{action:'resize',width:390,height:844});await assert.rejects(controller.run('A',{action:'resize',width:99999,height:844}));assert.equal((await controller.run('A',{action:'screenshot'})).bytes,5);assert.deepEqual(events[1],['#name','hello']);await controller.close('A');assert.equal(closed,1);}finally{await controller.closeAll();}
});
