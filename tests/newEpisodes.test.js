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
