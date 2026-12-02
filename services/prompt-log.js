import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const directory = fileURLToPath(new URL('../logs/', import.meta.url));
// JSON lines remain plain text, with embedded newlines escaped to prevent forged entries.
export async function writePromptLog(record, secret = '') {
  const at = new Date();
  const day = at.toLocaleDateString('en-CA', { timeZone: 'Asia/Bangkok' });
  let line = JSON.stringify({ at: at.toISOString(), ...record });
  if (secret) line = line.split(secret).join('[REDACTED]');
  line = line.replace(/\b(?:sk-|tk_)[A-Za-z0-9_-]{12,}/g, '[REDACTED]').replace(/Bearer\s+[A-Za-z0-9._~-]+/gi, 'Bearer [REDACTED]');
  await fs.promises.mkdir(directory, { recursive: true, mode: 0o700 });
  if ((await fs.promises.lstat(directory)).isSymbolicLink()) throw new Error('Unsafe prompt log directory');
  await fs.promises.chmod(directory, 0o700);
  const file = await fs.promises.open(path.join(directory, 'deepseek-' + day + '.txt'), fs.constants.O_WRONLY | fs.constants.O_APPEND | fs.constants.O_CREAT | fs.constants.O_NOFOLLOW, 0o600);
  try { await file.chmod(0o600); await file.appendFile(line + '\n', 'utf8'); }
  finally { await file.close(); }
}
