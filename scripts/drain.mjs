// Called by CI after copying prebuilt files, before restarting. Never prints credentials.
import fs from 'node:fs';
import path from 'node:path';
import {execFileSync} from 'node:child_process';
const root=process.cwd(),resume=process.argv.includes('--resume');
async function gate(method='GET'){
 try{const key=fs.readFileSync(path.join(root,'.deploy-token'),'utf8').trim();const r=await fetch('http://127.0.0.1:4040/api/internal/deploy',{method,headers:{authorization:'Bearer '+key,'content-type':'application/json'},...(method==='POST'?{body:JSON.stringify({drain:!resume})}:{}),signal:AbortSignal.timeout(3000)});if(r.status===404)return null;if(!r.ok)throw Error('Deployment gate HTTP '+r.status);return await r.json();}catch(e){if(e.code==='ENOENT')return null;throw e;}
}
let state=await gate('POST');if(resume)process.exit(0);
if(state){for(let i=0;i<600;i++){state=await gate();if(state?.active===0){console.log('Deployment gate: all AI requests completed');process.exit(0);}await new Promise(r=>setTimeout(r,1000));}throw Error('AI work is still active; deployment must not interrupt it');}
// First upgrade from a version without a gate: require no outstanding provider calls
// and a five-second quiet period in the audit since the current process booted.
let boot=Date.now()-600000;try{const app=JSON.parse(execFileSync('pm2',['jlist'],{encoding:'utf8'})).find(a=>a.name==='ai-agent');boot=app.pm2_env.pm_uptime;}catch{}
let quiet=0,last='';for(let i=0;i<600;i++){
 const pending=new Set();let fingerprint='';const folder=path.join(root,'logs');
 for(const name of (fs.existsSync(folder)?fs.readdirSync(folder):[]).filter(n=>n.startsWith('deepseek-')).sort().slice(-2))for(const line of fs.readFileSync(path.join(folder,name),'utf8').split('\n')){let row;try{row=JSON.parse(line);}catch{continue;}if(Date.parse(row.at)<boot)continue;if(row.event==='request'){pending.add(row.callId);fingerprint=row.callId;}else if(row.event==='result')pending.delete(row.callId);}
 if(!pending.size&&fingerprint===last)quiet++;else quiet=0;last=fingerprint;
 if(quiet>=5){console.log('Bootstrap deployment gate: no active provider calls, quiet for five seconds');process.exit(0);}await new Promise(r=>setTimeout(r,1000));
}throw Error('Active provider work prevented safe restart');
