import { describe, test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';
import { normalizeAvailabilityRequest, createEpisodeAvailability, NEW_EPISODES_LIMITS } from '../src/services/newEpisodesService.js';

const titles = { romaji: 'Sousou no Frieren', english: 'Frieren' };

describe('Nouveaux épisodes — requête de disponibilité (serveur)', () => {
  test('valide et nettoie les épisodes demandés', () => {
    const { lang, items } = normalizeAvailabilityRequest({
      lang: 'vf',
      items: [
        { mediaId: 154587, episode: 5, airingAt: 1700000000, titles },
        { mediaId: 154587, episode: 5, airingAt: 1700000000, titles },        // doublon
        { mediaId: 'x', episode: 5, airingAt: 1700000000, titles },           // id invalide
        { mediaId: 1, episode: 0, airingAt: 1700000000, titles },             // épisode invalide
        { mediaId: 2, episode: 3, airingAt: 1700000000, titles: {} },          // pas de titre
        { mediaId: 3, episode: 1, airingAt: 1700000000, titles: { romaji: 'x'.repeat(500) } }
      ]
    });
    assert.equal(lang, 'vf');
    assert.deepEqual(items.map(i => [i.mediaId, i.episode]), [[154587, 5], [3, 1]]);
    assert.equal(items[1].media.title.romaji.length, NEW_EPISODES_LIMITS.MAX_TITLE_LENGTH);
  });

  test('langue inconnue → VOSTFR ; liste trop longue ou absente → erreur', () => {
    assert.equal(normalizeAvailabilityRequest({ lang: 'klingon', items: [] }).lang, 'vostfr');
    assert.ok(normalizeAvailabilityRequest({}).error);
    const many = Array.from({ length: NEW_EPISODES_LIMITS.MAX_ITEMS + 1 }, (_, i) => ({ mediaId: i + 1, episode: 1, airingAt: 1, titles }));
    assert.ok(normalizeAvailabilityRequest({ items: many }).error);
  });

  test('cache : une source trouvée est gardée, une absence est revérifiée après 10 min', async () => {
    let t = 1_000_000;
    const calls = [];
    let found = false;
    const availability = createEpisodeAvailability({
      now: () => t,
      hasTorrent: async ({ media, episode, lang }) => { calls.push([media.id, episode, lang]); return found; }
    });
    const { items } = normalizeAvailabilityRequest({ items: [{ mediaId: 1, episode: 5, airingAt: 100, titles }] });

    assert.deepEqual(await availability.check(items, 'vostfr'), [{ mediaId: 1, episode: 5, available: false }]);
    await availability.check(items, 'vostfr');
    assert.equal(calls.length, 1, 'absence en cache');

    t += NEW_EPISODES_LIMITS.MISSING_TTL_MS + 1;
    found = true;
    assert.equal((await availability.check(items, 'vostfr'))[0].available, true);
    t += NEW_EPISODES_LIMITS.MISSING_TTL_MS * 5;
    await availability.check(items, 'vostfr');
    assert.equal(calls.length, 2, 'source trouvée gardée en cache');

    await availability.check(items, 'vf');
    assert.equal(calls.length, 3, 'cache propre à chaque langue');
  });

  test('vérifications simultanées du même épisode : une seule recherche', async () => {
    let calls = 0;
    const availability = createEpisodeAvailability({ hasTorrent: async () => { calls++; await new Promise(r => setTimeout(r, 5)); return true; } });
    const { items } = normalizeAvailabilityRequest({ items: [{ mediaId: 1, episode: 5, airingAt: 100, titles }] });
    await Promise.all([availability.check(items, 'vostfr'), availability.check(items, 'vostfr')]);
    assert.equal(calls, 1);
  });
});

// new-episodes.js est un script de navigateur : on l'exécute dans un contexte vm
function loadBuilder() {
  const ctx = { window: {} };
  vm.createContext(ctx);
  vm.runInContext(fs.readFileSync('public/js/new-episodes.js', 'utf8'), ctx);
  return (...args) => JSON.parse(JSON.stringify(ctx.window.buildNewEpisodeCards(...args)));
}

describe('Nouveaux épisodes — cartes de l\'accueil (client)', () => {
  const build = loadBuilder();
  const nowS = 2_000_000;
  const media = (id, extra = {}) => ({ id, title: { english: `Anime ${id}` }, genres: [], ...extra });

  test('une carte par anime avec un épisode non vu sorti récemment, prochain épisode à regarder', () => {
    const watching = [
      { progress: 4, media: media(1) },   // ép. 5 et 6 sortis, 2 à voir
      { progress: 7, media: media(2) },   // à jour
      { progress: 0, media: media(3) }    // rien de sorti cette semaine
    ];
    const airings = [
      { mediaId: 1, episode: 5, airingAt: nowS - 7000 },
      { mediaId: 1, episode: 6, airingAt: nowS - 3600 },
      { mediaId: 2, episode: 7, airingAt: nowS - 100 }
    ];
    const cards = build(watching, airings, { '1|5': true }, { nowS });
    assert.equal(cards.length, 1);
    assert.deepEqual(
      { id: cards[0].mediaId, next: cards[0].nextEp, latest: cards[0].latestEp, behind: cards[0].behind, available: cards[0].available },
      { id: 1, next: 5, latest: 6, behind: 2, available: true }
    );
  });

  test('prochain épisode plus ancien que 7 jours : disponibilité non vérifiée (null)', () => {
    const cards = build([{ progress: 2, media: media(1) }], [{ mediaId: 1, episode: 8, airingAt: nowS - 60 }], {}, { nowS });
    assert.equal(cards[0].nextEp, 3);
    assert.equal(cards[0].nextEpAiringAt, null);
    assert.equal(cards[0].available, null);
  });

  test('tri par sortie la plus récente ; 18+ masqué sauf préférence ; diffusion future ignorée', () => {
    const watching = [{ progress: 0, media: media(1) }, { progress: 0, media: media(2) }, { progress: 0, media: media(3, { isAdult: true }) }];
    const airings = [
      { mediaId: 1, episode: 1, airingAt: nowS - 5000 },
      { mediaId: 2, episode: 1, airingAt: nowS - 10 },
      { mediaId: 3, episode: 1, airingAt: nowS - 20 },
      { mediaId: 1, episode: 2, airingAt: nowS + 600 }
    ];
    assert.deepEqual(build(watching, airings, {}, { nowS }).map(c => c.mediaId), [2, 1]);
    assert.deepEqual(build(watching, airings, {}, { nowS, showAdult: true }).map(c => c.mediaId), [2, 3, 1]);
    assert.equal(build(watching, airings, {}, { nowS }).find(c => c.mediaId === 1).latestEp, 1);
  });
});

describe('Partage « Continuer » / « Nouveaux épisodes »', () => {
  const ctx = { window: {} };
  vm.createContext(ctx);
  vm.runInContext(fs.readFileSync('public/js/new-episodes.js', 'utf8'), ctx);
  const split = (groups, cards) => JSON.parse(JSON.stringify(ctx.window.splitHomeRows(groups, cards)));

  const DAY = 24 * 3600;
  const nowS = 1_798_240_762; // 26 déc. 2026
  const group = (id, action, seenDaysAgo = 0) => ({ key: `al:${id}`, anilistId: id, latest: { updatedAt: (nowS - seenDaysAgo * DAY) * 1000 }, action });
  const card = (id, nextEp, latestEp, latestDaysAgo, nextDaysAgo = null) => ({
    mediaId: id, nextEp, latestEp, behind: latestEp - nextEp + 1,
    latestAiringAt: nowS - latestDaysAgo * DAY,
    nextEpAiringAt: nextDaysAgo === null ? null : nowS - nextDaysAgo * DAY
  });
  const rows = r => ({ cont: r.continueGroups.map(g => g.anilistId), news: r.newCards.map(c => c.mediaId) });

  test('épisode 10 fini ce soir, 11 et 12 déjà sortis → « Continuer », avec le retard indiqué', () => {
    const r = split([group(1, { type: 'next', ep: 11 })], [card(1, 11, 12, 4)]);
    assert.deepEqual(rows(r), { cont: [1], news: [] });
    assert.deepEqual(r.continueGroups[0].newRelease, { latestEp: 12, latestAiringAt: nowS - 4 * DAY, behind: 2 });
  });

  test('à jour, puis un nouvel épisode sort → « Nouveaux épisodes »', () => {
    const r = split([group(1, { type: 'next', ep: 12 }, 5)], [card(1, 12, 12, 1, 1)]);
    assert.deepEqual(rows(r), { cont: [], news: [1] });
  });

  test('à jour puis absent : la date de l\'épisode suivant (plus de 7 jours) est estimée', () => {
    // Ép. 12 sorti il y a 1 jour → ép. 11 il y a environ 8 jours
    assert.deepEqual(rows(split([group(1, { type: 'next', ep: 11 }, 14)], [card(1, 11, 12, 1)])), { cont: [], news: [1] });
    assert.deepEqual(rows(split([group(1, { type: 'next', ep: 11 }, 7)], [card(1, 11, 12, 1)])), { cont: [1], news: [] });
  });

  test('épisode récent entamé → une seule carte, la reprise ; ancien épisode revu → les deux', () => {
    assert.deepEqual(rows(split([group(1, { type: 'resume', ep: 12 })], [card(1, 12, 12, 1, 1)])), { cont: [1], news: [] });
    assert.deepEqual(rows(split([group(1, { type: 'resume', ep: 3 })], [card(1, 12, 12, 1, 1)])), { cont: [1], news: [1] });
  });

  test('progression AniList en retard : un épisode déjà vu ici n\'est pas une nouveauté', () => {
    const r = split([group(1, { type: 'upcoming', ep: 13 })], [card(1, 12, 12, 1, 1)]);
    assert.deepEqual(rows(r), { cont: [1], news: [] });
    assert.equal(r.continueGroups[0].newRelease, undefined);
  });

  test('au-delà de 6 cartes, un anime ne disparaît pas des deux rangées', () => {
    const range = (n, from) => Array.from({ length: n }, (_, i) => from + i);
    // 7e nouveauté, non affichée : elle reste dans « Continuer »
    const cards = range(7, 1).map(id => card(id, 5, 5, 1, 1));
    assert.deepEqual(rows(split([group(7, { type: 'next', ep: 5 }, 3), group(50, { type: 'next', ep: 2 })], cards)).cont, [50, 7]);
    // 7e carte de « Continuer », non affichée : elle reste dans « Nouveaux épisodes »
    const groups = range(7, 1).map(id => group(id, { type: 'next', ep: 11 }));
    assert.deepEqual(rows(split(groups, [card(7, 11, 12, 4)])).news, [7]);
  });

  test('sans planning ou sans fiche AniList : « Continuer » est inchangé', () => {
    const groups = [group(1, { type: 'next', ep: 2 }), group(null, { type: 'next', ep: 3 })];
    assert.deepEqual(rows(split(groups, [])), { cont: [1, null], news: [] });
    assert.deepEqual(rows(split(groups, [card(9, 1, 1, 1, 1)])), { cont: [1, null], news: [9] });
  });
});
