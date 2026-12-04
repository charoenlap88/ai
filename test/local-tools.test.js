import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { createRequire } from 'node:module';
const require = createRequire(import.meta.url);
const { createLocalTools } = require('../companion/local-tools.js');

test('desktop local tools are asynchronous, scoped to chosen roots and cancellable', async () => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'ds-desktop-')); const local = createLocalTools();
  try {
    await assert.rejects(local.listDir(root), /เลือกโฟลเดอร์/);
    assert.equal(await local.hasFolder(root),false);await local.selectRoot(root);assert.equal(await local.hasFolder(root),true);
    await local.writeFile(root, 'note.txt', 'hello', false); await local.writeFile(root, 'note.txt', ' world', true);
    assert.equal(await local.readFile(root, 'note.txt'), 'hello world');
    await local.writeFile(root,'large.txt','a'.repeat(120000)+'TAIL_MARKER',false);assert.ok((await local.readFile(root,'large.txt',true)).endsWith('TAIL_MARKER'));
    await assert.rejects(local.readFile(root, '../escape'), /นอกโฟลเดอร์/);
    await fs.symlink(os.tmpdir(), path.join(root, 'outside'));
    await assert.rejects(local.readFile(root, 'outside/anything'), /symlink/);
    assert.match(await local.runCommand(root, 'sudo reboot'), /ปฏิเสธ/);
    const command = local.runCommand(root, 'node -e "setTimeout(()=>console.log(123),30000)"');
    // A renderer-side synchronous exec used to block even this short timer.
    await new Promise(r => setTimeout(r, 80));
    assert.equal(local.cancelCommand(), true); assert.match(await command, /ERROR/);
    assert.match(await local.runCommand(root, 'node -e "console.log(456)"'), /456/);
  } finally { local.cancelCommand(); await fs.rm(root, { recursive: true, force: true }); }
});

// A managed preview must outlive a shell request, but remain owned and stoppable.
test('client preview starts a real app, reports its URL and stops only its own process',async()=>{
 const net=await import('node:net');const listener=net.createServer();await new Promise(r=>listener.listen(0,'127.0.0.1',r));const port=listener.address().port;await new Promise(r=>listener.close(r));
 const root=await fs.mkdtemp(path.join(os.tmpdir(),'lapai-preview-')),local=createLocalTools();const quote=s=>"'"+s.replaceAll("'", "'\\''")+"'";
 try{await local.selectRoot(root);const script='require("node:http").createServer((q,s)=>s.end("preview works")).listen('+port+',"127.0.0.1")';const url='http://127.0.0.1:'+port;const result=await local.preview(root,'sessionA','start_preview',{command:quote(process.execPath)+' -e '+quote(script),url});assert.equal(result.ready,true,JSON.stringify(result));assert.equal(result.running,true);assert.equal(await (await fetch(url)).text(),'preview works');assert.equal((await local.preview(root,'sessionB','preview_status')).running,false);await assert.rejects(local.preview(root,'sessionB','start_preview',{command:'echo test',url}),/already responds/);assert.equal((await local.preview(root,'sessionB','stop_preview')).stopped,false);assert.equal((await local.preview(root,'sessionA','stop_preview')).stopped,true);assert.equal((await local.preview(root,'sessionA','preview_status')).running,false);await assert.rejects(local.preview(root,'bad','start_preview',{command:'sudo reboot',url}),/dangerous/);await assert.rejects(local.preview(root,'bad','start_preview',{command:'echo test',url:'https://example.com'}),/localhost/);}
 finally{local.stopPreviews();await fs.rm(root,{recursive:true,force:true});}
});
