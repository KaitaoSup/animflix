import { describe, test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';

// continue-watching.js est un script de navigateur : on l'exécute dans un contexte vm
function loadModule() {
  const ctx = { window: {} };
  vm.createContext(ctx);
  vm.runInContext(fs.readFileSync('public/js/continue-watching.js', 'utf8'), ctx);
  // Les objets créés dans le contexte vm n'ont pas le même prototype : on les recopie
  const group = (history, opts) => JSON.parse(JSON.stringify(ctx.window.groupContinueWatching(history, opts)));
  return { group, findWatchingIdByTitle: ctx.window.findWatchingIdByTitle };
}

const { group, findWatchingIdByTitle } = loadModule();
const entry = (key, animeName, episode, extra = {}) => ({
  key, animeName, episode, season: 'Saison 1', currentTime: 0, duration: 1440, progressPct: 0, completed: false, updatedAt: 0, ...extra
});
const ids = { frieren: 154587, 'dandadan': 171018 };
const resolveAnilistId = name => ids[String(name).toLowerCase()] || null;

describe('« Continuer » : une carte par anime', () => {
  test('plusieurs épisodes d\'un même anime → une seule carte, sur le plus récent', () => {
    const groups = group([
      entry('a_f1', 'Frieren', 'Épisode 1', { completed: true, updatedAt: 100 }),
      entry('a_f2', 'Frieren', 'Épisode 2', { completed: true, updatedAt: 200 }),
      entry('b_f1', 'Dandadan', 'Épisode 4', { currentTime: 300, progressPct: 21, updatedAt: 150 }),
      entry('a_f3', 'Frieren', 'Épisode 3', { currentTime: 600, progressPct: 42, updatedAt: 300 })
    ], { resolveAnilistId });
    assert.deepEqual(groups.map(g => g.key), ['al:154587', 'al:171018']);
    assert.equal(groups[0].latest.key, 'a_f3');
    assert.equal(groups[0].episodeCount, 3);
  });

  test('épisode entamé → reprise à la position ; terminé → épisode suivant', () => {
    const [resume] = group([entry('a', 'Frieren', 'Épisode 3', { currentTime: 600, progressPct: 42, updatedAt: 1 })], { resolveAnilistId });
    assert.deepEqual(resume.action, { type: 'resume', ep: 3, time: 600, pct: 42 });

    const [next] = group([entry('a', 'Frieren', 'Épisode 3', { completed: true, currentTime: 1400, updatedAt: 1 })], { resolveAnilistId });
    assert.deepEqual(next.action, { type: 'next', ep: 4 });
  });

  test('l\'épisode suivant tient compte de la progression AniList plus avancée', () => {
    const watching = [{ progress: 7, media: { id: 154587, status: 'FINISHED', episodes: 28 } }];
    const [g] = group([entry('a', 'Frieren', 'Épisode 3', { completed: true, updatedAt: 1 })], { resolveAnilistId, watching });
    assert.deepEqual(g.action, { type: 'next', ep: 8 });
  });

  test('épisode suivant pas encore diffusé → compte à rebours ; série finie → « finished »', () => {
    const airing = [{ progress: 5, media: { id: 171018, status: 'RELEASING', episodes: 12, nextAiringEpisode: { episode: 6, airingAt: 1900000000 } } }];
    const [upcoming] = group([entry('b', 'Dandadan', 'Épisode 5', { completed: true, updatedAt: 1 })], { resolveAnilistId, watching: airing });
    assert.deepEqual(upcoming.action, { type: 'upcoming', ep: 6, airingAt: 1900000000 });

    const done = [{ progress: 12, media: { id: 171018, status: 'FINISHED', episodes: 12 } }];
    const [finished] = group([entry('b', 'Dandadan', 'Épisode 12', { completed: true, updatedAt: 1 })], { resolveAnilistId, watching: done });
    assert.equal(finished.action.type, 'finished');
  });

  test('série finie sortie de la liste « En cours » : la fiche AniList suffit à ne pas proposer d\'épisode en trop', () => {
    const medias = { 171018: { id: 171018, status: 'FINISHED', episodes: 13, nextAiringEpisode: null } };
    const action = ep => group([entry('b', 'Dandadan', `Épisode ${ep}`, { completed: true, updatedAt: 1 })], { resolveAnilistId, medias })[0].action;
    assert.equal(action(13).type, 'finished');
    assert.deepEqual(action(12), { type: 'next', ep: 13 });
    // Numérotation absolue : la fiche ne correspond pas, on ne masque rien
    assert.deepEqual(action(14), { type: 'next', ep: 15 });
  });

  test('la fiche manquante est chargée une seule fois, puis la carte de la série finie disparaît', async () => {
    const store = { 'anilist_map_re zero': '108632' };
    let calls = 0;
    let renders = 0;
    const ctx = {
      window: {},
      console,
      localStorage: { getItem: k => store[k] ?? null, setItem: (k, v) => { store[k] = String(v); } },
      getPlaybackHistory: () => [entry('r13', 'Re ZERO', 'Épisode 13', { completed: true, updatedAt: 1 })],
      callAnilistGraphQL: async (query, { ids }) => {
        calls++;
        return { Page: { media: ids.map(id => ({ id, status: 'FINISHED', episodes: 13, nextAiringEpisode: null })) } };
      },
      renderHomeScreen: () => { renders++; }
    };
    vm.createContext(ctx);
    vm.runInContext(fs.readFileSync('public/js/continue-watching.js', 'utf8'), ctx);
    assert.equal(ctx.window.getContinueWatchingGroups()[0].action.ep, 14);
    await ctx.window.refreshContinueMedias();
    assert.equal(ctx.window.getContinueWatchingGroups().length, 0);
    await ctx.window.refreshContinueMedias();
    assert.deepEqual([calls, renders], [1, 1]);
  });

  test('sans correspondance AniList : regroupement par nom et saison', () => {
    const groups = group([
      entry('x1', 'Some Show', 'Épisode 1', { completed: true, updatedAt: 1 }),
      entry('x2', 'some  show', 'Épisode 2', { completed: true, updatedAt: 2 }),
      entry('y1', 'Some Show', 'Épisode 1', { season: 'Saison 2', updatedAt: 3 })
    ], { resolveAnilistId });
    assert.equal(groups.length, 2);
    assert.deepEqual(groups.find(g => g.latest.key === 'x2').action, { type: 'next', ep: 3 });
  });

  test('« Retirer de Continuer » masque l\'anime jusqu\'au prochain visionnage', () => {
    const history = [entry('a', 'Frieren', 'Épisode 3', { completed: true, updatedAt: 100 })];
    assert.equal(group(history, { resolveAnilistId, hidden: { 'al:154587': 150 } }).length, 0);
    history.push(entry('a4', 'Frieren', 'Épisode 4', { currentTime: 60, updatedAt: 200 }));
    assert.equal(group(history, { resolveAnilistId, hidden: { 'al:154587': 150 } }).length, 1);
  });

  test('film ou épisode sans numéro terminé → « revoir »', () => {
    const [g] = group([entry('m', 'Un film', 'Film', { completed: true, updatedAt: 1 })], { resolveAnilistId });
    assert.equal(g.action.type, 'rewatch');
  });

  test('nom de torrent sans correspondance connue → retrouvé dans la liste AniList « En cours »', () => {
    const watching = [
      { media: { id: 154587, title: { romaji: 'Sousou no Frieren', english: 'Frieren: Beyond Journey\'s End' }, synonyms: [] } },
      { media: { id: 171018, title: { romaji: 'Dandadan', english: 'DAN DA DAN' }, synonyms: [] } }
    ];
    assert.equal(findWatchingIdByTitle('Sousou no Frieren', watching), 154587);
    assert.equal(findWatchingIdByTitle('Dan Da Dan', watching), 171018);
    assert.equal(findWatchingIdByTitle('One Piece', watching), null);
    assert.equal(findWatchingIdByTitle('', watching), null);
  });
});
