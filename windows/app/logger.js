'use strict';

// Lightweight diagnostic log (helps track down refetch loops / rendering bugs).

const fs = require('fs');
const path = require('path');

function createLogger(app) {
  function logFile() {
    return path.join(app.getPath('userData'), 'notchlyrics.log');
  }

  function logEvent(name, data) {
    try {
      const file = logFile();
      const line = `${new Date().toISOString()} ${name}${data === undefined ? '' : ' ' + JSON.stringify(data)}\n`;
      fs.appendFileSync(file, line, 'utf8');
    } catch (_) {}
  }

  function trimLog() {
    try {
      const file = logFile();
      if (fs.existsSync(file) && fs.statSync(file).size > 512 * 1024) fs.writeFileSync(file, '', 'utf8');
    } catch (_) {}
  }

  return { logEvent, trimLog };
}

module.exports = { createLogger };
