import { describe, test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'fs';
import path from 'path';
import vm from 'vm';

const read = (p) => fs.readFileSync(path.join(process.cwd(), p), 'utf8');

function makeStorage(initial = {}) {
  const store = { ...initial };
  return {
    getItem: k => (k in store ? store[k] : null),
    setItem: (k, v) => { store[k] = String(v); },
    removeItem: k => { delete store[k]; }
  };
}

// Fiche anime : scripts classiques chargés dans un contexte isolé (préférences de release + page)
function loadAnimePage(storage = {}) {
  const ctx = vm.createContext({
    localStorage: makeStorage(storage),
    window: {},
    document: { getElementById: () => null },
    // Même règle que search.js
    isTorrentPack: (t) => /integrale|intégrale|pack|batch|complete/i.test(t.titre || '') ||
      /\b(?:e|ep|épisode|episode)\s*0*(\d+)\s*[-~]\s*0*(\d+)\b/i.test(t.titre || '') ||
      /\bs\d{1,2}\s*e0*(\d+)\s*[-~]\s*e?0*(\d+)\b/i.test(t.titre || '')
  });
  vm.runInContext(read('public/js/release-prefs.js'), ctx);
  vm.runInContext(read('public/js/anilist/anime-page.js'), ctx);
  return ctx;
}

function loadRouter(hash = '') {
  const replaced = [];
  const ctx = vm.createContext({
    window: { addEventListener: () => {} },
    document: { readyState: 'complete', getElementById: () => null },
    history: { state: null, replaceState: (s, t, url) => replaced.push(url), pushState: () => {} },
    sessionStorage: makeStorage(),
    location: { hash, pathname: '/', search: '', href: '/' + hash },
    URLSearchParams
  });
  ctx.window.location = ctx.location;
  vm.runInContext(read('public/js/router.js').replace(/window\.location/g, 'location'), ctx);
  return { router: ctx.window.AppRouter, replaced };
}

const media = (title, extra = {}) => ({ id: 1, title: { english: title, romaji: title }, ...extra });

describe('Fiche anime : choix du torrent par épisode', () => {
  const lib = loadAnimePage({ animflix_pref_release_groups: 'SubsPlease' });

  test('prend le groupe préféré parmi les torrents vivants de l’épisode', () => {
    const torrents = [
      { titre: '[Erai-raws] Frieren - 05 [1080p]', seeders: 400 },
      { titre: '[SubsPlease] Frieren - 05 (1080p)', seeders: 30 },
      { titre: '[SubsPlease] Frieren - 06 (1080p)', seeders: 90 }
    ];
    const pick = lib.pickTorrentForEpisode(torrents, 5, media('Frieren'));
    assert.equal(pick.kind, 'single');
    assert.equal(pick.torrent.titre, '[SubsPlease] Frieren - 05 (1080p)');
  });

  test('ignore les torrents sans seeders et ceux d’une autre saison', () => {
    const torrents = [
      { titre: '[SubsPlease] Frieren S2 - 05 (1080p)', seeders: 0 },
      { titre: '[Group] Frieren - 05 [1080p]', seeders: 50 }
    ];
    assert.equal(lib.pickTorrentForEpisode(torrents, 5, media('Frieren Season 2')).torrent.titre, '[Group] Frieren - 05 [1080p]');
    assert.equal(lib.pickTorrentForEpisode([{ titre: '[A] Frieren S2 - 05', seeders: 10 }], 5, media('Frieren')), null);
    assert.equal(lib.pickTorrentForEpisode([{ titre: '[A] Frieren - 05', seeders: 0 }], 5, media('Frieren')), null);
  });

  test('sans numéro explicite, un torrent n’est pas pris pour l’épisode 1', () => {
    assert.equal(lib.pickTorrentForEpisode([{ titre: '[A] Frieren [1080p]', seeders: 10 }], 1, media('Frieren')), null);
  });

  test('se replie sur un pack qui contient l’épisode', () => {
    const torrents = [
      { titre: '[A] Frieren E01-E12 [1080p]', episode: 'Épisodes 1-12', seeders: 20 },
      { titre: '[B] Frieren - 03 [720p]', seeders: 5 }
    ];
    const pick = lib.pickTorrentForEpisode(torrents, 7, media('Frieren'));
    assert.equal(pick.kind, 'pack');
    assert.match(pick.torrent.titre, /E01-E12/);
  });

  // Re:Zero saison 2 : le pack « S02E01-13 » était pris pour l'épisode 1 seul
  const reZero = media('Re:ZERO -Starting Life in Another World- Season 2');
  const rzPack = { titre: '[Group] Re Zero S02E01-13 MULTI 1080p', lienMagnet: 'magnet:?xt=urn:btih:AAAA1111', seeders: 120 };
  const rzEp1 = { titre: '[Erai-raws] Re Zero S2 - 01 (1080p)', lienMagnet: 'magnet:?xt=urn:btih:BBBB2222', seeders: 15 };
  const rzEp2 = { titre: '[Erai-raws] Re Zero S2 - 02 (1080p)', lienMagnet: 'magnet:?xt=urn:btih:CCCC3333', seeders: 15 };

  test('« S02E01-13 » est un pack des épisodes 1 à 13, pas l’épisode 1', () => {
    assert.deepEqual(Array.from(lib.torrentEpisodeRange(rzPack)), [1, 13]);
    assert.equal(lib.torrentStrictEpisode(rzPack), null);
    assert.equal(lib.pickTorrentForEpisode([rzPack], 2, reZero).kind, 'pack');
  });

  test('un pack mieux seedé passe devant l’épisode seul', () => {
    const pick = lib.pickTorrentForEpisode([rzPack, rzEp1], 1, reZero);
    assert.equal(pick.kind, 'pack');
    assert.equal(pick.torrent, rzPack);
    assert.equal(pick.keep, true);
    // Épisode seul plus seedé : il reste devant
    const busyEp1 = { ...rzEp1, seeders: 500 };
    assert.equal(lib.pickTorrentForEpisode([rzPack, busyEp1], 1, reZero).torrent, busyEp1);
    // Pack signalé comme illisible : l'épisode seul reste devant
    assert.equal(lib.pickTorrentForEpisode([{ ...rzPack, reported: true }, rzEp1], 1, reZero).torrent, rzEp1);
    // Épisode seul du groupe préféré (SubsPlease) : il garde la priorité sur un pack d'un autre groupe
    const preferredEp1 = { titre: '[SubsPlease] Re Zero S2 - 01 (1080p)', seeders: 15 };
    assert.equal(lib.pickTorrentForEpisode([rzPack, preferredEp1], 1, reZero).torrent, preferredEp1);
  });

  test('reste sur le pack de l’épisode précédent tant qu’il contient l’épisode', () => {
    const pick = lib.pickTorrentForEpisode([rzPack, rzEp2], 2, reZero, { continueHash: 'aaaa1111' });
    assert.equal(pick.kind, 'pack');
    assert.equal(pick.torrent, rzPack);
    // Épisode hors du pack : retour au choix habituel
    const ep14 = { titre: '[Erai-raws] Re Zero S2 - 14 (1080p)', seeders: 15 };
    assert.equal(lib.pickTorrentForEpisode([rzPack, ep14], 14, reZero, { continueHash: 'aaaa1111' }).torrent, ep14);
    // Épisode précédent lu depuis un épisode seul (et mieux seedé que le pack) : rien ne change
    const busyEp2 = { ...rzEp2, seeders: 500 };
    assert.equal(lib.pickTorrentForEpisode([rzPack, busyEp2], 2, reZero, { continueHash: 'bbbb2222' }).torrent, busyEp2);
  });
});

describe('Fiche anime : spin-offs à numérotation commune', () => {
  const lib = loadAnimePage({ animflix_pref_release_groups: 'SubsPlease' });
  const summoner = {
    id: 208025, format: 'TV_SHORT', synonyms: [],
    title: { english: "I'm Dating a Dark Summoner", romaji: 'Dark Summoner to Dekiteiru', userPreferred: 'Dark Summoner to Dekiteiru' }
  };
  const torrents = [
    { titre: '[SubsPlease] Dark Summoner to Dekiteiru - Omake Shorts - 07 (1080p) [E7172EB9].mkv', seeders: 253 },
    { titre: '[ToonsHub] Im Dating a Dark Summoner S00E07 1080p HIDIVE WEB-DL AAC2.0 H.264 (Dark Summoner to Dekiteiru, English-Sub)', seeders: 40 },
    { titre: '[Judas] Dark Summoner to Dekite Iru (I\'m Dating a Dark Summoner) [Uncensored] - S01E07 [1080p][HEVC x265 10bit][Eng-Subs] (Weekly)', seeders: 90 },
    { titre: '[ASW] Dark Summoner to Dekiteiru - Omake Shorts - 08 [1080p HEVC x265 10Bit][AAC]', seeders: 100 }
  ];

  test('« Omake Shorts - 07 » n’est pas l’épisode 7 de la série', () => {
    assert.equal(lib.pickTorrentForEpisode(torrents, 7, summoner).torrent.titre, torrents[2].titre);
    assert.equal(lib.pickTorrentForEpisode(torrents, 8, summoner), null);
  });

  test('un titre d’épisode après le numéro ne déclenche pas le filtre', () => {
    const t = { titre: 'Im Dating a Dark Summoner S01E11 The Shorts Recap Special 1080p AMZN WEB-DL', seeders: 10 };
    assert.equal(lib.pickTorrentForEpisode([t], 11, summoner).torrent, t);
  });

  test('la fiche du spin-off garde ses propres torrents', () => {
    const shorts = { id: 218217, format: 'TV_SHORT', synonyms: [], title: { english: 'I’m Dating a Dark Summoner Omake Shorts', romaji: 'JK Dark Summoner to Deki......Dei Nai!?' } };
    assert.equal(lib.pickTorrentForEpisode(torrents, 7, shorts).torrent.titre, torrents[0].titre);
  });

  test('OVA écartés d’une série TV, gardés sur la fiche d’un OVA', () => {
    const ova = { titre: '[A] Frieren OVA - 01 [1080p]', seeders: 50 };
    assert.equal(lib.pickTorrentForEpisode([ova], 1, media('Frieren', { format: 'TV' })), null);
    assert.equal(lib.pickTorrentForEpisode([ova], 1, media('Frieren', { format: 'OVA' })).torrent, ova);
  });
});

describe('Fiche anime : packs de saison', () => {
  const lib = loadAnimePage();

  test('« S2 - 05 » est un épisode de la saison 2, pas une plage de saisons', () => {
    const pick = lib.pickTorrentForEpisode([{ titre: '[A] Frieren S2 - 05 (1080p)', seeders: 10 }], 5, media('Frieren Season 2'));
    assert.equal(pick.kind, 'single');
  });

  test('saison 1 introuvable en épisodes seuls : pack mono-saison avant pack multi-saisons', () => {
    const torrents = [
      { titre: 'Frieren Beyond Journeys End S02E01 VOSTFR 1080p', seeders: 80 },
      { titre: '[X] Sousou No Frieren S01 + S02 BDRIP 1080p VOSTFR', seeders: 90 },
      { titre: 'Sousou.No.Frieren.S01.VOSTFR.1080p.WEBRiP.x265-KAF', seeders: 12 },
      { titre: 'Sousou.No.Frieren.S02.VOSTFR.1080p.WEBRiP.x265-KAF', seeders: 40 }
    ];
    const pick = lib.pickTorrentForEpisode(torrents, 1, media('Frieren'));
    assert.equal(pick.kind, 'pack');
    assert.equal(pick.torrent.titre, 'Sousou.No.Frieren.S01.VOSTFR.1080p.WEBRiP.x265-KAF');

    const multiOnly = lib.pickTorrentForEpisode(torrents.slice(0, 2), 3, media('Frieren'));
    assert.match(multiOnly.torrent.titre, /S01 \+ S02/);
  });

  test('disponibilité : un pack de saison couvre tous les épisodes diffusés', () => {
    const avail = lib.computeAvailability([
      { titre: 'Sousou.No.Frieren.S01.VOSTFR.1080p-KAF', seeders: 5 },
      { titre: '[A] Frieren - 03 [1080p]', seeders: 5 }
    ], media('Frieren'), 4);
    assert.deepEqual([...avail.entries()].sort((a, b) => a[0] - b[0]).map(([e, k]) => `${e}${k[0]}`), ['1p', '2p', '3s', '4p']);
  });
});

describe('Fiche anime : historique d’une autre saison', () => {
  const lib = loadAnimePage();
  const s2 = { id: 108632, title: {
    english: 'Re:ZERO -Starting Life in Another World- Season 2',
    romaji: 'Re:Zero kara Hajimeru Isekai Seikatsu 2nd Season'
  } };
  const s1Entry = {
    animeName: 'Re:ZERO Starting Life in Another World',
    rawTitle: '[Flugel] Re:ZERO Starting Life in Another World S01 (BD 1080p x264 Opus) [Multi Audio]',
    episode: 'Épisode 1'
  };

  test('un épisode de la saison 1 ne compte pas sur la fiche de la saison 2', () => {
    assert.equal(lib.historyBelongsToMedia(s1Entry, s2), false);
  });

  test('un épisode de la saison 2 au nom raccourci compte toujours', () => {
    assert.equal(lib.historyBelongsToMedia({ ...s1Entry, rawTitle: 'Re ZERO Starting Life in Another World S02E03 MULTi 1080p' }, s2), true);
    assert.equal(lib.historyBelongsToMedia({ ...s1Entry, rawTitle: '[ok] Re ZERO Starting Life in Another World - 03' }, s2), true);
  });
});

describe('Routeur', () => {
  test('parse les routes et ignore les hashs inconnus', () => {
    const { router } = loadRouter();
    const home = router.parse('/');
    assert.equal(home.name, 'home');
    assert.equal(home.tab, 'home');
    assert.equal(router.parse('/schedule').tab, 'schedule');
    assert.equal(router.parse('/search?q=Dan%20Da%20Dan&type=vf').query.q, 'Dan Da Dan');
    const anime = router.parse('/anime/154587?ep=5');
    assert.equal(anime.name, 'anime');
    assert.equal(anime.id, 154587);
    assert.equal(anime.query.ep, '5');
    const watch = router.parse('/watch/ABCDEFABCDEFABCDEFABCDEFABCDEFABCDEFABCD/3');
    assert.equal(watch.name, 'watch');
    assert.equal(watch.hash, 'abcdefabcdefabcdefabcdefabcdefabcdefabcd');
    assert.equal(watch.fileIndex, 3);
    assert.equal(router.parse('/watch/pas-un-hash/1').name, 'home');
    assert.equal(router.parse('/n-importe-quoi').name, 'home');
  });

  test('construit des URL relisibles par parse', () => {
    const { router } = loadRouter();
    assert.equal(router.searchPath('Frieren', 'vostfr'), '/search?q=Frieren');
    assert.equal(router.searchPath('Frieren', 'vf'), '/search?q=Frieren&type=vf');
    assert.equal(router.searchPath('Frieren', 'vf', 'torrents'), '/search?q=Frieren&type=vf&view=torrents');
    assert.equal(router.animePath(12, 4), '/anime/12?ep=4');
    assert.equal(router.homePath('home'), '/');
    assert.equal(router.parse(router.searchPath('JoJo’s & co', 'vf')).query.q, 'JoJo’s & co');
  });

  test('un ancien lien #detail est nettoyé au chargement', () => {
    const { replaced } = loadRouter('#detail');
    assert.deepEqual(replaced, ['/']);
  });
});

describe('Fiche anime — recommandations « Si vous avez aimé… »', () => {
  const rec = (id, rating, extra = {}) => ({ rating, mediaRecommendation: { id, type: 'ANIME', status: 'FINISHED', isAdult: false, genres: ['Drama'], ...extra } });
  const media = {
    id: 1,
    relations: { edges: [{ relationType: 'SEQUEL', node: { id: 2 } }] },
    recommendations: {
      nodes: [
        rec(10, 120),
        rec(1, 90),                                   // l'anime lui-même
        rec(2, 80),                                   // sa suite : déjà dans « Dans la même série »
        rec(11, 0),                                   // aucun vote positif
        rec(12, 50, { isAdult: true }),
        rec(13, 40, { genres: ['Hentai'] }),
        rec(14, 30, { status: 'NOT_YET_RELEASED' }),
        rec(15, 20, { type: 'MANGA' }),
        rec(10, 10),                                  // doublon
        rec(16, 5),
        { rating: 3, mediaRecommendation: null }      // recommandation supprimée sur AniList
      ]
    }
  };

  test('écarte l\'anime, sa série, le 18+, les doublons et les animes à venir', () => {
    const ctx = loadAnimePage();
    const ids = ctx.window.pickRecommendations(media, false).map(m => m.id);
    assert.deepEqual([...ids], [10, 16]);
  });

  test('18+ affiché si la préférence l\'autorise', () => {
    const ctx = loadAnimePage();
    const ids = ctx.window.pickRecommendations(media, true).map(m => m.id);
    assert.deepEqual([...ids], [10, 12, 13, 16]);
  });

  test('au plus 10 recommandations, sans données : aucune', () => {
    const ctx = loadAnimePage();
    const many = { id: 1, recommendations: { nodes: Array.from({ length: 16 }, (_, i) => rec(100 + i, 50)) } };
    assert.equal(ctx.window.pickRecommendations(many, false).length, 10);
    assert.equal(ctx.window.pickRecommendations({ id: 1 }, false).length, 0);
  });
});

describe('Fiche anime : titres et miniatures d’épisodes', () => {
  test('ani.zip : garde les épisodes numérotés, ignore les spéciaux et les titres génériques', () => {
    const lib = loadAnimePage();
    const parsed = lib.parseAniZipEpisodes({
      episodes: {
        1: { title: { en: 'My First Mineral Hunt' }, image: 'https://img/1.jpg' },
        2: { title: { en: 'Episode 2' }, image: 'https://img/2.jpg' },
        3: { title: { 'x-jat': 'Romaji Title' } },
        4: { title: {} },
        S1: { title: { en: 'Special' }, image: 'https://img/s1.jpg' }
      }
    });
    assert.deepEqual(JSON.parse(JSON.stringify(parsed)), {
      1: { title: 'My First Mineral Hunt', thumbnail: 'https://img/1.jpg' },
      2: { title: '', thumbnail: 'https://img/2.jpg' },
      3: { title: 'Romaji Title', thumbnail: '' }
    });
  });

  test('AniList en priorité, ani.zip complète les épisodes manquants', () => {
    const store = {
      animflix_ep_meta_v1: JSON.stringify({
        1: {
          fetchedAt: Date.now(),
          episodes: {
            1: { title: 'Autre titre', thumbnail: 'https://tvdb/1.jpg' },
            6: { title: 'A Closer Look into the Blue', thumbnail: 'https://tvdb/6.jpg' }
          }
        }
      })
    };
    const lib = loadAnimePage(store);
    const titles = lib.buildEpisodeTitles(media('Ruri Rocks', {
      streamingEpisodes: [{ title: 'Episode 1 - My First Mineral Hunt', thumbnail: 'https://cr/1.jpg' }]
    }));
    assert.equal(titles.get(1).title, 'My First Mineral Hunt');
    assert.equal(titles.get(1).thumbnail, 'https://cr/1.jpg');
    assert.equal(titles.get(6).title, 'A Closer Look into the Blue');
    assert.equal(titles.get(6).thumbnail, 'https://tvdb/6.jpg');
  });

  test('cache ani.zip expiré : ignoré', () => {
    const store = {
      animflix_ep_meta_v1: JSON.stringify({ 1: { fetchedAt: 0, episodes: { 6: { title: 'X', thumbnail: '' } } } })
    };
    const lib = loadAnimePage(store);
    assert.equal(lib.buildEpisodeTitles(media('Ruri Rocks')).has(6), false);
  });
});
