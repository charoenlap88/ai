// Google (Gmail send + Calendar) via OAuth2 refresh token — zero-dep
async function getAccessToken(cfg) {
  if (!cfg || !cfg.client_id || !cfg.client_secret || !cfg.refresh_token) throw new Error('ยังไม่ได้ตั้งค่า Google OAuth (client_id/client_secret/refresh_token)');
  const r = await fetch('https://oauth2.googleapis.com/token', {
    method: 'POST', headers: { 'content-type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({ client_id: cfg.client_id, client_secret: cfg.client_secret, refresh_token: cfg.refresh_token, grant_type: 'refresh_token' }),
    signal: AbortSignal.timeout(15000),
  });
  const j = await r.json();
  if (!r.ok) throw new Error('Google token refresh ' + r.status + ': ' + (j.error_description || j.error || JSON.stringify(j)));
  return j.access_token;
}

async function req(cfg, method, url, body) {
  const token = await getAccessToken(cfg);
  const r = await fetch(url, {
    method, headers: { authorization: 'Bearer ' + token, 'content-type': 'application/json' },
    body: body ? JSON.stringify(body) : undefined, signal: AbortSignal.timeout(20000),
  });
  const t = await r.text(); let j; try { j = JSON.parse(t); } catch { j = t; }
  if (!r.ok) throw new Error('Google ' + r.status + ': ' + String(typeof j === 'object' ? (j.error?.message || JSON.stringify(j)) : j).slice(0, 300));
  return j;
}

function b64url(str) {
  return Buffer.from(str, 'utf8').toString('base64').replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

function b64urlDecode(str) {
  return Buffer.from(str.replace(/-/g, '+').replace(/_/g, '/'), 'base64').toString('utf8');
}

// walk the (possibly multipart) MIME payload looking for the plain-text part
function extractPlainText(payload) {
  if (!payload) return '';
  if (payload.mimeType === 'text/plain' && payload.body?.data) return b64urlDecode(payload.body.data);
  for (const part of payload.parts || []) {
    const text = extractPlainText(part);
    if (text) return text;
  }
  return '';
}

function headerMap(payload) {
  return Object.fromEntries((payload?.headers || []).map((h) => [h.name, h.value]));
}

export const meta = { name: 'Google (Gmail + Calendar)', color: '#4285F4', category: 'อีเมล/ปฏิทิน (Email/Calendar)', desc: 'อ่าน/ส่งอีเมลผ่าน Gmail + ดู/สร้างนัดหมายใน Google Calendar' };
export const fields = [
  { key: 'client_id', label: 'OAuth Client ID', secret: true, ph: '....apps.googleusercontent.com', hint: 'Google Cloud Console → APIs & Services → Credentials' },
  { key: 'client_secret', label: 'OAuth Client Secret', secret: true, ph: 'GOCSPX-...' },
  { key: 'refresh_token', label: 'Refresh Token', secret: true, ph: '1//...', hint: 'ได้จากรัน scripts/google-oauth-setup.js ครั้งเดียว' },
];

export async function test(cfg) {
  // gmail.send alone can't read a profile; use calendar (full scope granted) to verify the tokens work
  const c = await req(cfg, 'GET', 'https://www.googleapis.com/calendar/v3/calendars/primary');
  return { displayName: c.summary || c.id };
}

export async function run(name, args, cfg) {
  if (name === 'gmail_send') {
    const to = args.to, subject = args.subject || '(no subject)', body = args.body || '';
    const raw = [
      'To: ' + to,
      'Subject: =?UTF-8?B?' + Buffer.from(subject, 'utf8').toString('base64') + '?=',
      'Content-Type: text/plain; charset=UTF-8',
      '',
      body,
    ].join('\r\n');
    await req(cfg, 'POST', 'https://gmail.googleapis.com/gmail/v1/users/me/messages/send', { raw: b64url(raw) });
    return 'ส่งอีเมลถึง ' + to + ' แล้ว หัวข้อ: ' + subject;
  }
  if (name === 'gmail_list_recent') {
    const params = new URLSearchParams({ maxResults: String(args.maxResults || 10) });
    if (args.query) params.set('q', args.query);
    const list = await req(cfg, 'GET', 'https://gmail.googleapis.com/gmail/v1/users/me/messages?' + params.toString());
    const ids = (list.messages || []).map((m) => m.id);
    if (!ids.length) return 'ไม่มีอีเมลค่ะ';
    const details = await Promise.all(ids.map((id) => req(
      cfg, 'GET',
      `https://gmail.googleapis.com/gmail/v1/users/me/messages/${id}?format=metadata&metadataHeaders=Subject&metadataHeaders=From&metadataHeaders=Date`,
    )));
    return details.map((d) => {
      const h = headerMap(d.payload);
      return `id: ${d.id}\nจาก: ${h.From || ''}\nหัวข้อ: ${h.Subject || '(ไม่มีหัวข้อ)'}\nวันที่: ${h.Date || ''}\nตัวอย่าง: ${d.snippet || ''}`;
    }).join('\n\n');
  }
  if (name === 'gmail_read_message') {
    const d = await req(cfg, 'GET', `https://gmail.googleapis.com/gmail/v1/users/me/messages/${args.id}?format=full`);
    const h = headerMap(d.payload);
    const body = extractPlainText(d.payload) || d.snippet || '(อ่านเนื้อหาไม่ได้)';
    return `จาก: ${h.From || ''}\nหัวข้อ: ${h.Subject || '(ไม่มีหัวข้อ)'}\nวันที่: ${h.Date || ''}\n\n${body.slice(0, 3000)}`;
  }
  if (name === 'calendar_list_events') {
    const timeMin = args.timeMin || new Date().toISOString();
    const params = new URLSearchParams({ timeMin, maxResults: '15', singleEvents: 'true', orderBy: 'startTime' });
    if (args.timeMax) params.set('timeMax', args.timeMax);
    const d = await req(cfg, 'GET', 'https://www.googleapis.com/calendar/v3/calendars/primary/events?' + params.toString());
    return (d.items || []).map((e) => {
      const start = e.start?.dateTime || e.start?.date;
      return '- ' + start + ' : ' + (e.summary || '(ไม่มีชื่อ)') + (e.id ? ' [' + e.id + ']' : '');
    }).join('\n') || 'ไม่มีนัดหมาย';
  }
  if (name === 'calendar_create_event') {
    const ev = {
      summary: args.summary,
      description: args.description || '',
      start: { dateTime: args.start, timeZone: 'Asia/Bangkok' },
      end: { dateTime: args.end, timeZone: 'Asia/Bangkok' },
    };
    const d = await req(cfg, 'POST', 'https://www.googleapis.com/calendar/v3/calendars/primary/events', ev);
    return 'สร้างนัดหมายแล้ว: ' + (d.htmlLink || d.id);
  }
  throw new Error('unknown google tool ' + name);
}

export const TOOLS = [
  { type: 'function', function: { name: 'gmail_send', description: 'ส่งอีเมลผ่าน Gmail', parameters: { type: 'object', properties: { to: { type: 'string' }, subject: { type: 'string' }, body: { type: 'string' } }, required: ['to', 'subject', 'body'] } } },
  { type: 'function', function: { name: 'gmail_list_recent', description: 'ดูอีเมลล่าสุดในกล่องขาเข้า (หัวข้อ ผู้ส่ง วันที่ ตัวอย่างเนื้อหา + id สำหรับอ่านเต็ม)', parameters: { type: 'object', properties: { query: { type: 'string', description: 'Gmail search query เช่น is:unread, from:someone@x.com (เว้นว่างได้ = ล่าสุดทั้งหมด)' }, maxResults: { type: 'number' } } } } },
  { type: 'function', function: { name: 'gmail_read_message', description: 'อ่านเนื้อหาอีเมลเต็มจาก id ที่ได้จาก gmail_list_recent', parameters: { type: 'object', properties: { id: { type: 'string' } }, required: ['id'] } } },
  { type: 'function', function: { name: 'calendar_list_events', description: 'ดูรายการนัดหมายใน Google Calendar ช่วงเวลาที่กำหนด (ค่าเริ่มต้น: ตั้งแต่ตอนนี้)', parameters: { type: 'object', properties: { timeMin: { type: 'string', description: 'ISO datetime' }, timeMax: { type: 'string', description: 'ISO datetime' } } } } },
  { type: 'function', function: { name: 'calendar_create_event', description: 'สร้างนัดหมายใหม่ใน Google Calendar', parameters: { type: 'object', properties: { summary: { type: 'string' }, description: { type: 'string' }, start: { type: 'string', description: 'ISO datetime เช่น 2026-08-20T14:00:00+07:00' }, end: { type: 'string', description: 'ISO datetime' } }, required: ['summary', 'start', 'end'] } } },
];
