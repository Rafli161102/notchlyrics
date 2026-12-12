'use strict';
const assert = require('assert');
const r = require('../romaji-formatter');

let checks = 0;
function check(cond, name) { checks++; assert(cond, name); }

check(r.formatRomajiSpacing('  kimi   ga   hitori ') === 'kimi ga hitori', 'collapse spaces');
check(r.formatRomajiSpacing('kimi , ga hitori !') === 'kimi, ga hitori!', 'punctuation spacing');
check(!r.formatRomajiSpacing('sa i go').includes('  '), 'no double spaces');

check(r.looksMoraSpaced('sa i go ni wa ra tte i ra re ru yo u ni to'), 'mora spaced detect');
check(!r.looksMoraSpaced('saigo ni wa waratte i rareru yō ni to'), 'word spaced not mora');
check(!r.looksMoraSpaced('kimi ga hitori'), 'normal spaced');

// Core samples
check(r.pickRomajiCandidate('sa i go', 'saigo') === 'saigo', 'sa i go -> saigo');
check(r.pickRomajiCandidate('sa i go ni', 'saigo ni') === 'saigo ni', 'sa i go ni -> saigo ni');
check(r.pickRomajiCandidate('kii te kii te kii te', 'kiite kiite kiite') === 'kiite kiite kiite', 'kii te -> kiite');
check(r.pickRomajiCandidate('kimi ga hitori', 'kimi ga hitori') === 'kimi ga hitori', 'kimi ga');
check(r.pickRomajiCandidate('kimi ga hitori', 'kimi ga hitoshi') === 'kimi ga hitori', 'preserve accuracy when readings differ + not clearer');
check(r.pickRomajiCandidate('', 'kimi ga') === 'kimi ga', 'empty source');
check(r.pickRomajiCandidate('kimi ga', '') === 'kimi ga', 'empty generated');

check(r.hasJapanese('君が持ってきた漫画'), 'JP kanji+kana');
check(r.hasJapanese('コーヒー'), 'katakana');
check(!r.hasJapanese('kimi ga hitori'), 'latin');

check(r.phoneticKey('sa i go') === r.phoneticKey('saigo'), 'mora key removes spaces');
check(r.phoneticKey('yō') === r.phoneticKey('yo'), 'macron key base vowel'); // long vowel strength not preserved; just no crash

// Verbal morpheme recombination: remove inserted spaces, never change letters.
check(r.formatRomajiSpacing('kimi ga motte ki ta manga') === 'kimi ga mottekita manga', 'motte ki ta -> mottekita');
check(r.formatRomajiSpacing('matte i ta') === 'matteita', 'matte i ta -> matteita');
check(r.formatRomajiSpacing('ni ta') === 'nita', 'ni ta -> nita');
check(r.formatRomajiSpacing('akirame ta koto no') === 'akirameta koto no', 'akirame ta -> akirameta');
check(r.formatRomajiSpacing('kii te kii te kii te') === 'kiite kiite kiite', 'kii te -> kiite');
check(r.formatRomajiSpacing('kii ta') === 'kiita', 'kii ta -> kiita');
check(r.formatRomajiSpacing('kai te') === 'kaite', 'kai te -> kaite');
check(r.formatRomajiSpacing('tabe te') === 'tabete', 'tabe te -> tabete');
check(r.formatRomajiSpacing('non de') === 'nonde', 'non de -> nonde');
check(r.formatRomajiSpacing('yon de') === 'yonde', 'yon de -> yonde');
check(r.formatRomajiSpacing('hanashi te') === 'hanashite', 'hanashi te -> hanashite');
check(r.formatRomajiSpacing('i ra re ru') === 'irareru', 'i ra re ru -> irareru');
check(r.formatRomajiSpacing('shi te shi ta') === 'shite shita', 'shi te + shi ta');
check(r.formatRomajiSpacing('ki te ki ta') === 'kite kita', 'ki te + ki ta');
check(r.formatRomajiSpacing('kimi ga hitori') === 'kimi ga hitori', 'no false verb recombination');
check(r.formatRomajiSpacing('sa i go') === 'sa i go', 'sa i go left alone by verb rules'); // `pickRomajiCandidate` handles mora spacing

console.log(`Romaji formatter tests passed (${checks} checks)`);
