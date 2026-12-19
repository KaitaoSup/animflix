import { describe, test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';

// quick-settings.js est un script de navigateur : on l'exécute avec un document factice
function loadQuickSettings() {
  const ctx = {
    window: {},
    document: { addEventListener() {}, getElementById: () => null },
    escapeHtml: s => String(s)
  };
  vm.createContext(ctx);
  vm.runInContext(fs.readFileSync('public/js/player/quick-settings.js', 'utf8'), ctx);
  // Les tableaux créés dans le contexte vm n'ont pas le même prototype : on les recopie
  const readSelectOptions = sel => JSON.parse(JSON.stringify(ctx.window.readSelectOptions(sel)));
  return { readSelectOptions };
}

const fakeSelect = (value, options) => ({
  value,
  options: options.map(([v, text, disabled = false]) => ({ value: v, textContent: text, disabled }))
});

describe('Menu ⚙️ du lecteur', () => {
  test('le bouton est dans la zone affichée en plein écran (#playerVideoWrapper), pas sous la vidéo', () => {
    const html = fs.readFileSync('public/index.html', 'utf8');
    const wrapperAt = html.indexOf('id="playerVideoWrapper"');
    const btnAt = html.indexOf('id="playerSettingsBtn"');
    const barBelowAt = html.indexOf('class="player-controls-bar"');
    assert.ok(wrapperAt > 0 && btnAt > wrapperAt && btnAt < barBelowAt);
  });

  test('reprend les pistes du <select> et marque la piste choisie', () => {
    const { readSelectOptions } = loadQuickSettings();
    const opts = readSelectOptions(fakeSelect('2', [['0', 'Français (Signs)'], ['2', ' Français (Full) '], ['-1', 'Désactivés']]));
    assert.deepEqual(opts.map(o => [o.value, o.label, o.selected]), [
      ['0', 'Français (Signs)', false],
      ['2', 'Français (Full)', true],
      ['-1', 'Désactivés', false]
    ]);
  });

  test('ignore les lignes d\'attente « Analyse… ⏳ » et les options désactivées', () => {
    const { readSelectOptions } = loadQuickSettings();
    assert.deepEqual(readSelectOptions(fakeSelect('-1', [['-1', 'Analyse des pistes... ⏳']])), []);
    assert.equal(readSelectOptions(fakeSelect('', [['', 'Auto'], ['1', 'Piste 2', true]])).length, 1);
    assert.deepEqual(readSelectOptions(null), []);
  });
});
