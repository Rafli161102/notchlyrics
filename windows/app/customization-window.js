'use strict';

/**
 * Studio customization window lifecycle + import/export IPC handlers.
 * Reads/writes customization state through injected callbacks owned by main.js.
 */
function createCustomizationWindow({
  BrowserWindow,
  ipcMain,
  dialog,
  fs,
  path,
  appDir,
  getWindowTitle,
  getThemeId,
  snapshot,
  applyPatch,
  reset
}) {
  let customizationWindow = null;

  function open() {
    if (customizationWindow && !customizationWindow.isDestroyed()) {
      customizationWindow.focus();
      return customizationWindow;
    }
    customizationWindow = new BrowserWindow({
      width: 760,
      height: 720,
      minWidth: 620,
      minHeight: 520,
      title: getWindowTitle(),
      backgroundColor: '#0a0a0b',
      frame: false,
      autoHideMenuBar: true,
      alwaysOnTop: false,
      skipTaskbar: false,
      webPreferences: {
        preload: path.join(appDir, 'preload-customize.js'),
        contextIsolation: true,
        nodeIntegration: false
      }
    });
    customizationWindow.loadFile(path.join(appDir, 'renderer', 'customize.html'));
    customizationWindow.on('closed', () => { customizationWindow = null; });
    return customizationWindow;
  }

  ipcMain.handle('customization:get', () => snapshot());
  ipcMain.handle('customization:update', (_event, patch) => applyPatch(patch || {}));
  ipcMain.handle('customization:reset', () => reset());
  ipcMain.handle('customization:close', () => {
    if (customizationWindow && !customizationWindow.isDestroyed()) customizationWindow.close();
  });

  ipcMain.handle('customization:export', async () => {
    try {
      const themeId = getThemeId();
      const result = await dialog.showSaveDialog(customizationWindow || undefined, {
        title: 'Export customization',
        defaultPath: `notchlyrics-theme-${themeId}.json`,
        filters: [{ name: 'JSON', extensions: ['json'] }]
      });
      if (result.canceled || !result.filePath) return { ok: false };
      const payload = { name: `NotchLyrics customization (${themeId})`, version: 1, customization: snapshot() };
      // strip runtime-only fields
      delete payload.customization.builtInThemes;
      delete payload.customization.languages;
      delete payload.customization.maxOffsetSeconds;
      fs.writeFileSync(result.filePath, JSON.stringify(payload, null, 2), 'utf8');
      return { ok: true, filePath: result.filePath };
    } catch (err) {
      return { ok: false, error: String(err && err.message) };
    }
  });

  ipcMain.handle('customization:import', async () => {
    try {
      const result = await dialog.showOpenDialog(customizationWindow || undefined, {
        title: 'Import customization',
        filters: [{ name: 'JSON', extensions: ['json'] }],
        properties: ['openFile']
      });
      if (result.canceled || !result.filePaths?.length) return { ok: false };
      const raw = JSON.parse(fs.readFileSync(result.filePaths[0], 'utf8'));
      const patch = raw.customization && typeof raw.customization === 'object' ? raw.customization : raw;
      const next = applyPatch(patch);
      return { ok: true, customization: next };
    } catch (err) {
      return { ok: false, error: String(err && err.message) };
    }
  });

  return { open, isOpen: () => Boolean(customizationWindow && !customizationWindow.isDestroyed()) };
}

module.exports = { createCustomizationWindow };
