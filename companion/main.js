// Electron main — เปิดหน้าต่าง + dialog เลือกโฟลเดอร์ + อัปเดตอัตโนมัติ + Google login (loopback)
// build: Google desktop secret ฝังตอน CI · rebuild
const { app, BrowserWindow, ipcMain, dialog, shell, Menu, Tray, nativeImage } = require('electron');
const http = require('node:http'), crypto = require('node:crypto'), path = require('node:path');
const SERVER = process.env.AI_SERVER || 'https://ai.charoenlap.com'; // โหลด UI เว็บเต็ม (ฟีเจอร์ครบ) + สะพานแตะไฟล์ในเครื่อง
// ใส่เมนูขั้นต่ำ (app + Edit) เพื่อให้ Cmd/Ctrl+C/V/X/A/Z ในช่องพิมพ์ทำงาน — setApplicationMenu(null) จะทำให้ copy/paste ใช้ไม่ได้
const _isMac = process.platform === 'darwin';
Menu.setApplicationMenu(Menu.buildFromTemplate([
  ...(_isMac ? [{ role: 'appMenu' }] : []),
  { role: 'editMenu' }, // undo/redo/cut/copy/paste/selectAll + accelerator
]));
let win, tray, quitting = false;
const local = require('./local-tools.js').createLocalTools();
if (!app.requestSingleInstanceLock()) app.quit();
app.on('second-instance', () => { if (win) { if (win.isMinimized()) win.restore(); win.show(); win.focus(); } });
function trusted(event) {
  if (!win || event.sender !== win.webContents || new URL(event.senderFrame.url).origin !== new URL(SERVER).origin) throw new Error('ไม่อนุญาตให้เรียกเครื่องมือจากหน้านี้');
}
for (const [channel, action] of Object.entries({ 'local-authorized': a => local.hasFolder(a.root), 'local-list': a => local.listDir(a.root, a.path), 'local-read': a => local.readFile(a.root, a.path), 'local-write': a => local.writeFile(a.root, a.path, a.content, a.append), 'local-run': a => local.runCommand(a.root, a.command), 'local-cancel': () => local.cancelCommand() })) {
  ipcMain.handle(channel, (event, args = {}) => { trusted(event); return action(args); });
}
function createTray() {
  const image = nativeImage.createFromPath(path.join(__dirname, 'assets', _isMac ? 'trayTemplate.png' : 'icon.png')).resize(_isMac ? { width: 32, height: 16 } : { width: 20, height: 20 });
  if (_isMac) image.setTemplateImage(true);
  tray = new Tray(image);
  tray.setToolTip('LAPAI');
  tray.setContextMenu(Menu.buildFromTemplate([
    { label: 'เปิดโปรแกรม', click: () => { win.show(); win.focus(); } },
    { type: 'separator' },
    { label: 'ปิดโปรแกรม', click: () => { quitting = true; app.quit(); } },
  ]));
  tray.on('click', () => { win.isVisible() ? win.hide() : (win.show(), win.focus()); });
}
app.on('before-quit', () => { quitting = true; local.cancelCommand(); });

// Desktop OAuth client (installed app) — secret ของ desktop client ไม่ถือเป็นความลับตามสเปค Google
const GA = { clientId: '435463760499-kkf0uj2t7i5jb14md609abd15i41jte5.apps.googleusercontent.com', clientSecret: 'INJECT_AT_BUILD' };

