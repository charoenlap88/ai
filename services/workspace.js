import fs from 'node:fs/promises';
import path from 'node:path';
// Follow existing project roots, but never follow checkpoint/doc symlinks outside them.
export async function workspaceIO(root){
  const base=await fs.realpath(root),inside=p=>p===base||p.startsWith(base+path.sep);
  async function safe(relative){const target=path.resolve(base,relative);if(!inside(target))throw Error('path outside workspace');let p=target;for(;;){try{if(!inside(await fs.realpath(p)))throw Error('symlink outside workspace');break;}catch(e){if(e.code!=='ENOENT')throw e;p=path.dirname(p);}}return target;}
  return {async read(p){const h=await fs.open(await safe(p),'r');try{const b=Buffer.alloc(16000);const {bytesRead}=await h.read(b,0,b.length,0);return b.subarray(0,bytesRead).toString('utf8');}finally{await h.close();}},async write(p,text){const target=await safe(p);await fs.mkdir(path.dirname(target),{recursive:true,mode:0o700});await fs.writeFile(target,text,{mode:0o600});}};
}
