import {test} from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';
import os from 'node:os';
import net from 'node:net';
import {createRequire} from 'node:module';
const require=createRequire(import.meta.url),{buildEnvironment,runtimeInfo,createRuntimeEnvironment}=require('../companion/runtime-env.js'),{createLocalTools}=require('../companion/local-tools.js');
test('client finds Node/npm outside the inherited GUI PATH and runs project commands',async()=>{
 const root=await fs.mkdtemp(path.join(os.tmpdir(),'lapai-runtime-'));const bin=path.join(root,'toolchain');await fs.mkdir(bin);await fs.symlink(process.execPath,path.join(bin,'node'));await fs.writeFile(path.join(bin,'npm'),'#!/bin/sh\nprintf "10.9.2\\n"\n',{mode:0o755});
 const env=await buildEnvironment({baseEnv:{...process.env,PATH:''},home:root,login:'',extraDirs:[bin]}),local=createLocalTools({getEnv:async()=>env});
 try{await local.selectRoot(root);const info=await local.runtimeInfo(root);assert.equal(info.node.path,path.join(bin,'node'));assert.equal(info.node.version,process.version);assert.equal(info.npm.version,'10.9.2');assert.equal(info.project.nodeModules,false);assert.equal(info.source,'client');assert.equal('env' in info,false);assert.equal('PATH' in info,false);assert.match(await local.runCommand(root,'node -e "console.log(123456)"'),/123456/);assert.match(await local.runCommand(root,'npm --version'),/10.9.2/);
 const socket=net.createServer();await new Promise(r=>socket.listen(0,'127.0.0.1',r));const port=socket.address().port;await new Promise(r=>socket.close(r));const url='http://127.0.0.1:'+port,command='node -e \'require("node:http").createServer((q,s)=>s.end("PATH preview OK")).listen('+port+',"127.0.0.1")\'';assert.equal((await local.preview(root,'path-preview','start_preview',{command,url})).ready,true);assert.equal(await (await fetch(url)).text(),'PATH preview OK');
 }finally{local.cancelCommand();local.stopPreviews();await fs.rm(root,{recursive:true,force:true});}
});
test('login shell selection precedes fallback paths and version-manager directories are discovered',async()=>{
 const root=await fs.mkdtemp(path.join(os.tmpdir(),'lapai-nvm-'));try{for(const v of ['v20.19.0','v22.15.0'])await fs.mkdir(path.join(root,'.nvm/versions/node',v,'bin'),{recursive:true});const preferred=path.join(root,'.nvm/versions/node/v20.19.0/bin');const env=await buildEnvironment({baseEnv:{PATH:'/usr/bin:/bin'},home:root,login:preferred});assert.equal(env.PATH.split(path.delimiter)[0],preferred);assert.ok(env.PATH.includes('v22.15.0'));let calls=0;const getEnv=createRuntimeEnvironment({baseEnv:{PATH:'/usr/bin'},home:root,readLogin:async()=>{calls++;return preferred;}});await Promise.all([getEnv(),getEnv()]);assert.equal(calls,1);await getEnv(true);assert.equal(calls,2);}finally{await fs.rm(root,{recursive:true,force:true});}
});
test('Stop during environment preparation never launches the command afterwards',async()=>{
 const root=await fs.mkdtemp(path.join(os.tmpdir(),'lapai-stop-env-'));let release;const local=createLocalTools({getEnv:()=>new Promise(r=>{release=r;})});try{await local.selectRoot(root);const command=local.runCommand(root,'node -e "console.log(999)"');while(!release)await new Promise(r=>setTimeout(r,5));assert.equal(local.cancelCommand(),true);release(process.env);assert.match(await command,/หยุดก่อนเริ่ม/);}finally{local.cancelCommand();await fs.rm(root,{recursive:true,force:true});}
});