// เปิด Google ใน browser ระบบ → รับ code ที่ loopback → แลกเป็น id_token (PKCE)
ipcMain.handle('google-login', () => new Promise((resolve, reject) => {
  if (GA.clientId.startsWith('PUT_')) return reject(new Error('ยังไม่ได้ตั้ง Desktop OAuth client'));
  const verifier = crypto.randomBytes(32).toString('base64url');
  const state = crypto.randomBytes(24).toString('hex');
  const challenge = crypto.createHash('sha256').update(verifier).digest('base64url');
  let redirect, done = false;
  const server = http.createServer(async (req, res) => {
    const q = new URL(req.url, 'http://127.0.0.1').searchParams;
    const code = q.get('code'), err = q.get('error');
    if ((code || err) && q.get('state') !== state) { res.writeHead(400); res.end('Invalid OAuth state'); return; }
    if (!code && !err) { res.statusCode = 204; res.end(); return; } // เช่น favicon — เพิกเฉย รอ callback จริง
    res.setHeader('content-type', 'text/html; charset=utf-8');
    res.end('<body style="font-family:sans-serif;background:#0f1117;color:#e6e8ef;text-align:center;padding-top:64px"><h2>' + (code ? 'ล็อกอินสำเร็จ ✓' : 'ล็อกอินไม่สำเร็จ') + '</h2><p>กลับไปที่แอป AI Agent ได้เลย · ปิดหน้านี้ได้</p></body>');
    if (done) return; done = true;
    server.close();
    if (err) return reject(new Error('Google: ' + err));
    if (!code) return reject(new Error('ไม่ได้รับ code'));
    try {
      const tok = await fetch('https://oauth2.googleapis.com/token', {
        method: 'POST', headers: { 'content-type': 'application/x-www-form-urlencoded' },
        signal: AbortSignal.timeout(20000),
        body: new URLSearchParams({ code, client_id: GA.clientId, client_secret: GA.clientSecret, redirect_uri: redirect, grant_type: 'authorization_code', code_verifier: verifier }),
      }).then(r => r.json());
      if (!tok.id_token) return reject(new Error('แลก token ไม่สำเร็จ: ' + (tok.error_description || tok.error || '')));
      resolve(tok.id_token);
    } catch (e) { reject(e); }
  });
  server.listen(0, '127.0.0.1', () => {
    redirect = `http://127.0.0.1:${server.address().port}`;
    shell.openExternal('https://accounts.google.com/o/oauth2/v2/auth?' + new URLSearchParams({
      client_id: GA.clientId, redirect_uri: redirect, response_type: 'code',
      scope: 'openid email profile', state, code_challenge: challenge, code_challenge_method: 'S256', prompt: 'select_account',
    }).toString());
  });
  setTimeout(() => { if (done) return; done = true; try { server.close(); } catch {} reject(new Error('หมดเวลา 3 นาที')); }, 180000);
}));
function createWindow() {
  win = new BrowserWindow({
    width: 1280, height: 860, minWidth: 760, minHeight: 600, show: false, backgroundColor: '#11131b', autoHideMenuBar: true, title: 'LAPAI', icon: path.join(__dirname, 'assets', 'icon.png'),
    webPreferences: { nodeIntegration: false, contextIsolation: true, sandbox: true, preload: path.join(__dirname, 'preload.js') }, // Async IPC keeps the sandboxed renderer responsive.
  });
  win.once('ready-to-show', () => { win.show(); });
  win.loadURL(SERVER); // ล้าง cache ก่อนโหลด → ได้ UI เว็บล่าสุดเสมอ (กันหน้าเก่าค้าง)
  win.webContents.on('did-fail-load', (e, code, desc) => { if (code !== -3) win.loadURL('data:text/html;charset=utf-8,' + encodeURIComponent('<body style="font-family:sans-serif;background:#0f1117;color:#e6e8ef;text-align:center;padding-top:80px"><h2>เชื่อมต่อ ' + SERVER + ' ไม่ได้</h2><p>' + desc + '</p><p>ตรวจอินเทอร์เน็ตแล้วเปิดโปรแกรมใหม่</p></body>')); });
  // เปิดลิงก์ภายนอก (target=_blank) ในเบราว์เซอร์ระบบ ไม่ใช่ในแอป
  win.webContents.setWindowOpenHandler(({ url }) => { if (/^https?:/.test(url)) shell.openExternal(url); return { action: 'deny' }; });
  win.webContents.on('will-navigate', (event, url) => { if (new URL(url).origin !== new URL(SERVER).origin) { event.preventDefault(); if (/^https?:/.test(url)) shell.openExternal(url); } });
  win.on('unresponsive', () => { local.cancelCommand(); });
  win.on('close', e => { if (!quitting) { e.preventDefault(); win.hide(); } }); // ปิดหน้าต่าง = ยุบลง system tray
}
let manualCheck = false;
// ตั้ง event ครั้งเดียว + เช็คอัปเดตจาก https://ai.charoenlap.com/downloads/ (โหลด+ติดตั้งเอง)
function checkUpdates() {
  try {
    const { autoUpdater } = require('electron-updater');
    const isMac = process.platform === 'darwin';
    const DMG = SERVER.replace(/\/$/, '') + '/downloads/AI-Agent-mac.dmg';
    if (isMac) autoUpdater.autoDownload = false; // Mac unsigned → quitAndInstall เงียบ ติดตั้งไม่ได้ ให้โหลด dmg เอง
    autoUpdater.on('update-available', info => {
      if (isMac) { // Mac: เด้งให้โหลด dmg มาลากทับเอง (ไม่ auto-download)
        manualCheck = false;
        dialog.showMessageBox({ type: 'info', buttons: ['โหลดตัวติดตั้ง', 'ทีหลัง'], defaultId: 0, title: 'มีเวอร์ชันใหม่',
          message: 'มีเวอร์ชันใหม่ (v' + (info && info.version || '') + ')\nMac ต้องติดตั้งเอง — กด "โหลดตัวติดตั้ง" แล้วลาก AI Agent ทับตัวเก่าใน Applications' })
          .then(r => { if (r.response === 0) shell.openExternal(DMG); });
      } else if (manualCheck) dialog.showMessageBox({ type: 'info', message: 'พบเวอร์ชันใหม่ กำลังดาวน์โหลด...' });
    });
    autoUpdater.on('update-not-available', () => { if (manualCheck) { manualCheck = false; dialog.showMessageBox({ type: 'info', message: 'เป็นเวอร์ชันล่าสุดแล้ว (v' + app.getVersion() + ')' }); } });
    autoUpdater.on('error', e => { if (manualCheck) { manualCheck = false; dialog.showMessageBox({ type: 'error', message: 'ตรวจอัปเดตไม่สำเร็จ: ' + (e && e.message || e) }); } });
    autoUpdater.on('update-downloaded', () => { // Windows เท่านั้น (Mac ไม่ auto-download)
      manualCheck = false;
      dialog.showMessageBox({ type: 'info', buttons: ['รีสตาร์ทเลย', 'ทีหลัง'], defaultId: 0,
        title: 'มีเวอร์ชันใหม่', message: 'ดาวน์โหลดอัปเดตเสร็จแล้ว — รีสตาร์ทเพื่อใช้เวอร์ชันใหม่' })
        .then(r => { if (r.response === 0) autoUpdater.quitAndInstall(); });
    });
    if (isMac) autoUpdater.checkForUpdates(); else autoUpdater.checkForUpdatesAndNotify();
  } catch (e) { /* dev mode / ไม่มี feed → ข้าม */ }
}
// กดปุ่ม ⟳ อัปเดต ในแอป → ตรวจ + เด้งผลให้เห็น
ipcMain.handle('check-update', () => { try { manualCheck = true; require('electron-updater').autoUpdater.checkForUpdates(); return true; } catch { return false; } });
ipcMain.handle('app-version', () => app.getVersion());
// ---- TTS อ่านออกเสียงด้วยเสียงเนทีฟ OS ----
const tts = require('./tts.js');
ipcMain.handle('tts-speak', (e, a) => { try { tts.speak(a && a.text, a && a.voice); return true; } catch { return false; } });
ipcMain.handle('tts-stop', () => { try { tts.stop(); } catch {} return true; });
ipcMain.handle('tts-voices', () => { try { return tts.voices(); } catch { return []; } });
app.whenReady().then(() => { if(_isMac&&app.dock)app.dock.setIcon(nativeImage.createFromPath(path.join(__dirname,'assets','icon.png'))); createWindow(); createTray(); checkUpdates(); });
app.on('window-all-closed', () => {}); // ไม่ quit — อยู่ใน system tray ต่อ
app.on('activate', () => { if (win) { win.show(); win.focus(); } });
ipcMain.handle('pick-folder', async (event, options = {}) => {
  trusted(event);
  const r = await dialog.showOpenDialog(win, { properties: ['openDirectory'], ...(typeof options.defaultPath === 'string' && options.defaultPath.length < 4096 ? { defaultPath: options.defaultPath } : {}) });
  return r.canceled ? null : local.selectRoot(r.filePaths[0]);
});
