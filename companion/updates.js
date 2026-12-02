// Manual download/install, with replayable state for a persistent renderer banner.
function createUpdates({ updater, version, isMac, notify, openInstaller, install, now = Date.now }) {
  let state = { status: 'idle', currentVersion: version, version: null, manual: isMac, percent: 0, error: false };
  let checking = false, lastCheck = -Infinity;
  const publish = patch => { state = { ...state, ...patch }; notify({ ...state }); return { ...state }; };
  updater.autoDownload = false;
  updater.autoInstallOnAppQuit = false;
  if ('autoInstallEvent' in updater) updater.autoInstallEvent = 'manual';
  updater.on('update-available', info => {
    if (!['downloading', 'downloaded', 'installing'].includes(state.status)) publish({ status: 'available', version: info.version, percent: 0, error: false });
  });
  updater.on('update-not-available', () => {
    if (!['downloading', 'downloaded', 'installing'].includes(state.status)) publish({ status: 'current', version: null, error: false });
  });
  updater.on('download-progress', info => publish({ status: 'downloading', percent: Math.max(0, Math.min(100, Number(info.percent) || 0)) }));
  updater.on('update-downloaded', info => publish({ status: 'downloaded', version: info.version, percent: 100, error: false }));
  // Avoid sending raw provider/OS errors into the hosted renderer.
  const failed = () => publish({ status: 'error', error: true });
  updater.on('error', failed);
  return {
    state: () => ({ ...state }),
    async check(force = false) {
      if (checking || ['downloading', 'downloaded', 'installing'].includes(state.status) || (!force && now() - lastCheck < 60000)) return { ...state };
      checking = true; lastCheck = now();
      try { await updater.checkForUpdates(); }
      catch { failed(); }
      finally { checking = false; }
      return { ...state };
    },
    async act() {
      if (!state.version || ['downloading', 'installing', 'opening'].includes(state.status)) return { ...state };
      if (isMac) {
        publish({ status: 'opening', error: false });
        try { await openInstaller(); publish({ status: 'installer', error: false }); }
        catch { failed(); }
      } else if (state.status === 'downloaded') {
        publish({ status: 'installing', error: false });
        try { install(); } catch { failed(); }
      } else {
        publish({ status: 'downloading', percent: 0, error: false });
        try { await updater.downloadUpdate(); } catch { failed(); }
      }
      return { ...state };
    },
  };
}
module.exports = { createUpdates };
