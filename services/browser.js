import fs from 'node:fs/promises';
import path from 'node:path';
import crypto from 'node:crypto';
import dns from 'node:dns/promises';
import net from 'node:net';
import {createRequire} from 'node:module';
const require=createRequire(import.meta.url);
const {TOOL,validateURL,inspectDOM,createBrowserController}=require('../companion/browser-tools.js');
export const BROWSER_TOOL=TOOL;
function privateIP(ip){if(net.isIPv4(ip)){const [a,b]=ip.split('.').map(Number);return a===0||a===10||a===127||a===169&&b===254||a===172&&b>=16&&b<=31||a===192&&b===168||a>=224||a===100&&b>=64&&b<=127;}return ip==='::'||ip==='::1'||/^f[cd]|^fe[89ab]/i.test(ip)||ip.toLowerCase().startsWith('::ffff:');}
export async function checkBrowserURL(input){const u=validateURL(input),host=u.hostname.replace(/^\[|\]$/g,'');if(['127.0.0.1','localhost','::1'].includes(host)){const port=Number(u.port|| (u.protocol==='https:'?443:80));if(port<3000||port>9999||port===4040)throw Error('Local UI tests must use ports 3000–9999, excluding the AI service');return;}
 const addresses=await dns.lookup(host,{all:true});if(!addresses.length||addresses.some(x=>privateIP(x.address)))throw Error('Private network destinations are blocked');}
export function createServerBrowser(root){
 let browser=null;const base=path.resolve(root);let starting;
 async function launch(){if(browser?.isConnected())return browser;if(starting)return starting;starting=(async()=>{process.env.PLAYWRIGHT_BROWSERS_PATH=process.env.LAPAI_BROWSER_PATH||path.join(base,'browsers');const {chromium}=await import('playwright-core');const lib=path.join(base,'browser-libs/usr/lib/x86_64-linux-gnu');browser=await chromium.launch({headless:true,chromiumSandbox:true,timeout:20000,args:['--disable-dev-shm-usage','--renderer-process-limit=2'],env:{...process.env,LD_LIBRARY_PATH:lib+(process.env.LD_LIBRARY_PATH?':'+process.env.LD_LIBRARY_PATH:'')}});return browser;})().finally(()=>{starting=null;});return starting;}
 const service=createBrowserController({maxPages:1,createPage:async()=>{const b=await launch(),context=await b.newContext({viewport:{width:1280,height:800},acceptDownloads:false,serviceWorkers:'block'}),page=await context.newPage(),errors=[];
 await context.route('**/*',async route=>{try{const url=route.request().url();if(!url.startsWith('data:')&&!url.startsWith('blob:'))await checkBrowserURL(url);await route.continue();}catch{await route.abort();}});
 await context.routeWebSocket('**/*',async ws=>{try{await checkBrowserURL(ws.url().replace(/^ws/,'http'));ws.connectToServer();}catch{ws.close();}});
 page.on('pageerror',e=>{errors.push(String(e.message).slice(0,300));if(errors.length>20)errors.shift();});page.on('console',m=>{if(m.type()==='error'){errors.push(m.text().slice(0,300));if(errors.length>20)errors.shift();}});page.on('popup',p=>p.close());page.setDefaultTimeout(5000);
 return {errors,goto:async url=>{await checkBrowserURL(url);await page.goto(url,{waitUntil:'domcontentloaded',timeout:15000});},inspect:()=>page.evaluate(inspectDOM),resize:(width,height)=>page.setViewportSize({width,height}),click:s=>page.locator(s).click(),fill:(s,t)=>page.locator(s).fill(t),screenshot:()=>page.screenshot({type:'png',timeout:10000}),close:async()=>{await context.close();await b.close();if(browser===b)browser=null;}};
 },saveScreenshot:async(_id,buffer)=>{const name=crypto.randomBytes(8).toString('hex')+'-ui-test.png';await fs.mkdir(path.join(base,'userfiles'),{recursive:true});await fs.writeFile(path.join(base,'userfiles',name),buffer,{mode:0o600});return {screenshot:'/userfiles/'+name};}});
 return {...service,async run(id,args){if(args.action==='open')await checkBrowserURL(args.url);return service.run(id,args);}};
}
