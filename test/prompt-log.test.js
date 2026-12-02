import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { pathToFileURL } from 'node:url';

test('prompt logs redact credentials, escape newlines and reject symlinks', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'lapai-audit-'));
  try {
    fs.mkdirSync(path.join(dir, 'services'));
    fs.copyFileSync(new URL('../services/prompt-log.js', import.meta.url), path.join(dir, 'services', 'prompt-log.mjs'));
    const { writePromptLog } = await import(pathToFileURL(path.join(dir, 'services', 'prompt-log.mjs')));
    const secret = 'mock-provider-secret';
    await writePromptLog({ event: 'request', prompt: 'ไทย\n' + secret + ' sk-exampleSecret123456789 tk_exampleSession123456 Bearer another-credential' }, secret);
    const folder = path.join(dir, 'logs'), file = path.join(folder, fs.readdirSync(folder)[0]);
    const raw = fs.readFileSync(file, 'utf8');
    assert.equal(raw.trim().split('\n').length, 1);
    assert.ok(JSON.parse(raw).prompt.startsWith('ไทย\n'));
    for (const value of [secret, 'sk-exampleSecret123456789', 'tk_exampleSession123456', 'another-credential']) assert.ok(!raw.includes(value));
    const other = path.join(dir, 'other.txt'); fs.writeFileSync(other, 'untouched');
    fs.unlinkSync(file); fs.symlinkSync(other, file);
    await assert.rejects(writePromptLog({ event: 'request', prompt: 'blocked' }));
    assert.equal(fs.readFileSync(other, 'utf8'), 'untouched');
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});
