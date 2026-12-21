import { describe, test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'fs';
import path from 'path';
import vm from 'vm';

const read = (f) => fs.readFileSync(path.join(process.cwd(), f), 'utf8');
const html = read('public/index.html');
const source = read('public/js/settings-sections.js');
const syncSource = read('public/js/sync.js');

const settingsHtml = html.slice(html.indexOf('<div id="settingsModal"'), html.indexOf('<!-- MODAL DE CRÉATION DE PROFIL UTILISATEUR -->'));

// Bloc (.settings-group ou en-tête des profils) qui contient l'élément `id`
function groupOf(id) {
  const at = settingsHtml.indexOf(`id="${id}"`);
  assert.ok(at > 0, `#${id} absent de la modale`);
  const start = Math.max(
    settingsHtml.lastIndexOf('<div class="settings-group', at),
    settingsHtml.lastIndexOf('<div class="settings-profiles-group', at)
  );
  return settingsHtml.slice(start, at);
}

function sectionOf(id) {
  const at = settingsHtml.indexOf(`id="${id}"`);
  const start = settingsHtml.lastIndexOf('<section class="settings-section"', at);
  return settingsHtml.slice(start, at).match(/data-section="([^"]+)"/)[1];
}

describe('Paramètres — sections et repères', () => {
  test('chaque réglage est rangé dans sa section', () => {
    const expected = {
      settingsProfileList: 'general', prefThemeColor: 'general', prefBackgroundTheme: 'general', prefTvMode: 'general',
      prefDefaultStreamMode: 'playback', prefDefaultSpeed: 'playback', prefDefaultVoiceBoost: 'playback',
      prefAniSkipMode: 'playback', prefAutoplayNext: 'playback',
      prefDefaultSearchType: 'sources', prefReleaseGroups: 'sources', prefResolution: 'sources',
      settingsNotifContent: 'notifications',
      prefTorrentSourceMode: 'server', prefTorznabUrl: 'server', nyaaMirrorsList: 'server', settingsServerStatusContent: 'server'
    };
    for (const [id, section] of Object.entries(expected)) assert.equal(sectionOf(id), section, `#${id}`);
  });

  test('repère « Synchronisé » exactement sur les préférences synchronisées par js/sync.js', () => {
    const syncedKeys = [...syncSource.match(/const SYNCED_PREF_KEYS = \[([\s\S]*?)\]/)[1].matchAll(/'([^']+)'/g)].map(m => m[1]);
    const controlForKey = {
      animflix_default_search_type: 'prefDefaultSearchType',
      animflix_aniskip_mode: 'prefAniSkipMode',
      animflix_autoplay_next: 'prefAutoplayNext',
      animflix_pref_release_groups: 'prefReleaseGroups',
      animflix_pref_resolution: 'prefResolution',
      animflix_theme_color: 'prefThemeColor'
    };
    // Réglées ailleurs que dans la fenêtre des paramètres : menu des sous-titres du lecteur, filtre 18+, Découverte
    const outsideSettings = ['animflix_sub_style', 'animflix_show_nsfw', 'animflix_discover_hide_list'];
    assert.deepEqual(syncedKeys.filter(k => !outsideSettings.includes(k)).sort(), Object.keys(controlForKey).sort(),
      'nouvelle préférence synchronisée : lui donner un repère');
    for (const id of Object.values(controlForKey)) assert.match(groupOf(id), /data-scope="synced"/, `#${id}`);

    for (const id of ['prefBackgroundTheme', 'prefTvMode', 'prefDefaultStreamMode', 'prefDefaultSpeed', 'prefDefaultVoiceBoost', 'settingsNotifContent']) {
      assert.match(groupOf(id), /data-scope="device"/, `#${id}`);
    }
    assert.match(groupOf('prefTorrentSourceMode'), /data-scope="server"/);
  });

  test('sans compte connecté, rien n\'est synchronisé : « Cet appareil » partout', () => {
    const ctx = vm.createContext({ window: {}, document: { readyState: 'complete', querySelector: () => null, getElementById: () => null }, sessionStorage: { getItem: () => null, setItem() {} } });
    vm.runInContext(source, ctx);
    assert.equal(ctx.window.settingsScopeLabel('synced', true).text, 'Synchronisé');
    assert.equal(ctx.window.settingsScopeLabel('synced', false).text, 'Cet appareil');
    assert.equal(ctx.window.settingsScopeLabel('server', false).text, 'Tout le serveur');
  });

  test('changer d\'onglet n\'affiche que sa section et retient le choix pour la session', () => {
    const sections = ['general', 'playback', 'sources', 'notifications', 'server'];
    const mk = (section) => ({
      dataset: { section }, hidden: false, tabIndex: 0, attrs: {},
      classList: { on: false, toggle(_, v) { this.on = v; } },
      setAttribute(k, v) { this.attrs[k] = v; }
    });
    const buttons = sections.map(mk);
    const panels = sections.map(mk);
    const store = {};
    const modal = {
      querySelectorAll: (sel) => (sel === '.settings-nav-btn' ? buttons : sel === '.settings-section' ? panels : []),
      querySelector: () => ({ scrollTop: 50 })
    };
    const ctx = vm.createContext({
      window: {},
      document: { readyState: 'complete', querySelector: () => null, getElementById: (id) => (id === 'settingsModal' ? modal : null) },
      sessionStorage: { getItem: (k) => store[k] ?? null, setItem: (k, v) => { store[k] = v; } }
    });
    vm.runInContext(source, ctx);

    ctx.window.showSettingsSection('sources');
    assert.deepEqual(panels.map(p => p.hidden), [true, true, false, true, true]);
    assert.deepEqual(buttons.map(b => b.attrs['aria-selected']), ['false', 'false', 'true', 'false', 'false']);
    assert.equal(store.animflix_settings_section, 'sources');

    ctx.window.showSettingsSection('inconnue');
    assert.equal(panels[0].hidden, false);
  });
});
