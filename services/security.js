import { compactMessages, validMessages } from '../request-context.js';
import fs from 'node:fs';
import path from 'node:path';

const positive = (key, fallback, max) => {
  const n = Number(process.env[key]);
  return Number.isSafeInteger(n) && n > 0 ? Math.min(n, max) : fallback;
};
export const limits = {};
export function configureLimits() { Object.assign(limits, {
  rounds: process.env.MAX_ROUNDS == null || process.env.MAX_ROUNDS === '' || Number(process.env.MAX_ROUNDS) === 0 ? 0 : positive('MAX_ROUNDS', 0, 1000),
  requestTokens: positive('MAX_REQUEST_TOKENS', 50000, 200000),
  outputTokens: positive('MAX_OUTPUT_TOKENS', 2048, 8192),
  dailyTokens: positive('DAILY_TOKEN_LIMIT', 250000, 10000000),
  globalDailyTokens: positive('GLOBAL_DAILY_TOKEN_LIMIT', 1000000, 100000000),
  contextBytes: positive('MAX_CONTEXT_BYTES', 40000, 100000),
  concurrent: positive('MAX_CONCURRENT_RUNS', 2, 4),
  timeoutMs: positive('LLM_TIMEOUT_MS', 120000, 300000),
  toolChars: 6000,
}); }
configureLimits();
export function accountLimits(user) {
  return { requestLimit: user.quota === 0 ? 0 : limits.requestTokens, dailyLimit: user.quota === 0 ? 0 : limits.dailyTokens, globalDailyLimit: user.quota === 0 ? 0 : limits.globalDailyTokens };
}
export function sharedDailyUsage(users, day) {
  return users.reduce((n, user) => n + (user.quota !== 0 && user.dailyUsage?.day === day ? user.dailyUsage.tokens : 0), 0);
}
export function tokenBudget(user, spent, globalDaily, day) {
  if (user.quota === 0) return { tokens: Infinity, code: null, message: null };
  const caps = [{ tokens: limits.globalDailyTokens - globalDaily, code: 'GLOBAL_DAILY_TOKEN_LIMIT', message: 'งบ token รายวันร่วมของบัญชีแบบจำกัดไม่พอสำหรับรอบถัดไป กรุณาติดต่อผู้ดูแลหรือลองวันถัดไป' }];
  if (user.quota !== 0) caps.push(
    { tokens: limits.requestTokens - spent, code: 'REQUEST_TOKEN_LIMIT', message: 'งบ token ต่อคำสั่งไม่พอสำหรับบริบทและคำตอบรอบถัดไป กรุณาลดบริบทหรือให้ผู้ดูแลปรับโควตาบัญชี' },
    { tokens: limits.dailyTokens - (user.dailyUsage?.day === day ? user.dailyUsage.tokens : 0), code: 'DAILY_TOKEN_LIMIT', message: 'งบ token รายวันของบัญชีไม่พอสำหรับรอบถัดไป กรุณาติดต่อผู้ดูแลหรือลองวันถัดไป' },
    { tokens: user.quota > 0 ? user.quota - (user.used || 0) : Infinity, code: 'ACCOUNT_QUOTA_EXCEEDED', message: 'โควตา token สะสมของบัญชีไม่พอสำหรับรอบถัดไป กรุณาติดต่อผู้ดูแล' },
  );
  return caps.reduce((a, b) => b.tokens < a.tokens ? b : a);
}
export { validMessages };
export function trimMessages(messages, tools, prefix = [], onCompact) {
  return compactMessages(messages, tools, prefix, onCompact, limits);
}
const assets = new Set(['index.html', 'chat-runtime.js', 'api-response.js', 'agent-workflow.js', 'request-context.js', 'app.css', 'manifest.json', 'apple-touch-icon.png', 'icon-192.png', 'icon-512.png', 'icon-maskable-512.png', 'favicon.ico', 'lapai-icon.svg', 'lapai-wordmark.svg']);
export function publicFile(root, pathname) {
  let name;
  try { name = decodeURIComponent(pathname === '/' ? '/index.html' : pathname).slice(1); } catch { return null; }
  const publicAsset = assets.has(name);
  const download = /^downloads\/[\w. -]+\.(dmg|exe|zip|yml|blockmap)$/.test(name);
  const generated = /^userfiles\/[a-f0-9]{16}-[^/\\]+$/.test(name);
  if (!publicAsset && !download && !generated) return null;
  try {
    const file = fs.realpathSync(path.join(root, name));
    const boundary = fs.realpathSync(publicAsset ? root : path.join(root, download ? 'downloads' : 'userfiles')) + path.sep;
    if (!boundary.startsWith(fs.realpathSync(root) + path.sep)) return null;
    if (!file.startsWith(boundary) || !fs.statSync(file).isFile()) return null;
    if (!publicAsset && fs.lstatSync(path.join(root, name)).isSymbolicLink()) return null;
    return file;
  } catch { return null; }
}
