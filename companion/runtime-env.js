// macOS GUI launches do not inherit Terminal's Homebrew/version-manager PATH.
const fs=require('node:fs/promises'),path=require('node:path'),os=require('node:os');
const {execFile}=require('node:child_process');
const {promisify}=require('node:util');const execute=promisify(execFile);
async function loginPath(env){if(process.platform==='win32')return '';const shell=env.SHELL||os.userInfo().shell||'/bin/zsh';try{const {stdout}=await execute(shell,['-ilc','printf "\\nLAPAI_TOOL_PATH=%s\\n" "$PATH"'],{env,timeout:4000,maxBuffer:512000});return stdout.split('\n').findLast(l=>l.startsWith('LAPAI_TOOL_PATH='))?.slice(16)||'';}catch{return '';}}
async function buildEnvironment({baseEnv=process.env,home=os.homedir(),platform=process.platform,login='',extraDirs=[]}={}){
 const sep=platform==='win32'?';':':',key=Object.keys(baseEnv).find(k=>k.toLowerCase()==='path')||'PATH';
 const folders=[...login.split(sep),...(baseEnv[key]||'').split(sep),...extraDirs];
 if(platform==='win32')folders.push(path.join(baseEnv.ProgramFiles||'C:\\Program Files','nodejs'),path.join(baseEnv.APPDATA||path.join(home,'AppData','Roaming'),'npm'),path.join(baseEnv.LOCALAPPDATA||path.join(home,'AppData','Local'),'Volta','bin'),baseEnv.NVM_SYMLINK||'');
 else folders.push('/opt/homebrew/bin','/usr/local/bin','/usr/bin','/bin');
 folders.push(path.join(home,'.volta','bin'),path.join(home,'.asdf','shims'),path.join(home,'.local','share','mise','shims'),path.join(home,'.local','bin'),path.join(home,'.local','share','fnm','aliases','default','bin'),path.join(home,'.fnm','aliases','default','bin'));
 for(const parent of [path.join(home,'.nvm','versions','node'),path.join(home,'.local','share','mise','installs','node')])try{const versions=(await fs.readdir(parent)).filter(n=>/^v?\d/.test(n)).sort((a,b)=>b.localeCompare(a,undefined,{numeric:true}));for(const version of versions.slice(0,8))folders.push(path.join(parent,version,'bin'));}catch{}
 const unique=[...new Set(folders.filter(Boolean))];return {...baseEnv,[key]:unique.join(sep)};
}
function createRuntimeEnvironment({baseEnv=process.env,home=os.homedir(),platform=process.platform,readLogin=loginPath,extraDirs=[]}={}){
 let cached,updated=0;return async(refresh=false)=>{if(!cached||refresh||Date.now()-updated>60000){updated=Date.now();cached=(async()=>buildEnvironment({baseEnv,home,platform,extraDirs,login:await readLogin(baseEnv)}))();}return cached;};
}
async function executable(name,env){const key=Object.keys(env).find(k=>k.toLowerCase()==='path')||'PATH';const names=process.platform==='win32'?(name==='node'?['node.exe']:['npm.cmd','npm.exe']):[name];for(const dir of (env[key]||'').split(path.delimiter).filter(d=>path.isAbsolute(d)))for(const file of names){const target=path.join(dir,file);try{await fs.access(target,process.platform==='win32'?fs.constants.F_OK:fs.constants.X_OK);if((await fs.stat(target)).isFile())return target;}catch{}}return null;}
async function runtimeInfo(env){const result={source:'client',platform:process.platform};for(const name of ['node','npm']){const file=await executable(name,env);result[name]={path:file,version:null};if(!file)continue;try{const options={env,timeout:5000,maxBuffer:16000,windowsHide:true};const output=process.platform==='win32'&&name==='npm'?await execute(env.ComSpec||'cmd.exe',['/d','/s','/c','npm --version'],options):await execute(file,['--version'],options);result[name].version=output.stdout.trim().split('\n').at(-1)?.slice(0,80);}catch(e){result[name].error=String(e.code||'EXECUTABLE_FAILED');}}return result;}
module.exports={buildEnvironment,createRuntimeEnvironment,runtimeInfo};
