import { describe, test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'fs';
import path from 'path';
import vm from 'vm';

const nextEpisodeSource = fs.readFileSync(path.join(process.cwd(), 'public/js/player/next-episode.js'), 'utf8');
const shortcutsSource = fs.readFileSync(path.join(process.cwd(), 'public/js/shortcuts.js'), 'utf8');
const plain = (v) => JSON.parse(JSON.stringify(v));
const flush = () => new Promise(r => setImmediate(r));

const packFiles = [
  { id: 1, episode: 1, label: 'Épisode 1' },
  { id: 2, episode: 2, label: 'Épisode 2' },
  { id: 3, episode: 3, label: 'Épisode 3' }
];

// Lecteur ouvert sur l'épisode `ep` (dans un pack si `pack`), anime AniList de `total` épisodes
function loadPlayer({ ep = 5, pack = null, fileIndex = 1, total = 12, anime = { titre: 'Anime - 05', animeName: 'Anime' }, edges = [] } = {}) {
  const elements = {};
  const el = (id) => (elements[id] ||= {
    id, style: {}, textContent: '', hidden: false, disabled: false, title: '', attrs: {},
    setAttribute(k, v) { this.attrs[k] = v; }
  });
  const calls = { toasts: [], searches: [], streams: [], openAnimePage: [], closeDetail: 0 };

  const ctx = vm.createContext({
    window: { _currentPlayingEpisodeKey: 'ep-key', _currentPackFiles: pack, _currentAnimePageId: null },
    document: { getElementById: el, querySelectorAll: () => [] },
    localStorage: { getItem: () => null },
    console: { log() {}, warn() {} },
    setInterval: () => 1,
    clearInterval: () => {},
    currentAnimeItem: anime,
    currentDetectedEpisode: ep,
    currentActiveFileIndex: fileIndex,
    currentActiveMagnet: 'magnet:?xt=urn:btih:abc',
    currentStreamOffset: 0,
    currentAnilistMedia: { id: 1, episodes: total },
    TORR_HOST: 'localhost',
    showToast: (msg) => calls.toasts.push(msg),
    getAnimeDetails: () => ({ animeName: 'Anime' }),
    closeDetailView: () => { calls.closeDetail++; },
    executeSearchForAnime: (q, info) => calls.searches.push({ q, nextEp: info.nextEp, autoPlayDirect: info.autoPlayDirect }),
    setCurrentEpisode: (n) => { ctx.currentDetectedEpisode = n; },
    updateVlcLinks: () => {},
    startStreamingInPlayer: (magnet, titre, url, index) => calls.streams.push(index),
    callAnilistGraphQL: async () => ({ Media: { relations: { edges } } }),
    openAnimePage: async (id) => { calls.openAnimePage.push(id); ctx.window._currentAnimePageId = id; },
    playAnimeEpisode: () => {}
  });
  vm.runInContext(nextEpisodeSource, ctx);
  return { ctx, elements, calls };
}

describe('Épisode précédent / suivant — cible', () => {
  test('dans un pack : fichier voisin du même torrent', () => {
    const { ctx } = loadPlayer({ ep: 2, pack: packFiles, fileIndex: 2 });
    assert.deepEqual(plain(ctx.resolvePreviousEpisodeTarget()), { kind: 'pack', file: packFiles[0], label: 'Épisode 1' });
    assert.equal(ctx.resolveNextEpisodeTarget().file.id, 3);
  });

  test('premier épisode d\'un pack : pas de précédent (ni recherche d\'un épisode 0)', () => {
    const { ctx } = loadPlayer({ ep: 1, pack: packFiles, fileIndex: 1 });
    assert.equal(ctx.resolvePreviousEpisodeTarget(), null);
  });

  test('pack qui commence plus loin : recherche de l\'épisode d\'avant', () => {
    const lateFiles = [{ id: 1, episode: 13, label: 'Épisode 13' }, { id: 2, episode: 14, label: 'Épisode 14' }];
    const { ctx } = loadPlayer({ ep: 13, pack: lateFiles, fileIndex: 1, total: 24 });
    assert.deepEqual(plain(ctx.resolvePreviousEpisodeTarget()), { kind: 'search', epNum: 12, label: 'Épisode 12' });
  });

  test('épisode seul : recherche de l\'épisode voisin ; rien avant le 1', () => {
    assert.deepEqual(plain(loadPlayer({ ep: 5 }).ctx.resolvePreviousEpisodeTarget()), { kind: 'search', epNum: 4, label: 'Épisode 4' });
    assert.equal(loadPlayer({ ep: 1 }).ctx.resolvePreviousEpisodeTarget(), null);
    assert.equal(loadPlayer({ ep: 5, anime: null }).ctx.resolvePreviousEpisodeTarget(), null);
  });
});

describe('Épisode précédent / suivant — lecture', () => {
  test('précédent hors pack : recherche automatique de l\'épisode N-1', async () => {
    const { ctx, calls } = loadPlayer({ ep: 5 });
    await ctx.playPreviousEpisode();
    assert.deepEqual(plain(calls.searches), [{ q: 'Anime', nextEp: 4, autoPlayDirect: true }]);
    assert.equal(calls.closeDetail, 1);
  });

  test('suivant dans un pack : bascule directe sur le fichier suivant', async () => {
    const { ctx, calls } = loadPlayer({ ep: 2, pack: packFiles, fileIndex: 2 });
    await ctx.playNextEpisodeDirect();
    assert.deepEqual(plain(calls.streams), [3]);
    assert.equal(ctx.currentDetectedEpisode, 3);
  });

  test('suivant au dernier épisode : saison suivante si elle existe, sinon un message', async () => {
    const sequel = { relationType: 'SEQUEL', node: { id: 2, type: 'ANIME', format: 'TV', status: 'FINISHED', title: { english: 'Anime 2' } } };
    const withSequel = loadPlayer({ ep: 12, total: 12, edges: [sequel] });
    await withSequel.ctx.playNextEpisodeDirect();
    await flush();
    assert.deepEqual(plain(withSequel.calls.openAnimePage), [2]);

    const noSequel = loadPlayer({ ep: 12, total: 12 });
    await noSequel.ctx.playNextEpisodeDirect();
    assert.equal(noSequel.calls.openAnimePage.length, 0);
    assert.match(noSequel.calls.toasts.at(-1), /dernier épisode/);
  });

  test('précédent au premier épisode : message, aucune recherche', async () => {
    const { ctx, calls } = loadPlayer({ ep: 1 });
    await ctx.playPreviousEpisode();
    assert.equal(calls.searches.length, 0);
    assert.match(calls.toasts.at(-1), /Pas d'épisode précédent/);
  });
});

describe('Épisode précédent / suivant — boutons', () => {
  test('grisés sans épisode voisin, libellés avec l\'épisode visé', () => {
    const { ctx, elements } = loadPlayer({ ep: 1 });
    ctx.refreshEpisodeNavButtons();
    assert.equal(elements.playerPrevEpBtn.disabled, true);
    assert.equal(elements.playerPrevEpBtn.hidden, false);
    assert.equal(elements.playerNextEpBtn.disabled, false);
    assert.equal(elements.playerNextEpBtn.title, 'Épisode 2 [Maj+N]');
  });

  test('dernier épisode : « Saison suivante » ; hors anime : masqués', () => {
    const last = loadPlayer({ ep: 12, total: 12 });
    last.ctx.refreshEpisodeNavButtons();
    assert.equal(last.elements.playerNextEpBtn.title, 'Saison suivante [Maj+N]');

    const none = loadPlayer({ anime: null });
    none.ctx.refreshEpisodeNavButtons();
    assert.equal(none.elements.playerPrevEpBtn.hidden, true);
    assert.equal(none.elements.playerNextEpBtn.hidden, true);
  });
});

describe('Raccourcis Maj+N / Maj+P', () => {
  function loadShortcuts() {
    const calls = [];
    const listeners = {};
    const ctx = vm.createContext({
      window: { addEventListener: (type, fn) => { listeners[type] = fn; } },
      document: {
        getElementById: (id) => (id === 'detailView' ? { style: { display: 'block' } } : null),
        activeElement: null,
        fullscreenElement: null
      },
      playPreviousEpisode: () => calls.push('prev'),
      playNextEpisodeDirect: () => calls.push('next'),
      toggleAudioNormalization: () => calls.push('normalize'),
      togglePictureInPicture: () => calls.push('pip'),
      showToast: () => {}
    });
    vm.runInContext(shortcutsSource, ctx);
    const press = (key, shiftKey = false) => listeners.keydown({
      key, code: 'Key' + key.toUpperCase(), shiftKey, ctrlKey: false, metaKey: false, altKey: false,
      target: { tagName: 'BODY' }, preventDefault() {}, stopPropagation() {}
    });
    return { calls, press };
  }

  test('Maj+N / Maj+P changent d\'épisode ; N et P gardent boost vocal et image dans l\'image', () => {
    const { calls, press } = loadShortcuts();
    press('N', true);
    press('P', true);
    press('n');
    press('p');
    assert.deepEqual(calls, ['next', 'prev', 'normalize', 'pip']);
  });
});
