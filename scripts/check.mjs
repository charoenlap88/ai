import fs from 'node:fs';
import { spawnSync } from 'node:child_process';
const files = ['scripts/drain.mjs', 'server.js', 'api-response.js', 'agent-workflow.js', 'request-context.js', 'chat-runtime.js', ...fs.readdirSync('services').filter(n => n.endsWith('.js')).map(n => 'services/' + n), ...fs.readdirSync('companion').filter(n => n.endsWith('.js')).map(n => 'companion/' + n)];
for (const file of files) {
  const r = spawnSync(process.execPath, ['--check', file], { encoding: 'utf8' });
  if (r.status !== 0) { process.stderr.write(r.stderr); process.exit(1); }
}
for (const [, script] of fs.readFileSync('index.html', 'utf8').matchAll(/<script(?:\s[^>]*)?>([\s\S]*?)<\/script>/g)) {
  if (!script.trim()) continue;
  const r = spawnSync(process.execPath, ['--check', '--input-type=commonjs'], { input: script, encoding: 'utf8' });
  if (r.status !== 0) { process.stderr.write(r.stderr); process.exit(1); }
}
console.log('Server, browser and desktop JavaScript syntax OK');
