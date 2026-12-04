// Managed development servers run on the client, independently of short shell calls.
const {spawn,execFile}=require('node:child_process');
function createPreviews({safe,danger,getEnv}){
 const jobs=new Map();
 function stop(id){const job=jobs.get(id);if(!job)return {stopped:false};clearTimeout(job.timer);jobs.delete(id);if(job.running){if(process.platform==='win32')execFile('taskkill',['/pid',String(job.child.pid),'/T','/F'],{windowsHide:true},()=>{});else try{process.kill(-job.child.pid,'SIGTERM');}catch{job.child.kill('SIGTERM');}}return {stopped:true,url:job.url};}
 async function status(id){const job=jobs.get(id);if(!job)return {running:false,ready:false};let ready=false;if(job.running)try{const r=await fetch(job.url,{signal:AbortSignal.timeout(1000),redirect:'manual'});ready=r.status<500;await r.body?.cancel();}catch{}return {running:job.running,ready,url:job.url,command:job.command,log:job.log.slice(-5000),expiresAt:job.expiresAt};}
 async function run(root,id,action,args={}){
  const cwd=await safe(root);if(typeof id!=='string'||!/^[\w-]{1,100}$/.test(id))throw Error('Invalid preview session');const key=cwd+'\0'+id;
  if(action==='stop_preview')return stop(key);if(action==='preview_status')return status(key);if(action!=='start_preview')throw Error('Unknown preview action');
  const command=String(args.command||'');if(!command||command.length>2000||danger.test(command)||command.trim().endsWith('&'))throw Error('Preview command is empty or dangerous');const url=new URL(args.url);if(!['http:','https:'].includes(url.protocol)||!['localhost','127.0.0.1','[::1]'].includes(url.hostname)||url.username||url.password)throw Error('Preview URL must point to localhost on the client');
  const previous=stop(key);if(previous.stopped)await new Promise(r=>setTimeout(r,300));let occupied=false;try{const r=await fetch(url,{signal:AbortSignal.timeout(500),redirect:'manual'});occupied=true;await r.body?.cancel();}catch{}if(occupied)throw Error('Preview URL already responds; inspect the existing app before starting another server');for(const [k,j] of jobs)if(!j.running)stop(k);if(jobs.size>=2)throw Error('Two preview servers are already running');
  const child=spawn(command,{cwd,shell:true,detached:process.platform!=='win32',windowsHide:true,stdio:['ignore','pipe','pipe'],env:{...await getEnv(),BROWSER:'none'}}),expiresAt=Date.now()+20*60000;
  const job={child,running:true,url:url.href,command,log:'',expiresAt};jobs.set(key,job);const log=d=>{job.log=(job.log+d.toString()).slice(-8000);};child.stdout.on('data',log);child.stderr.on('data',log);child.on('error',e=>{job.running=false;log(e.message);});child.on('exit',code=>{job.running=false;log('\n[exit '+code+']');});job.timer=setTimeout(()=>stop(key),20*60000);job.timer.unref();
  for(let attempt=0;attempt<20;attempt++){const state=await status(key);if(state.ready||!state.running)return state;await new Promise(r=>setTimeout(r,250));}return status(key);
 }
 return {run,stopAll:()=>{for(const key of [...jobs.keys()])stop(key);}};
}
module.exports={createPreviews};
