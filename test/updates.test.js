import { test } from 'node:test';
import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import { createRequire } from 'node:module';
const require = createRequire(import.meta.url);
const { createUpdates } = require('../companion/updates.js');

function fixture(isMac = false) {
  const updater = new EventEmitter(), events = [];
  let checks = 0, downloads = 0, installs = 0, opened = 0, time = 0;
  updater.checkForUpdates = async () => { checks++; updater.emit('update-available', { version: '1.2.99' }); };
  updater.downloadUpdate = async () => { downloads++; updater.emit('update-downloaded', { version: '1.2.99' }); };
  const service = createUpdates({ updater, version: '1.2.27', isMac, notify: state => events.push(state), openInstaller: async () => { opened++; }, install: () => { installs++; }, now: () => time });
  return { updater, service, events, advance: ms => time += ms, counts: () => ({ checks, downloads, installs, opened }) };
}

test('updates are detected without download or install; state replays and checks are throttled', async () => {
  const f = fixture(); await f.service.check();
  assert.equal(f.updater.autoDownload, false); assert.equal(f.updater.autoInstallOnAppQuit, false);
  assert.equal(f.service.state().status, 'available'); assert.deepEqual(f.counts(), { checks: 1, downloads: 0, installs: 0, opened: 0 });
  const replay = f.service.state(); replay.version = 'changed'; assert.equal(f.service.state().version, '1.2.99');
  await f.service.check(); assert.equal(f.counts().checks, 1);
  f.advance(15 * 60000); await f.service.check(); assert.equal(f.counts().checks, 2);
});

test('Windows progress and downloaded notice persist until an explicit install click', async () => {
  const f = fixture(); await f.service.check();
  let finish; f.updater.downloadUpdate = () => new Promise(resolve => { finish = resolve; });
  const pending = f.service.act(); assert.equal(f.service.state().status, 'downloading');
  f.updater.emit('download-progress', { percent: 42.7 }); assert.equal(f.service.state().percent, 42.7);
  await f.service.act(); // A repeated click must not start another download.
  f.updater.emit('update-downloaded', { version: '1.2.99' }); finish(); await pending;
  assert.equal(f.service.state().status, 'downloaded'); assert.equal(f.counts().installs, 0);
  await f.service.check(true); assert.equal(f.service.state().status, 'downloaded');
  await f.service.act(); assert.equal(f.counts().installs, 1); assert.equal(f.service.state().status, 'installing');
});

test('download failures retain the version and allow retry without leaking errors', async () => {
  const f = fixture(); await f.service.check();
  f.updater.downloadUpdate = async () => { throw Error('private filesystem path'); };
  await f.service.act(); assert.equal(f.service.state().status, 'error'); assert.equal(f.service.state().version, '1.2.99');
  assert.ok(!JSON.stringify(f.events).includes('private filesystem path'));
  f.updater.downloadUpdate = async () => f.updater.emit('update-downloaded', { version: '1.2.99' });
  await f.service.act(); assert.equal(f.service.state().status, 'downloaded');
});

test('unsigned macOS opens the installer only on click and retains its notice', async () => {
  const f = fixture(true); await f.service.check(); assert.equal(f.counts().opened, 0);
  await f.service.act(); assert.equal(f.service.state().status, 'installer'); assert.equal(f.service.state().manual, true);
  assert.deepEqual(f.counts(), { checks: 1, downloads: 0, installs: 0, opened: 1 });
});
