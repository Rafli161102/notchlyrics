'use strict';

/**
 * System tray icon + localized context menu for the Electron shell.
 * State stays in main.js; this factory receives accessors/callbacks so the
 * menu always reflects the latest values without duplicating state.
 */
function createTray({
  Tray,
  Menu,
  nativeImage,
  app,
  path,
  fs,
  appDir,
  LANGUAGES,
  t,
  getLanguage,
  setLanguage,
  onLanguageChanged,
  getStyle,
  setStyle,
  getRomanize,
  setRomanize,
  getPlayback,
  getIsExpanded,
  getManualOffsetSeconds,
  headerLabel,
  formatOffsetTag,
  saveSettings,
  updateWindowFrame,
  emitPlaybackSnapshot,
  rebuildPreparedLines,
  refetchCurrentLyrics,
  adjustManualOffset,
  resetManualOffset,
  openCustomizationWindow,
  showAboutDialog
}) {
  let tray = null;
  let rebuild = () => {};

  function buildTray() {
    const trayPath = path.join(appDir, 'assets', 'tray.png');
    const trayIcon = fs.existsSync(trayPath) ? nativeImage.createFromPath(trayPath) : nativeImage.createEmpty();
    tray = new Tray(trayIcon);
    tray.setToolTip('NotchLyrics');
    rebuild = () => {
      const appLanguage = getLanguage();
      const currentStyle = getStyle();
      const playback = getPlayback();
      const manualOffsetSeconds = getManualOffsetSeconds();
      const romanizeEnabled = getRomanize();
      const isExpanded = getIsExpanded();

      const langItems = LANGUAGES.map((l) => ({
        label: l.name,
        type: 'radio',
        checked: appLanguage === l.code,
        click: () => {
          setLanguage(l.code);
          onLanguageChanged();
          saveSettings();
          rebuild();
          emitPlaybackSnapshot();
        }
      }));

      const offsetItems = [
        { label: t(appLanguage, 'offsetAhead50'), click: () => adjustManualOffset(0.5) },
        { label: t(appLanguage, 'offsetAhead10'), click: () => adjustManualOffset(0.1) },
        { label: t(appLanguage, 'offsetAhead05'), click: () => adjustManualOffset(0.05) },
        { type: 'separator' },
        { label: t(appLanguage, 'offsetBack05'), click: () => adjustManualOffset(-0.05) },
        { label: t(appLanguage, 'offsetBack10'), click: () => adjustManualOffset(-0.1) },
        { label: t(appLanguage, 'offsetBack50'), click: () => adjustManualOffset(-0.5) },
        { type: 'separator' },
        { label: t(appLanguage, 'offsetReset'), click: () => resetManualOffset() }
      ];

      const styleItem = (labelKey, styleId) => ({
        label: t(appLanguage, labelKey),
        type: 'radio',
        checked: currentStyle === styleId,
        click: () => {
          setStyle(styleId);
          saveSettings();
          updateWindowFrame(getIsExpanded());
          rebuild();
          emitPlaybackSnapshot();
        }
      });

      const menu = Menu.buildFromTemplate([
        { label: headerLabel(), enabled: false },
        { type: 'separator' },
        styleItem('styleAttached', 'attachedBezel'),
        styleItem('styleFloating', 'floatingIsland'),
        styleItem('styleStrip', 'edgeDockStrip'),
        { type: 'separator' },
        {
          label: t(appLanguage, 'refetchLyrics'),
          enabled: Boolean(playback.title),
          click: () => refetchCurrentLyrics()
        },
        {
          label: `${t(appLanguage, 'manualOffsetMenu')}: ${formatOffsetTag(manualOffsetSeconds)}`,
          submenu: offsetItems
        },
        {
          label: t(appLanguage, 'romanizeLyrics'),
          type: 'checkbox',
          checked: romanizeEnabled,
          click: (item) => {
            setRomanize(item.checked);
            saveSettings();
            rebuild();
            rebuildPreparedLines().then((ok) => { if (ok) emitPlaybackSnapshot(); });
          }
        },
        {
          label: t(appLanguage, 'customizationMenu'),
          click: () => openCustomizationWindow()
        },
        {
          label: `${t(appLanguage, 'languageMenu')}: ${LANGUAGES.find((l) => l.code === appLanguage)?.name || 'English'}`,
          submenu: langItems
        },
        { type: 'separator' },
        { label: `${t(appLanguage, 'aboutMenu')} (v${app.getVersion()})`, click: () => showAboutDialog() },
        { label: t(appLanguage, 'quitApp'), click: () => app.quit() }
      ]);
      tray.setContextMenu(menu);
    };
    rebuild();
  }

  return {
    buildTray,
    rebuildTrayMenu: () => rebuild(),
    // exposed for tests/diagnostics
    get tray() { return tray; }
  };
}

module.exports = { createTray };
