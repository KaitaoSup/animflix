import { describe, test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';

const read = f => fs.readFileSync(`public/js/${f}`, 'utf8');
const MAGNET = 'magnet:?xt=urn:btih:abc';
const files = [1, 2, 3].map(n => ({ id: n, episode: n, name: `E${n}.mkv`, label: `Épisode ${n}` }));
const flush = async () => { for (let i = 0; i < 5; i++) await new Promise(r => setImmediate(r)); };

// Lecteur réel (streaming, contrôles, enchaînement, historique), sur l'épisode 1 d'un pack de 3
async function load() {
  const store = new Map();
  const elements = {};
  const el = () => ({
    style: {}, dataset: {}, listeners: {}, value: '', textContent: '',
    classList: { add() {}, remove() {}, toggle() {} },
    addEventListener(n, fn) { (this.listeners[n] ||= []).push(fn); }, appendChild() {}, setAttribute() {}
  });
  // Comme un navigateur : la position ne repasse à 0 qu'au changement de source
  const video = Object.assign(el(), { currentTime: 0, play: async () => {} });
  Object.defineProperty(video, 'src', { set() { this.currentTime = 0; } });
  elements.videoPlayer = video;

  const ctx = vm.createContext({
    console: { log() {}, warn() {}, error() {} }, setTimeout: () => 1, clearTimeout() {}, setInterval: () => 1, clearInterval() {},
    localStorage: { getItem: k => store.get(k) ?? null, setItem: (k, v) => store.set(k, String(v)), removeItem: k => store.delete(k) },
    document: { readyState: 'loading', visibilityState: 'visible', getElementById: id => (elements[id] ||= el()), querySelectorAll: () => [], querySelector: () => null, createElement: el, addEventListener() {} },
    addEventListener() {}, location: { hostname: 'localhost' }, navigator: {}, URLSearchParams,
    fetch: async () => ({ ok: true, json: async () => ({}) })
  });
  ctx.window = ctx;
  for (const f of ['app.js', 'history.js', 'anilist/core.js', 'anilist/tracking.js', 'player/controls.js', 'player/next-episode.js', 'player/streaming.js']) {
    // Les exports de fin de fichier citent des fonctions d'autres scripts, absentes ici
    try { vm.runInContext(read(f), ctx); } catch (e) { if (e.name !== 'ReferenceError') throw e; }
  }
  for (const f of ['hideAniSkipButton', 'updateAniSkipButton', 'resetSkippedSegments', 'checkAniSkipForCurrentEpisode', 'updatePlayerTrackButton',
    'startTorrServerP2pPolling', 'updateVlcLinks', 'setupSubtitles', 'showToast', 'resetControlsTimer', 'updateMediaSessionPositionState']) ctx[f] = () => {};
  Object.assign(ctx, { getSkipSegmentAt: () => null, aniSkipNeedsRefresh: () => false });

  let releaseToken = () => {};
  ctx.ensureMediaToken = () => new Promise(r => { releaseToken = () => r(null); });
  const run = code => vm.runInContext(code, ctx);
  run(`currentAnimeItem = { titre: 'Anime S01E01-03', lienMagnet: '${MAGNET}', animeName: 'Anime' }; currentDetectedEpisode = 1;`);
  ctx._currentPackFiles = files;

  const player = {
    ctx, run, video,
    attach: async () => { releaseToken(); await flush(); },
    tick: () => ctx.updatePlayerProgress(),
    popup: () => elements.playerNextEpOverlay?.style.display === 'flex',
    history: () => JSON.parse(store.get('animflix_playback_history') || '[]')
  };
  ctx.startStreamingInPlayer(MAGNET, 'Anime', '', 1, 0);
  await player.attach();
  return player;
}

describe('Changement d\'épisode — position de l\'ancien flux', () => {
  test('l\'enchaînement ne repropose pas aussitôt l\'épisode d\'après', async () => {
    const p = await load();
    p.video.currentTime = 1420;
    p.tick();
    assert.equal(p.popup(), true);

    p.ctx.playNextEpisodeNow();
    assert.equal(p.popup(), false);
    p.tick(); // timeupdate de l'ancien flux pendant l'attente du nouveau
    assert.equal(p.popup(), false);
    await p.attach();
    p.tick();
    assert.equal(p.popup(), false);
    assert.equal(p.run('currentDetectedEpisode'), 2);

    // Toujours actif à la fin de l'épisode suivant
    p.video.currentTime = 1420;
    p.tick();
    assert.equal(p.popup(), true);
  });

  test('l\'épisode qui démarre n\'est pas enregistré comme déjà vu', async () => {
    const p = await load();
    p.video.currentTime = 1420;
    p.ctx.playNextPackEpisode(files[1]);
    p.run('lastPlaybackSaveTime = 0');
    p.tick();
    await p.attach();
    assert.equal(p.history().some(h => h.fileIndex === 2), false);
  });

  test('un saut hors tampon n\'ajoute pas l\'ancienne position à la cible', async () => {
    const p = await load();
    p.video.currentTime = 620;
    p.ctx.seekVideoTo(800, true);
    assert.equal(p.popup(), false); // 620 + 800 = 23:40, presque la fin
    p.video.currentTime = 620;
    p.tick();
    assert.equal(p.popup(), false);
  });

  test('fin de l\'ancien flux après le lancement du suivant : ignorée', async () => {
    const p = await load();
    p.video.currentTime = 1420;
    const ended = p.video.onended();
    p.ctx.playNextPackEpisode(files[1]);
    await ended;
    await p.attach();
    assert.equal(p.popup(), false);
  });
});
