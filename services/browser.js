// The server only relays browser commands/results. Chromium runs in the desktop app.
import crypto from 'node:crypto';
import {createRequire} from 'node:module';
const {TOOL}=createRequire(import.meta.url)('../companion/browser-tools.js');
export const BROWSER_TOOL=TOOL;
export function requestClientBrowser(run,action){
 if(!run.clientBrowser||!run.onBrowserRequest)throw Error('Browser requires the LAPAI desktop app');
 run.signal.throwIfAborted();run.browserRequests??=new Map();const id=crypto.randomUUID();
 return new Promise((resolve,reject)=>{let timer;const cleanup=()=>{clearTimeout(timer);run.signal.removeEventListener('abort',abort);run.browserRequests.delete(id);};const abort=()=>{cleanup();reject(Error('Browser request cancelled'));};run.browserRequests.set(id,{resolve:result=>{cleanup();resolve(result);},reject:error=>{cleanup();reject(error);}});run.signal.addEventListener('abort',abort,{once:true});timer=setTimeout(()=>{cleanup();reject(Error('Client browser timed out; keep the desktop app open'));},45000);try{run.onBrowserRequest({id,action});}catch(e){cleanup();reject(e);}});
}
export function respondClientBrowser(run,id,result,error){const pending=run.browserRequests?.get(id);if(!pending)return false;if(error)pending.reject(Error(String(error).slice(0,500)));else pending.resolve(result);return true;}
export function closeClientBrowser(run){for(const request of [...run.browserRequests?.values()||[]])request.reject(Error('Chat finished or disconnected'));}
