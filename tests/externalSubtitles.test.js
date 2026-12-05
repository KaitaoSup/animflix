import { describe, test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'fs';
import path from 'path';
import vm from 'vm';

const read = (p) => fs.readFileSync(path.join(process.cwd(), p), 'utf8');
const plain = (x) => JSON.parse(JSON.stringify(x));

// external.js dans un contexte isolé ; parseVttTime vient de vtt.js (même règle que le lecteur)
function loadExternal() {
  const ctx = vm.createContext({
    window: {},
    document: { readyState: 'complete', getElementById: () => null, addEventListener() {} },
    TextDecoder
  });
  const vtt = read('public/js/subtitles/vtt.js');
  const parseVttTimeSrc = vtt.slice(vtt.indexOf('function parseVttTime'), vtt.indexOf('// Déclenchement sécurisé'));
  vm.runInContext(parseVttTimeSrc, ctx);
  vm.runInContext(read('public/js/subtitles/external.js'), ctx);
  return ctx;
}

describe('Sous-titres externes : lecture des fichiers', () => {
  const lib = loadExternal();

  test('SRT : virgules des horodatages, balises <font> retirées, {\\an8} en haut', () => {
    const srt = '1\r\n00:00:01,500 --> 00:00:03,000\r\n<font color="#fff">Bonjour</font>\r\n\r\n' +
      '2\r\n00:01:02,250 --> 00:01:04,000\r\n{\\an8}Panneau\r\n';
    const { isAss, cues } = lib.parseExternalSubtitle('ep01.fr.srt', srt);
    assert.equal(isAss, false);
    assert.deepEqual(plain(cues), [
      { rawStart: 1.5, rawEnd: 3, text: 'Bonjour', isTop: false, explicitAlign: null },
      { rawStart: 62.25, rawEnd: 64, text: 'Panneau', isTop: true, explicitAlign: null }
    ]);
  });

  test('VTT : en-tête ignoré, réplique sur deux lignes conservée', () => {
    const vtt = 'WEBVTT\n\n00:00:05.000 --> 00:00:07.000\n- Salut !\n- Ça va ?\n';
    const { cues } = lib.parseExternalSubtitle('a.vtt', vtt);
    assert.equal(cues.length, 1);
    assert.equal(cues[0].text, '- Salut !\n- Ça va ?');
  });

  test('ASS : champ texte avec virgules, italique, \\N, dessins ignorés, ordre chronologique', () => {
    const ass = [
      '[Script Info]', 'Title: test', '', '[Events]',
      'Format: Layer, Start, End, Style, Name, MarginL, MarginR, MarginV, Effect, Text',
      'Dialogue: 0,0:00:10.00,0:00:12.50,Default,,0,0,0,,{\\i1}Oui{\\i0}, bien sûr\\Nd’accord',
      'Dialogue: 0,0:00:02.00,0:00:03.00,Sign,,0,0,0,,{\\an8\\pos(10,10)}Gare',
      'Dialogue: 0,0:00:04.00,0:00:05.00,Draw,,0,0,0,,{\\p1}m 0 0 l 10 10'
    ].join('\n');
    const { isAss, cues } = lib.parseExternalSubtitle('ep.ass', ass);
    assert.equal(isAss, true);
    assert.deepEqual(plain(cues), [
      { rawStart: 2, rawEnd: 3, text: 'Gare', isTop: true, explicitAlign: null },
      { rawStart: 10, rawEnd: 12.5, text: '<i>Oui</i>, bien sûr\nd’accord', isTop: false, explicitAlign: null }
    ]);
  });

  test('fichier Windows-1252 (accents) relu correctement', () => {
    const bytes = Uint8Array.from([0x45, 0x6c, 0x6c, 0x65, 0x20, 0xe9, 0x74, 0xe9]); // « Elle été »
    assert.equal(lib.decodeSubtitleBytes(bytes.buffer), 'Elle été');
    const utf8 = new TextEncoder().encode('﻿Déjà');
    assert.equal(lib.decodeSubtitleBytes(utf8.buffer), 'Déjà');
  });
});
