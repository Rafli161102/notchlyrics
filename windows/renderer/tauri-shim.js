// Tauri bridge shim for the shared notch renderer.
// In Electron, preload.js exposes window.NotchLyricsDesktop; in the Tauri
// shell (withGlobalTauri) we provide the same interface on top of Tauri
// commands/events. No-op when not running inside Tauri.
(function () {
  'use strict';
  if (!window.__TAURI__ || window.NotchLyricsDesktop) return;
  var invoke = window.__TAURI__.core && window.__TAURI__.core.invoke;
  var listen = window.__TAURI__.event && window.__TAURI__.event.listen;
  if (!invoke || !listen) return;

  window.NotchLyricsDesktop = {
    onState: function (cb) {
      listen('notch-state', function (event) {
        cb(event.payload);
      }).catch(function () {});
    },
    sendCommand: function (command) {
      invoke('media_command', { command: String(command) }).catch(function () {});
    },
    setHovered: function (expanded) {
      invoke('set_hovered', { expanded: Boolean(expanded) }).catch(function () {});
    }
  };
})();
