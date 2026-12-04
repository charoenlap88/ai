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
