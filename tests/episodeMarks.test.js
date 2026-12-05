import { describe, test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'fs';
import path from 'path';
import vm from 'vm';
import { isValidNamespace } from '../src/services/syncStore.js';

const read = (p) => fs.readFileSync(path.join(process.cwd(), p), 'utf8');
const plain = (x) => JSON.parse(JSON.stringify(x));

function makeStorage(initial = {}) {
  const store = { ...initial };
  return {
    store,
    getItem: k => (k in store ? store[k] : null),
    setItem: (k, v) => { store[k] = String(v); },
    removeItem: k => { delete store[k]; }
  };
}

function loadMarks({ storage = {}, profileId = 'default' } = {}) {
  const localStorage = makeStorage(storage);
  let syncs = 0;
  const ctx = vm.createContext({
    localStorage,
    window: {},
    getActiveProfile: () => ({ id: profileId }),
    scheduleCloudSync: () => { syncs++; },
    JSON, Math, Number, String, Array, Date
  });
  vm.runInContext(read('public/js/anilist/episode-marks.js'), ctx);
  return { ctx, localStorage, syncs: () => syncs };
}

describe('Épisodes marqués vus / non vus', () => {
  const { ctx } = loadMarks();

  test('marquer vu l’épisode N : progression = N (les précédents sont vus)', () => {
    const e = ctx.computeEpisodeMark(null, 42, 5, true, 0, 1000);
    assert.deepEqual(plain(e), { key: '42', mediaId: 42, progress: 5, clearFrom: null, clearAt: null, updatedAt: 1000 });
  });

  test('marquer vu un épisode déjà couvert ne fait pas reculer la progression', () => {
    const e = ctx.computeEpisodeMark(null, 42, 3, true, 8, 1000);
    assert.equal(e.progress, 8);
  });

  test('marquer non vu l’épisode N : progression N − 1 et historique ≥ N annulé', () => {
    const e = ctx.computeEpisodeMark({ key: '42', mediaId: 42, progress: 8 }, 42, 4, false, 8, 2000);
    assert.equal(e.progress, 3);
    assert.equal(e.clearFrom, 4);
    assert.equal(e.clearAt, 2000);
  });

  test('non vu au-delà de la progression : la progression ne bouge pas', () => {
    const e = ctx.computeEpisodeMark(null, 42, 9, false, 3, 2000);
    assert.equal(e.progress, 3);
    assert.equal(e.clearFrom, 9);
  });

  test('re-marquer vu après un « non vu » réduit la plage annulée', () => {
    const cleared = ctx.computeEpisodeMark(null, 42, 4, false, 8, 2000);
    const e = ctx.computeEpisodeMark(cleared, 42, 6, true, 3, 3000);
    assert.equal(e.progress, 6);
    assert.equal(e.clearFrom, 7);
  });

  test('l’historique terminé avant le « non vu » est ignoré, pas celui d’après', () => {
    const mark = { clearFrom: 4, clearAt: 2000 };
    assert.equal(ctx.isHistoryClearedByMark(mark, 5, { updatedAt: 1500 }), true);
    assert.equal(ctx.isHistoryClearedByMark(mark, 5, { updatedAt: 2500 }), false);
    assert.equal(ctx.isHistoryClearedByMark(mark, 3, { updatedAt: 1500 }), false);
    assert.equal(ctx.isHistoryClearedByMark(null, 5, { updatedAt: 1500 }), false);
  });

  test('enregistrement par profil, une entrée par anime, synchro demandée', () => {
    const { ctx: c, localStorage, syncs } = loadMarks({ profileId: 'kid1' });
    c.saveEpisodeMark(c.computeEpisodeMark(null, 7, 2, true, 0, 1));
    c.saveEpisodeMark(c.computeEpisodeMark(c.getEpisodeMark(7), 7, 5, true, 2, 2));
    const stored = JSON.parse(localStorage.store.animflix_episode_marks_kid1);
    assert.equal(stored.length, 1);
    assert.equal(stored[0].progress, 5);
    assert.equal(c.getEpisodeMark(7).progress, 5);
    assert.equal(c.getEpisodeMark(8), null);
    assert.equal(syncs(), 2);
  });

  test('l’espace de synchronisation marks:<profil> est accepté par le serveur', () => {
    assert.equal(isValidNamespace('marks:default'), true);
    assert.equal(isValidNamespace('marks:kid_1'), true);
    assert.equal(isValidNamespace('marks:'), false);
  });
});
