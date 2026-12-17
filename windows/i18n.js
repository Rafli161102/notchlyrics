'use strict';

// Translation tables live in ./i18n/<language>.js, one file per language.
// Each file exports { code, name, translations } so adding a language means
// adding one file and listing it here.
const LANGUAGE_MODULES = [
  require('./i18n/en'),
  require('./i18n/id'),
  require('./i18n/ja'),
  require('./i18n/ko'),
  require('./i18n/zh-Hans'),
  require('./i18n/es')
];

const LANGUAGES = LANGUAGE_MODULES.map(({ code, name }) => ({ code, name }));

// Rebuild the key -> { lang: text } shape used by main.js and the tests.
const TRANSLATIONS = {};
for (const { code, translations } of LANGUAGE_MODULES) {
  for (const [key, value] of Object.entries(translations)) {
    if (!Object.prototype.hasOwnProperty.call(TRANSLATIONS, key)) {
      TRANSLATIONS[key] = {};
    }
    TRANSLATIONS[key][code] = value;
  }
}

function t(lang, key) {
  const code = LANGUAGES.some((l) => l.code === lang) ? lang : 'en';
  const row = TRANSLATIONS[key];
  if (!row) return key;
  return row[code] || row.en || key;
}

module.exports = { LANGUAGES, TRANSLATIONS, t };
