import { describe, test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';

const read = f => fs.readFileSync(`public/js/${f}`, 'utf8');
const PACK = 'Re ZERO -Starting Life in Another World- S02E01-13 MULTi 1080p WEB x264 AAC -Tsundere-Raws (CR)';
const MAGNET = 'magnet:?xt=urn:btih:abc';
const files = Array.from({ length: 13 }, (_, i) => ({ id: i + 1, episode: i + 1, name: `S02E${i + 1}.mkv`, label: `Épisode ${i + 1}` }));
const flush = async () => { for (let i = 0; i < 5; i++) await new Promise(r => setImmediate(r)); };

// Lecteur (search.js + tracking.js + history.js) avec un AniList et un serveur simulés
function load({ packFiles = files, entry = { progress: 3, status: 'CURRENT' }, history = [] } = {}) {
  const store = new Map([['animflix_playback_history', JSON.stringify(history)]]);
  const elements = {};
  const el = () => ({
    style: {}, dataset: {}, innerText: '', innerHTML: '', listeners: {}, currentTime: 0,
    classList: { add() {}, remove() {}, toggle() {} },
    addEventListener(n, fn) { this.listeners[n] = fn; }, appendChild() {}, setAttribute() {}
  });
  const saved = [];
  const streams = [];
  const ctx = vm.createContext({
    console: { log() {}, warn() {}, error() {} }, setTimeout: () => 1, clearTimeout() {}, setInterval: () => 1, clearInterval() {},
    localStorage: { getItem: k => store.get(k) ?? null, setItem: (k, v) => store.set(k, String(v)), removeItem: k => store.delete(k) },
    document: { readyState: 'loading', getElementById: id => (elements[id] ||= el()), querySelectorAll: () => [], querySelector: () => null, createElement: el, addEventListener() {} },
    addEventListener() {}, scrollTo() {}, location: { hostname: 'localhost' }, navigator: {}, URLSearchParams,
    fetch: async () => ({ json: async () => ({ isMultiFile: !!packFiles, files: packFiles || [] }) })
  });
  ctx.window = ctx;
  vm.runInContext(read('anilist/core.js'), ctx);
  for (const f of ['app.js', 'history.js', 'anilist/watching.js', 'anilist/tracking.js', 'search.js']) {
    // Les exports de fin de fichier citent des fonctions d'autres scripts, absentes ici
    try { vm.runInContext(read(f), ctx); } catch (e) { if (e.name !== 'ReferenceError') throw e; }
  }
  Object.assign(ctx, {
    getAnilistToken: () => 'token', escapeHtml: String, showToast() {}, posterFallback: () => '', openInVlc() {}, ensureMediaToken: async () => null,
    getCurrentStreamMode: () => 'direct', updateFavoriteButtonState() {},
    startStreamingInPlayer: (m, t, index) => { ctx.__magnet = m; vm.runInContext('currentActiveMagnet = __magnet', ctx); streams.push(index); },
    callAnilistGraphQL: async (q, v) => {
      if (!q.includes('SaveMediaListEntry')) return { Media: { id: 108632, episodes: 13, title: {}, mediaListEntry: entry && { ...entry } } };
      saved.push({ progress: v.progress, status: v.status });
      return { SaveMediaListEntry: { progress: v.progress, status: v.status } };
    }
  });
  ctx.setupVideoPlayerTracking();
  return {
    ctx, saved, streams, elements,
    episode: () => vm.runInContext('currentDetectedEpisode', ctx),
    history: () => JSON.parse(store.get('animflix_playback_history')),
    open: async (anime, index) => { ctx.openAnimeDetail({ titre: PACK, lienMagnet: MAGNET, ...anime }, index, 0); await flush(); },
    end: async () => { elements.videoPlayer.listeners.ended(); await flush(); }
  };
}

describe('Suivi AniList dans un pack « S02E01-13 »', () => {
  test('fichier ouvert directement : son épisode est suivi, pas le dernier de la plage', async () => {
    const p = load();
    await p.open({}, 4);
    assert.equal(p.episode(), 4);
    assert.deepEqual(p.streams, [4]);
    assert.match(p.elements.detailAnilistSection.innerHTML, /Marquer Ép\. 4 vu/);
    await p.end();
    assert.deepEqual(p.saved, [{ progress: 4, status: 'CURRENT' }]);
  });

  test('pack ouvert depuis la recherche : commence à l\'épisode 1', async () => {
    const p = load();
    await p.open({}, 1);
    assert.equal(p.episode(), 1);
    assert.deepEqual(p.streams, [1]);
  });

  test('nouvelle synchro AniList pendant la lecture : l\'épisode ne change pas', async () => {
    const p = load();
    await p.open({}, 5);
    await p.ctx.syncAnilistForDetail({ titre: PACK, lienMagnet: MAGNET });
    assert.equal(p.episode(), 5);
  });

  test('liste des fichiers indisponible : rien n\'est enregistré automatiquement', async () => {
    const p = load({ packFiles: null });
    await p.open({}, 4);
    await p.end();
    assert.deepEqual(p.saved, []);
  });

  test('épisode seul : suivi comme avant', async () => {
    const p = load({ packFiles: null });
    await p.open({ titre: '[SubsPlease] Frieren - 08 (1080p)' }, 1);
    await p.end();
    assert.deepEqual(p.saved, [{ progress: 8, status: 'CURRENT' }]);
  });

  test('revoir un épisode ne fait pas reculer ; corriger à la main rouvre la série', async () => {
    const p = load({ entry: { progress: 13, status: 'COMPLETED' } });
    await p.open({}, 4);
    await p.end();
    assert.deepEqual(p.saved, []);
    await p.ctx.setAnilistProgress(4);
    assert.deepEqual(p.saved, [{ progress: 4, status: 'CURRENT' }]);
  });

  test('historique déjà faussé : corrigé à l\'ouverture du pack', async () => {
    const p = load({ history: [
      { key: 'abc_f4', episode: 'Épisode 13', updatedAt: 200, completed: true },
      { key: 'abc_f3', episode: 'Épisode 3', updatedAt: 100, completed: true },
      { key: 'other_f4', episode: 'Épisode 13', updatedAt: 50, completed: true }
    ] });
    await p.open({}, 5);
    assert.deepEqual(p.history().map(h => [h.key, h.episode, h.updatedAt]),
      [['abc_f4', 'Épisode 4', 201], ['abc_f3', 'Épisode 3', 100], ['other_f4', 'Épisode 13', 50]]);
  });
});
