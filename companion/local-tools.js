// Local work happens asynchronously in Electron's main process, never in the renderer.
const fs = require('node:fs/promises');
const path = require('node:path');
const { exec, execFile } = require('node:child_process');
const DANGER = /rm\s+-rf\s+[\/~]|\bmkfs\b|\bdd\s+if=|:\(\)\s*\{|>\s*\/dev\/|\bshutdown\b|\breboot\b|\bsudo\b/i;
function createLocalTools({getEnv=require('./runtime-env.js').createRuntimeEnvironment()}={}) {
  const roots = new Set(); let running = null,preparing=null;
  async function selectRoot(root) { const real = await fs.realpath(root); roots.add(real); return real; }
  async function safe(root, p = '.') {
    const realRoot = await fs.realpath(root);
    if (!roots.has(realRoot)) throw new Error('กรุณาเลือกโฟลเดอร์ผ่านแอปก่อน');
    const abs = path.resolve(realRoot, p || '.');
    const inside = x => x === realRoot || x.startsWith(realRoot + path.sep);
    if (!inside(abs)) throw new Error('path นอกโฟลเดอร์ที่อนุญาต');
    let parent = abs;
    for (;;) {
      try { if (!inside(await fs.realpath(parent))) throw new Error('symlink นอกโฟลเดอร์ที่อนุญาต'); break; }
      catch (e) { if (e.code !== 'ENOENT') throw e; const next = path.dirname(parent); if (next === parent) throw e; parent = next; }
    }
    return abs;
  }
  async function listDir(root, p) { return (await fs.readdir(await safe(root, p), { withFileTypes: true })).filter(d => !d.name.startsWith('.')).map(d => d.name + (d.isDirectory() ? '/' : '')).join('\n') || '(ว่าง)'; }
  async function readFile(root, p, tail=false) {
    const handle = await fs.open(await safe(root, p), 'r');
    try { const size=(await handle.stat()).size;const buffer = Buffer.alloc(tail?5500:100000); const { bytesRead } = await handle.read(buffer, 0, buffer.length, tail?Math.max(0,size-buffer.length):0); return buffer.subarray(0, bytesRead).toString('utf8'); }
    finally { await handle.close(); }
  }
  async function writeFile(root, p, content, append) {
    const abs = await safe(root, p); await fs.mkdir(path.dirname(abs), { recursive: true });
    if (append) { await fs.appendFile(abs, String(content)); return 'ต่อไฟล์สำเร็จ'; }
    try { await fs.copyFile(abs, abs + '.bak'); } catch (e) { if (e.code !== 'ENOENT') throw e; }
    await fs.writeFile(abs, String(content)); return 'เขียนสำเร็จ';
  }
  async function runCommand(root, command) {
    const cwd = await safe(root); const cmd = String(command || '');
    if (!cmd || DANGER.test(cmd)) return 'ปฏิเสธ: คำสั่งอันตรายหรือว่างเปล่า';
    if (running||preparing) throw new Error('มีคำสั่งกำลังทำงานอยู่');const preparation={cancelled:false};preparing=preparation;let env;try{env=await getEnv();}finally{if(preparing===preparation)preparing=null;}if(preparation.cancelled)return 'ERROR: หยุดก่อนเริ่มคำสั่ง';
    return new Promise(resolve => {
      let timeout;
      const child = exec(cmd, { cwd, env, timeout: 0, maxBuffer: 2e6, windowsHide: true, detached: process.platform !== 'win32' }, (error, stdout, stderr) => {
        clearTimeout(timeout);
        if (running === child) running = null;
        resolve((error ? 'ERROR: ' + String(stderr || error.message) : String(stdout || stderr || '(ไม่มี output)')).slice(0, 8000));
      });
      running = child; timeout=setTimeout(() => { if(running===child)cancelCommand(); },60000);
    });
  }
  function cancelCommand() {
    if(preparing){preparing.cancelled=true;return true;}
    if (!running) return false;
    const child = running;
    if (process.platform === 'win32') execFile('taskkill', ['/pid', String(child.pid), '/T', '/F'], { windowsHide: true }, () => {});
    else { try { process.kill(-child.pid, 'SIGTERM'); } catch { child.kill('SIGTERM'); } }
    return true;
  }
  async function hasFolder(root) { try { return roots.has(await fs.realpath(root)); } catch { return false; } }
  const previews=require('./preview-tools.js').createPreviews({safe,danger:DANGER,getEnv});
  async function runtimeInfo(root){await safe(root);const info=await require('./runtime-env.js').runtimeInfo(await getEnv(true));info.project={};for(const [key,file] of [['packageJson','package.json'],['nodeModules','node_modules'],['pnp','.pnp.cjs']])try{await fs.stat(await safe(root,file));info.project[key]=true;}catch{info.project[key]=false;}return info;}
  return { runtimeInfo, preview:previews.run,stopPreviews:previews.stopAll, selectRoot, hasFolder, listDir, readFile, writeFile, runCommand, cancelCommand };
}
module.exports = { createLocalTools };
